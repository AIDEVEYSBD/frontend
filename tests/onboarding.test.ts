import { describe, expect, it } from "vitest";
import {
  agentId,
  applicationBody,
  attachBody,
  bundleBody,
  classesUpTo,
  emptyDraft,
  isNotServed,
  positive,
  progressOf,
  registrationBody,
  stepProblems,
  stepsOf,
  bundleActions,
  bundleProgress,
  bundleSaysWho,
  stepAddress,
  fieldStep,
  gateFieldProblems,
  joinRefusal,
  fieldRefusal,
  keptOf,
  arrival,
  newCaseName,
  problemsAt,
  scopeProblems,
  scopesOf,
  type BundleRead,
  type BundleStep,
  type CatalogueModel,
  type Draft,
  type WorkloadRead,
  presetHint,
} from "@/components/onboarding/logic";

const MODELS: CatalogueModel[] = [
  { id: "big", label: "Big", cleared_for: ["public", "internal", "confidential"], price_in: 2, price_out: 8, withdrawn: "" },
  { id: "small", label: "Small", cleared_for: ["public", "internal"], price_in: null, price_out: null, withdrawn: "" },
];
const ctx = { models: MODELS, useCases: [] };
const agent = (patch: Partial<Draft> = {}): Draft => ({ ...emptyDraft("agent", "owner@example.com"), name: "Ticket Triage", useCaseName: "Triage", autonomy: "L2", models: ["big"], ...patch });
const PRESETS = [{ name: "security_testing", screening: { "prompt:platform.override": "flag" as const } }];

describe("steps", () => {
  it("swaps tools for the system prompt by kind and always ends in review", () => {
    expect(stepsOf("agent")).toContain("tools");
    expect(stepsOf("agent")).not.toContain("prompt");
    expect(stepsOf("application")).toContain("prompt");
    expect(stepsOf("application").at(-1)).toBe("review");
  });

  it("derives the agent id from the name unless one is typed", () => {
    expect(agentId(agent())).toBe("ticket-triage");
    expect(agentId(agent({ id: "mine" }))).toBe("mine");
  });

  it("asks for a name and an owner, and refuses an id the service would refuse", () => {
    expect(stepProblems("identity", emptyDraft("agent"), ctx)).toEqual(["Give it a name.", "Name the person or team who answers for it."]);
    expect(stepProblems("identity", agent({ id: "9bad" }), ctx)[0]).toMatch(/starts with a letter/);
    // A use case's declared id keeps its '_' (threat_hunt); the service refuses an undeclared one.
    expect(stepProblems("identity", agent({ id: "threat_hunt" }), ctx).filter((m) => /starts with a letter/.test(m))).toEqual([]);
    expect(stepProblems("identity", agent({ id: "Threat.Hunt" }), ctx)[0]).toMatch(/starts with a letter/);
    expect(stepProblems("identity", agent(), ctx)).toEqual([]);
  });

  it("refuses a model not cleared for the ceiling", () => {
    expect(stepProblems("models", agent({ models: ["small"], ceiling: "confidential" }), ctx)).toEqual(["Not cleared for confidential data: small."]);
    expect(stepProblems("models", agent({ models: [] }), ctx)).toEqual(["Pick at least one model."]);
  });

  it("checks every gate of a new use case", () => {
    const gate = { name: "", approver_role: "lead", threshold: "risky", timeout: "x", on_timeout: "escalate" as const, escalate_to: "" };
    const p = stepProblems("usecase", agent({ gates: [gate] }), ctx);
    expect(p).toEqual(["Gate 1 needs a name.", "Gate 1 needs a timeout in whole minutes.", "Gate 1 needs the role it escalates to."]);
  });

  it("reads limits as positive numbers, empty as none, anything else as a problem", () => {
    expect(positive("")).toBeNull();
    expect(positive("5")).toBe(5);
    expect(positive("-1")).toBeNaN();
    expect(stepProblems("limits", agent({ rpm: "1.5" }), ctx)).toEqual(["Requests a minute is a whole number."]);
    expect(stepProblems("limits", agent({ costPerDay: "abc" }), ctx)).toEqual(["Dollars a day is a number above zero, or empty for none."]);
  });
});

