import { describe, expect, it } from "vitest";
import { ANSWER_SAYS, answerOf, anyOf, approversLine, approvesOwn, bodyOf, draftOf, nameBody, nameOfKind, nameProblem, needsOf, newDraft, noModelLine, partOf, partsOf, withModel, withTools, SECURITY_NEED, type AddDraft, type FlowContext, type ListedCase } from "@/components/add/flow";
import { catalogueOf, listedCasesOf } from "@/lib/api/onboarding";
import { MODE_SAYS } from "@/lib/api/security-ui";
import { emptyDraft } from "@/components/onboarding/logic";
import { ME, MODELS, SAM, request, start, webWire } from "./world";

const models = catalogueOf(MODELS);
const SCAN: ListedCase = { id: "scan", name: "Code scan", line: "", security: true, open: true, kept: false };
const HELP: ListedCase = { id: "help", name: "Help desk", line: "", security: false, open: true, kept: false };
const ctx = (over: Partial<FlowContext> = {}): FlowContext => ({ models, useCases: null, listed: [], dayLimit: 100, scopes: null, halfAdded: "", approvers: start.can_approve.agent, ...over });
const agent = (over: Partial<AddDraft> = {}): AddDraft => ({ ...withModel(newDraft("agent", start, "Invoice triage"), models), ...over });
const needs = (d: AddDraft, c = ctx()) => needsOf(partsOf(d, ME.user_id, c), d, c.listed).map((n) => n.error);
const policy = (d: AddDraft, listed: ListedCase[] = []) => (bodyOf(d, listed).agent as { policy: Record<string, unknown> }).policy;

describe("who adds and approves in one press", () => {
  it("is nobody while a new app takes two admins, a web app like an agent", () => {
    expect(approvesOwn(false, () => true)).toEqual({ agent: false, webapp: false });
    expect(approvesOwn(true, () => true)).toEqual({ agent: true, webapp: true });
    expect(approvesOwn(true, (p) => p !== "iam")).toEqual({ agent: true, webapp: false });
  });
});

describe("what is filled in for an agent", () => {
  it("needs only the security answer once it has a name", () => {
    expect(needs(agent())).toEqual([SECURITY_NEED]);
    expect(needs(agent({ security: "no" }))).toEqual([]);
  });
  it("presets no framework, and says so", () => {
    expect(emptyDraft("agent").framework).toBe("");
    expect(partsOf(agent(), ME.user_id, ctx()).find((p) => p.id === "connect")?.value).toContain("Framework: not chosen");
    expect(bodyOf(agent(), []).agent).not.toHaveProperty("framework");
  });
  it("shows the default daily limit and does not send it as if someone typed it", () => {
    expect(partsOf(agent(), ME.user_id, ctx()).find((p) => p.id === "limits")?.value).toBe("$100 a day, filled in for you");
    expect(policy(agent())).not.toHaveProperty("limits");
  });
  it("sends the team as people's ids, the sender on it", () => {
    expect(bodyOf(agent({ team: [ME, SAM] }), []).team).toEqual(["u-me", "u-sam"]);
    expect(bodyOf(agent(), []).team).toEqual(["u-me"]);
  });
});

describe("Is this a security testing tool?", () => {
  it("starts unanswered; Yes sends Monitor and alert, No sends Enforce", () => {
    expect(newDraft("agent", start).security).toBe("");
    expect(policy(agent())).not.toHaveProperty("screening_mode");
    expect(policy(agent({ security: "yes" })).screening_mode).toBe("monitor");
    expect(policy(agent({ security: "no" })).screening_mode).toBe("enforce");
    expect(ANSWER_SAYS).toEqual({ yes: MODE_SAYS.monitor, no: MODE_SAYS.enforce });
  });
  it("is Yes for a listed use case marked as security testing, whatever was picked", () => {
    const d = agent({ listed: "scan", security: "no" });
    expect(answerOf(d, [SCAN])).toBe("yes");
    expect(policy(d, [SCAN]).screening_mode).toBe("monitor");
    expect((bodyOf(d, [SCAN]).agent as { id: string }).id).toBe("scan");
  });
  it("is Yes too when the name typed is the marked use case's own", () => {
    expect(answerOf(agent({ name: "Scan", security: "no" }), [SCAN])).toBe("yes");
  });
  it("waits for an answer when the use case is not marked or the service does not say", () => {
    expect(answerOf(agent({ listed: "help" }), [HELP])).toBe("");
    const rows = listedCasesOf({ workloads: [{ kind: "declared", id: "a", name: "A" }, { kind: "declared", id: "b", name: "B", security_testing: true, runner: "x", use_case: { id: "u" } }, { kind: "attached", id: "c", name: "C" }] });
    expect(rows.map((r) => [r.id, r.security, r.open, r.kept])).toEqual([["a", false, true, false], ["b", true, false, true]]);
  });
  it("is not asked of a web app", () => {
    const d = newDraft("webapp", start, "Case Desk");
    expect(needs({ ...d, web: { ...d.web, redirects: "https://desk.example.com/cb" } })).toEqual([]);
  });
});