describe("request bodies", () => {
  it("attaches the agent with its whole policy, and sends the monitor mode only when chosen", () => {
    const enforce = attachBody(agent({ grants: ["finding.record"], rpm: "60", costPerDay: "5", preset: "security_testing" }), PRESETS);
    expect(enforce).toMatchObject({ id: "ticket-triage", data_class: "internal", model: "big", models: ["big"], grants: ["finding.record"], limits: { requests_per_minute: 60, cost_per_day_usd: 5 } });
    expect(enforce.screening).toEqual({ "prompt:platform.override": "flag" });
    expect("screening_mode" in enforce).toBe(false);
    expect(attachBody(agent({ screeningMode: "monitor" }), PRESETS).screening_mode).toBe("monitor");
  });

  it("never turns monitoring into screening off", () => {
    expect("screening_off" in attachBody(agent({ screeningMode: "monitor" }), PRESETS)).toBe(false);
  });

  it("registers a chatbot with its prompt, or a RAG app with its stores", () => {
    const chat = applicationBody({ ...agent({ kind: "application", systemPrompt: " Be brief. ", budget: "20", budgetPeriod: "week" }) });
    expect(chat).toMatchObject({ class: "chatbot", policy: { system_prompt: "Be brief.", budget: { amount_usd: 20, period: "week" }, rate_per_minute: null } });
    const rag = applicationBody({ ...agent({ kind: "application", stores: ["policies"] }) });
    expect(rag).toMatchObject({ class: "rag", policy: { knowledge_stores: ["policies"] } });
    expect("system_prompt" in (rag.policy as object)).toBe(false);
  });

  it("sends an application no preset, and its monitor mode only when chosen, so the service decides whether it takes one", () => {
    const enforce = applicationBody(agent({ kind: "application", preset: "security_testing" })).policy as Record<string, unknown>;
    expect("screening" in enforce).toBe(false);
    expect("screening_mode" in enforce).toBe(false);
    expect((applicationBody(agent({ kind: "application", screeningMode: "monitor" })).policy as Record<string, unknown>).screening_mode).toBe("monitor");
  });

  it("binds the use case to the workload with every class up to the ceiling", () => {
    expect(classesUpTo("confidential")).toEqual(["public", "internal", "confidential"]);
    const body = registrationBody(agent({ ceiling: "confidential", gates: [{ name: "G", approver_role: "lead", threshold: "t", timeout: "30", on_timeout: "stop", escalate_to: "x" }] }), "ticket-triage");
    expect(body).toMatchObject({ workload: "ticket-triage", owner: "owner@example.com", data_classes: ["public", "internal", "confidential"], gates: [{ name: "G", timeout_minutes: 30, on_timeout: "stop" }] });
    expect("escalate_to" in (body.gates as object[])[0]).toBe(false);
  });
});

const W: WorkloadRead = { id: "a", name: "A", owner: "", blocked: false, key_prefix: null, policy_digest: "d", approve_path: "/api/workloads/register/a/approve", approval: null };

describe("the service's answers", () => {
  it("tells an address the service does not serve from a record it did not find", () => {
    expect(isNotServed(404, { error: "this service has no address GET /api/onboarding/bundles" })).toBe(true);
    expect(isNotServed(404, { detail: "Not Found" })).toBe(true);
    expect(isNotServed(501, { error: "not built" })).toBe(true);
    expect(isNotServed(405, { error: "/x does not take GET" })).toBe(true);
    expect(isNotServed(404, { error: "no application 'app-1'" })).toBe(false);
    expect(isNotServed(403, { error: "refused" })).toBe(false);
  });

  it("reads the approval progress of an agent from the rows the service answers", () => {
    const waiting = progressOf(
      "agent",
      { ...W, approval: { state: "awaiting", digest: "d", proposed_by: ["owner@example.com"] } },
      { id: "uc", name: "UC", state: "awaiting_approval", workload: "a", owner: { name: "Owner" }, registered_by: null, approved_by: null },
    );
    expect(waiting.map((r) => r.state)).toEqual(["done", "waiting", "done", "done", "waiting"]);
    const approved = progressOf(
      "agent",
      { ...W, approval: { state: "approved", by: { name: "Second" }, at: "2026-12-10T03:17:00Z", digest: "d" } },
      { id: "uc", name: "UC", state: "approved", workload: "a", owner: null, registered_by: null, approved_by: { email: "second@example.com" } },
    );
    expect(approved.map((r) => r.state)).toEqual(["done", "done", "done", "done", "done"]);
    expect(approved[1].line).toBe("by Second · 10 Dec 2026, 03:17 UTC");
  });

  it("says plainly when the use case or the workload is missing, and an application's approval waits like an agent's (W-onboarding-01)", () => {
    // The service asks an approval of an application too (application_approval), so the console never says "not needed".
    const rows = progressOf("application", { ...W, id: "app-1", approval: null }, null);
    expect(rows.map((r) => r.state)).toEqual(["done", "waiting", "failed"]);
    expect(progressOf("agent", null, null)[0]).toMatchObject({ state: "failed", line: "not found on this service" });
  });
});

describe("the onboarding bundle", () => {
  it("splits an agent into workload, policy and limits, with one owner and the use case without its workload", () => {
    const b = bundleBody(agent({ grants: ["finding.record"], costPerDay: "5", screeningMode: "monitor" }), PRESETS, "wizard-1", true);
    expect(b).toMatchObject({ client_key: "wizard-1", dry_run: true, owner: "owner@example.com", scopes: [] });
    expect(b.workload).toEqual({ kind: "agent", id: "ticket-triage", name: "Ticket Triage", mode: "sdk", framework: "", language: "python", card_url: "" });
    expect(b.policy).toMatchObject({ grants: ["finding.record"], data_class: "internal", model: "big", screening_mode: "monitor" });
    expect(b.limits).toEqual({ cost_per_day_usd: 5 });
    expect(b.use_case).toEqual({ name: "Triage", data_classes: ["public", "internal"], autonomy: "L2", gates: [] });
  });

  it("splits an application, moving rate and budget into limits", () => {
    const b = bundleBody(agent({ kind: "application", rpm: "30", budget: "20" }), [], "wizard-2", false);
    expect(b.workload).toMatchObject({ kind: "application", class: "chatbot", name: "Ticket Triage", autonomy: "L2" });
    expect(b.limits).toEqual({ requests_per_minute: 30, budget: { amount_usd: 20, period: "month" } });
    expect("rate_per_minute" in (b.policy as object)).toBe(false);
    expect(b.use_case).toMatchObject({ name: "Triage" });
  });

  it("offers a registered use case only when the service's own dry run takes one by id", () => {
    const refused = "use_case.id is not part of a use case in a bundle; it takes name, data_classes, autonomy, gates";
    expect(joinRefusal([{ field: "use_case.id", error: refused }])).toBe(refused);
    expect(joinRefusal([{ field: "use_case", error: "use_case is an object" }])).toBe("use_case is an object");
    // A service that takes the id stops at a later field: the pick is offered.
    expect(joinRefusal([{ field: "workload.name", error: "give the agent a name" }])).toBe("");
    expect(joinRefusal([])).toBe("");
    expect(fieldRefusal([{ field: "workload.risk_tier", error: "not part of an agent" }], "workload.risk_tier")).toBe("not part of an agent");
    expect(fieldRefusal([{ field: "access", error: "x" }], "workload.risk_tier")).toBe("");
  });

  it("sends the team, the scopes and an agent's fallbacks, and the team as the attachment's owner", () => {
    const d = agent({ team: "AppSec", scopes: "business_unit:motion, region:eu business_unit:motion", models: ["big", "small"], fallbacks: ["small"] });
    const b = bundleBody(d, [], "wizard-3", true);
    expect(b.scopes).toEqual(["business_unit:motion", "region:eu"]);
    expect(b.workload).toMatchObject({ team: "AppSec" });
    expect(b.policy).toMatchObject({ models: ["big", "small"], fallbacks: ["small"] });
    expect(attachBody(d, []).owner).toBe("AppSec");
    expect(attachBody(agent(), []).owner).toBe("owner@example.com");
    expect("fallbacks" in attachBody(agent(), [])).toBe(false);
  });

  it("sends only what the steps so far ask for, so a dry run on Next checks what has been filled in", () => {
    const d = agent({ grants: ["finding.record"], costPerDay: "5", screeningMode: "monitor" });
    const atIdentity = bundleBody(d, [], "k-12345678", true, "identity");
    expect("use_case" in atIdentity).toBe(false);
    expect("limits" in atIdentity).toBe(false);
    expect(atIdentity.policy).toEqual({});
    const atUseCase = bundleBody(d, [], "k-12345678", true, "usecase");
    expect(atUseCase.use_case).toMatchObject({ name: "Triage" });
    expect(atUseCase.policy).toEqual({ data_class: "internal" });
    const atScreening = bundleBody(d, [], "k-12345678", true, "screening");
    expect(atScreening.policy).toMatchObject({ model: "big", grants: ["finding.record"], screening_mode: "monitor" });
    expect("limits" in atScreening).toBe(false);
    expect(bundleBody(d, [], "k-12345678", true, "limits").limits).toEqual({ cost_per_day_usd: 5 });
    const app = bundleBody(agent({ kind: "application" }), [], "k-12345678", true, "identity");
    expect("autonomy" in (app.workload as object)).toBe(false);
  });

  it("puts each problem the service names at the step that asks for it, and stops Next only for this step or an earlier one", () => {
    expect(fieldStep("agent", "workload.id")).toBe("identity");
    expect(fieldStep("agent", "owner")).toBe("identity");
    expect(fieldStep("agent", "scopes")).toBe("identity");
    expect(fieldStep("agent", "use_case.name")).toBe("usecase");
    expect(fieldStep("agent", "policy.data_class")).toBe("usecase");
    expect(fieldStep("agent", "policy.models")).toBe("models");
    expect(fieldStep("agent", "policy.grants")).toBe("tools");
    expect(fieldStep("application", "policy.system_prompt")).toBe("prompt");
    expect(fieldStep("application", "policy.screening_mode")).toBe("screening");
    expect(fieldStep("agent", "limits.cost_per_day_usd")).toBe("limits");
    expect(fieldStep("agent", "client_key")).toBe("review");
    const taken = { field: "workload.id", error: "an attached agent named 'ticket-triage' already exists" };
    const later = { field: "policy.models", error: "pick a model" };
    expect(problemsAt("agent", "identity", [taken, later])).toEqual([taken]);
    expect(problemsAt("agent", "identity", [later])).toEqual([]);
    expect(problemsAt("agent", "review", [later])).toEqual([later]);
  });
});