describe("the tools it starts with", () => {
  const FIRE: ListedCase = { id: "firewall", name: "Firewall rule review", line: "", security: true, open: true, kept: false };
  const grants = (d: AddDraft, listed: ListedCase[] = []) => policy(withTools(d, listed, start), listed).grants ?? [];
  it("follow the use case and the answer until a person chooses", () => {
    expect(grants(agent())).toEqual([]);
    expect(grants(agent({ security: "yes" }))).toEqual(["finding.record"]);
    expect(grants(agent({ listed: "help" }), [HELP])).toEqual(["finding.record"]);
    expect(grants(agent({ listed: "firewall" }), [FIRE])).toEqual(["finding.record", "document.write"]);
    const back = withTools({ ...withTools(agent({ security: "yes" }), [], start), security: "no" }, [], start);
    expect(back.ai.grants).toEqual([]);
  });
  it("stay as a person left them, taken out included, and as a waiting request sent them", () => {
    expect(grants(agent({ security: "yes", toolsPicked: true }))).toEqual([]);
    expect(draftOf(request(), start).toolsPicked).toBe(true);
  });
});

describe("no model to pick", () => {
  it("says so and whom to ask", () => {
    expect(noModelLine(ctx({ models: [] }), "internal")).toBe("Saros offers no model yet, so an agent can't be added. Ask Pat Admin to offer one.");
    expect(noModelLine(ctx({ models: [], offers: true }), "internal")).toContain("Offer one in Models and cost first.");
    expect(noModelLine(ctx({ models: [], approvers: [] }), "internal")).toContain("Ask a platform admin");
    expect(noModelLine(ctx(), "restricted" as never)).toContain("No model is cleared for restricted data");
    expect(noModelLine(ctx({ models: null, modelsUnread: "It timed out." }), "internal")).toBe("The models could not be read. It timed out.");
    expect(noModelLine(ctx({ models: null }), "internal")).toBe("");
    expect(noModelLine(ctx(), "internal")).toBe("");
  });
  it("is what Send waits for", () => {
    const none = newDraft("agent", start, "Invoice triage");
    expect(needs(none, ctx({ models: [] }))[0]).toContain("offers no model yet");
  });
});

describe("a web app", () => {
  const web = (): AddDraft => {
    const d = newDraft("webapp", start, "Case Desk");
    return { ...d, web: { ...d.web, redirects: "https://desk.example.com/cb", access: [{ principal: "user:u-sam", label: "Sam Lee", role: d.web.roles[0].name, where: ["country:de"] }] } };
  };
  it("sends who gets access by person, and asks for no ticket", () => {
    const b = bodyOf(web(), []);
    expect((b.webapp as { access: unknown[] }).access).toEqual([{ user_id: "u-sam", role: web().web.roles[0].name, scopes: ["country:de"] }]);
    expect(JSON.stringify(b)).not.toMatch(/ticket|granted_via/);
    expect(needs(web())).toEqual([]);
  });
  const owners = (d: AddDraft) => [partsOf(d, ME.user_id, ctx()).find((p) => p.id === "ownerAccess")!, (bodyOf(d, []).webapp as { owner_role: unknown }).owner_role] as const;
  it("gives its owner the role with the most actions, and follows the roles", () => {
    const d = newDraft("webapp", start, "Case Desk");
    expect(owners(d)).toMatchObject([{ value: "Approver, everywhere", need: "", warn: "" }, "approver"]);
    const fuller = { ...d, web: { ...d.web, roles: [...d.web.roles, { name: "lead", label: "Lead", actions: ["view", "edit", "approve"] }] } };
    expect(owners(fuller)).toMatchObject([{ value: "Lead, everywhere" }, "lead"]);
    expect(owners({ ...fuller, ownerRole: "viewer" })).toMatchObject([{ value: "Viewer, everywhere" }, "viewer"]);
  });
  it("says what None means, and waits when the role picked is gone", () => {
    const d = newDraft("webapp", start, "Case Desk");
    expect(owners({ ...d, ownerRole: "" })).toMatchObject([{ value: "None", need: "", warn: "The owner won't be able to open this app." }, null]);
    expect(owners({ ...d, ownerRole: "gone" })[0].need).toBe("Pick one of the app's roles for the owner.");
  });
  it("says an owner's own approval gives them nothing", () => {
    const d = newDraft("webapp", start, "Case Desk");
    const line = (ownApproval: "alone" | "also", ownerRole: string | null = null) => partsOf({ ...d, ownerRole }, ME.user_id, ctx({ ownApproval })).find((p) => p.id === "ownerAccess")!;
    expect(line("alone").value).toBe("You're the owner and the approver, so this gives you no access to the app. Another admin can give it.");
    expect(line("also")).toMatchObject({ value: "Approver, everywhere", warn: "If you approve it yourself, it gives you no access to the app. Another admin can give it." });
    expect(line("alone", "").warn).toBe("The owner won't be able to open this app.");
  });
  it("keeps the owner's role of a request being edited", () => {
    const sent = (more: object) => draftOf(request(webWire({ sent: { webapp: { ...((webWire().sent as { webapp: object }).webapp), ...more } } })), start).ownerRole;
    expect([sent({}), sent({ owner_role: "viewer" }), sent({ owner_role: null })]).toEqual([null, null, ""]);
  });
  it("waits for its address, and for someone half added", () => {
    const d = newDraft("webapp", start, "Case Desk");
    expect(needs(d).length).toBe(1);
    expect(needs(web(), ctx({ halfAdded: "Choose what Sam Lee gets." }))).toEqual(["Choose what Sam Lee gets."]);
  });
});