describe("scopes, gates and the kept draft", () => {
  it("reads scopes as type:value references and refuses others in plain words", () => {
    expect(scopesOf(" a:b, c:d  a:b ")).toEqual(["a:b", "c:d"]);
    expect(scopeProblems("business_unit:motion")).toEqual([]);
    expect(scopeProblems("Motion")[0]).toMatch(/type:value/);
    expect(stepProblems("identity", agent({ scopes: "bad scope:" }), ctx)[0]).toMatch(/not: bad, scope:/);
  });

  it("names each field a gate still needs", () => {
    expect(gateFieldProblems({ name: "", approver_role: "r", threshold: "t", timeout: "5", on_timeout: "escalate", escalate_to: "" })).toEqual({ name: "needs a name.", escalate_to: "needs the role it escalates to." });
  });

  it("keeps a fallback only among the agent's other models", () => {
    expect(stepProblems("models", agent({ models: ["big"], fallbacks: ["big"] }), ctx)).toEqual(["A fallback is one of the agent's other models: big."]);
  });

  it("restores a kept draft with its step and idempotency key, filling fields it lacks, and ignores anything else", () => {
    const kept = keptOf(JSON.stringify({ draft: { kind: "application", name: "Helper" }, at: 3, clientKey: "wizard-abc" }));
    expect(kept).toMatchObject({ at: 3, clientKey: "wizard-abc", draft: { kind: "application", name: "Helper", models: [], scopes: "" } });
    expect(keptOf(null)).toBeNull();
    expect(keptOf("{not json")).toBeNull();
    expect(keptOf(JSON.stringify({ draft: { kind: "robot" }, at: 1, clientKey: "k" }))).toBeNull();
    expect(keptOf(JSON.stringify({ draft: { kind: "agent" }, at: 1 }))).toBeNull();
  });

  it("restores a kept draft of the kind asked for, or any kind when none is asked, and sets the other kind aside", () => {
    const kept = keptOf(JSON.stringify({ draft: { kind: "agent", name: "Triage" }, at: 2, clientKey: "wizard-k" }));
    expect(arrival(kept, undefined)).toEqual({ restore: kept, aside: null });
    expect(arrival(kept, "agent")).toEqual({ restore: kept, aside: null });
    expect(arrival(kept, "application")).toEqual({ restore: null, aside: kept });
    expect(arrival(null, "application")).toEqual({ restore: null, aside: null });
  });

  it("takes the workload's name for a new use case left unnamed, and asks for one only when both are blank", () => {
    expect(newCaseName(agent({ useCaseName: "  " }))).toBe("Ticket Triage");
    expect(newCaseName(agent({ useCaseName: " Triage " }))).toBe("Triage");
    expect(stepProblems("usecase", agent({ useCaseName: "" }), ctx)).toEqual([]);
    expect(stepProblems("usecase", agent({ useCaseName: "", name: "" }), ctx)).toContain("Name the use case.");
  });
});