describe("the name", () => {
  it("is asked with the kind alone, and with the request's own id when editing", () => {
    expect(nameBody(newDraft("webapp", start, " Case Desk "), [])).toEqual({ kind: "webapp", name: "Case Desk" });
    expect(nameBody(agent(), [], "r-1")).toMatchObject({ kind: "agent", id: "r-1" });
  });
  it("needs a letter, at most 80 characters", () => {
    expect(nameProblem(agent({ name: "" }))).toBe("Give it a name.");
    expect(nameProblem(agent({ name: "x".repeat(81) }))).toMatch(/80/);
    expect(nameProblem(agent())).toBe("");
  });
});

describe("a problem the service names", () => {
  it("lands on its part", () => {
    const at = (k: "agent" | "webapp", f: string) => partOf(k, f);
    expect([at("agent", "name"), at("agent", "team"), at("agent", "agent.policy.models[0]"), at("agent", "agent.policy.limits.cost_per_day_usd"), at("agent", "agent.use_case.autonomy"), at("agent", "screening_mode")]).toEqual(["name", "team", "models", "limits", "usecase", "security"]);
    expect([at("webapp", "webapp.client.redirect_uris"), at("webapp", "webapp.access[1].role"), at("webapp", "webapp.roles[0]")]).toEqual(["addresses", "access", "actions"]);
    expect(at("agent", "something.new")).toBe("");
  });
});

describe("a waiting request back in the form", () => {
  it("keeps what was sent for an agent", () => {
    const b = bodyOf(draftOf(request(), start), []) as Record<string, never>;
    expect(b).toMatchObject({ kind: "agent", name: "Invoice triage", team: ["u-me", "u-sam"], owner: "u-me", agent: { policy: { models: ["m-1"], grants: ["finding.record"], screening_mode: "monitor" }, use_case: { name: "Invoices", autonomy: "L2" } } });
  });
  it("keeps what was sent for a web app", () => {
    const b = bodyOf(draftOf(request(webWire()), start), []);
    expect(b.webapp).toMatchObject({ roles: [{ name: "viewer" }], client: { redirect_uris: ["https://desk.example.com/cb"] }, access: [{ user_id: "u-sam", role: "viewer", scopes: ["country:de"] }] });
  });
});

it("says you can approve it yourself where that is so", () => {
  expect(approversLine([], true)).toBe("You can approve it.");
  expect(approversLine([{ name: "Pat Admin", email: "" }], true)).toBe("You can approve it, or Pat Admin can.");
  expect(approversLine([ME], false, ME.email)).toBe("You can approve it.");
  expect(approversLine([])).toContain("Nobody can approve it yet");
});

it("names at most five people", () => {
  const p = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `P${i}`, email: "" }));
  expect([anyOf(p(0)), anyOf(p(1)), anyOf(p(2)), anyOf(p(7))]).toEqual(["", "P0", "P0 or P1", "P0, P1, P2, P3 or 3 others"]);
});

describe("a multi-agent system", () => {
  const inside = [{ name: "lead", title: "Lead", purpose: "Splits the work" }, { name: "checker", parent: "lead" }];
  const part = (d: AddDraft) => partsOf(d, ME.user_id, ctx()).find((p) => p.id === "inside");
  it("waits for the agents inside it, and sends them with its policy", () => {
    expect(part(agent({ inside: [] }))?.need).toBe("Name the agents inside it.");
    expect(part(agent({ inside }))).toMatchObject({ value: "Lead, checker", need: "" });
    expect(policy(agent({ inside })).subagents).toEqual(inside);
    expect(nameOfKind(agent({ inside: [] }))).toBe("multi-agent system");
  });
  it("is not asked of one agent, which sends none", () => {
    expect(part(agent())).toBeUndefined();
    expect(policy(agent())).not.toHaveProperty("subagents");
    expect(nameOfKind(agent())).toBe("agent");
  });
  it("keeps them when a waiting request is edited", () => {
    const r = request();
    const was = r.sent.agent as { policy: object };
    const back = draftOf({ ...r, sent: { ...r.sent, agent: { ...was, policy: { ...was.policy, subagents: inside } } } } as typeof r, start);
    expect(back.inside).toEqual(inside);
    expect(draftOf(r, start).inside).toBeNull();
  });
  it("puts a problem with one of them at its part", () => expect(partOf("agent", "agent.policy.subagents[1].name")).toBe("inside"));
});