describe("a bundle's progress", () => {
  const step = (patch: Partial<BundleStep>): BundleStep => ({
    step: "workload_approval",
    what: "approve",
    permission: "configure",
    second_person: true,
    not: ["owner@example.com"],
    eligible: ["second@example.com"],
    blocked_by: "",
    state: "awaiting",
    address: "POST /api/workloads/register/app-1/approve",
    body: { digest: "sha256:abc" },
    ...patch,
  });
  const bundle = (steps: BundleStep[]): BundleRead => ({
    bundle_id: "ob-1",
    workload_id: "app-1",
    use_case_id: "uc-1",
    proposed_by: { email: "owner@example.com" },
    created_at: "2026-12-10T10:00:00Z",
    state: "awaiting_approval",
    workload_state: "proposed",
    key_prefix: "afapp_12345678",
    steps,
  });

  it("reads each step's state and who can give it from the service, and says an approver sent it back", () => {
    const b = bundle([step({}), step({ step: "use_case_approval", permission: "approve", eligible: [], blocked_by: "nobody may take this step now", address: "PATCH /api/use-cases/uc-1", body: { state: "approved" } })]);
    const rows = bundleProgress("application", b);
    expect(rows.map((r) => [r.what, r.state])).toEqual([["Application proposed", "done"], ["Application approved", "waiting"], ["Use case approved", "waiting"]]);
    expect(rows[1].line).toBe("can be given by second@example.com");
    expect(rows[2].line).toBe("nobody may take this step now");
    const back = bundleProgress("agent", bundle([step({ state: "changes_requested" }), step({ step: "use_case_approval", state: "changes_requested" })]));
    expect(back[1]).toMatchObject({ state: "waiting", word: "changes asked", line: "an approver asked for changes; waiting for the proposer" });
    // A use case's is another thing: sent back it goes on waiting; this is a draft, rejected or changed, or a retired one.
    expect(back[2]).toMatchObject({ state: "failed", word: "not waiting" });
  });

  it("reads a step sent back by the one name the service computes, changes_requested (W-onboarding-41)", () => {
    // workloads/onboarding.py `_status` answers changes_requested on every read; no other word means it.
    expect(bundleProgress("agent", bundle([step({ state: "changes_requested" })]))[1].word).toBe("changes asked");
    expect(bundleProgress("agent", bundle([step({ state: "changed" })]))[1].word).toBeUndefined();
  });

  it("names who took a step from the step itself when the service says, so the register is not read for it (W-onboarding-28)", () => {
    const b = bundle([step({ state: "approved", by: "Second Person", at: "2026-12-10T11:20:00Z" })]);
    expect(bundleSaysWho(b)).toBe(true);
    expect(bundleProgress("agent", b)[1]).toMatchObject({ state: "done", line: "by Second Person · 10 Dec 2026, 11:20 UTC" });
    const unsaid = bundle([step({ state: "approved" })]);
    expect(bundleSaysWho(unsaid)).toBe(false);
    expect(bundleProgress("agent", unsaid, { workload_approval: "by Second" })[1].line).toBe("by Second");
  });

  it("bars the proposer, and sends change requests to the inbox's workload kind for agents and applications alike", () => {
    const b = bundle([step({}), step({ step: "use_case_approval", address: "PATCH /api/use-cases/uc-1" }), step({ step: "use_case_approval", state: "approved" })]);
    const mine = bundleActions("application", b, "OWNER@example.com");
    expect(mine).toHaveLength(2);
    expect(mine[0]).toMatchObject({ barred: "You proposed this, so someone else approves it", changeKind: "workload" });
    expect(mine[1].changeKind).toBe("use_case");
    expect(bundleActions("agent", b, "second@example.com")[0]).toMatchObject({ barred: "", changeKind: "workload" });
  });

  it("takes a step only at an address the service named in full", () => {
    expect(stepAddress(step({}))).toEqual({ method: "POST", path: "/api/workloads/register/app-1/approve" });
    expect(stepAddress(step({ address: "PATCH /api/use-cases/{id}" }))).toBeNull();
    expect(stepAddress(step({ address: "DELETE /api/x" }))).toBeNull();
  });

  it("sums a preset's flags up in one line: how many, and at which stages", () => {
    expect(presetHint([])).toBe("Flags instead of blocking: nothing.");
    expect(presetHint(["prompt:a", "prompt:b", "reply:c"])).toBe("Flags instead of blocking: 3 controls, at prompt, reply.");
    expect(presetHint(["tool_result:x"])).toBe("Flags instead of blocking: 1 control, at tool_result.");
  });
});
