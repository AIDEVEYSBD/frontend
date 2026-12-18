import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// W3-onboarding-V2-01..07 (fix round 2 of verify-2):
//   V2-01 an untouched resubmit changes nothing the door stores: an agent with no allow-list keeps "any model";
//   V2-02 the workload's own waiting use case is edited with it and sent through its own PATCH (RW-81 "the waiting records");
//   V2-05 the steps an edit asks are one function (`problemsOf`) that the wizard and these tests read;
//   V2-06 the screening mode is sent only when it differs from the record's;
//   V2-07 a change request answered by a resubmission no longer offers "Edit and resubmit".
// V2-03 (the edit is not the tab's kept draft) is in tests/onboarding-resubmit-reload.test.ts.

vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Lead", email: "lead@example.com", sub: "sso:lead", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/onboarding" }));

import {
  draftFromAgent,
  draftFromApplication,
  EDIT_USE_CASE_SENT_LINE,
  gatesFromWire,
  KEPT_LINE,
  keptOf,
  NOTHING_TO_RESUBMIT,
  problemsOf,
  readForEdit,
  resubmit,
  resubmitBody,
  caseBody,
  withUseCase,
  type EditScope,
} from "@/components/onboarding/resubmit";
import { gatesBody, stepsOf, type Draft, type StepContext } from "@/components/onboarding/logic";
import { ModelsStep, UseCaseStep, type Choices } from "@/components/onboarding/steps";
import { Review } from "@/components/onboarding/review";
import { bundleOf, inboxReadings } from "@/lib/api/onboarding";
import { bundleView, StatusScreen } from "@/components/onboarding/status";
import { controls } from "./onboarding/markup";

const OWNER = "lead@example.com";

/** An attached agent exactly as backend attached/register.py `_view` serves it (I2), awaiting approval. */
const AGENT_VIEW = {
  id: "scan-agent", name: "Scan", mode: "sdk", framework: "custom", language: "python", owner: "sec", card_url: "", key_prefix: "afk_1",
  demo: false, created_at: "2026-12-10T10:00:00Z", last_seen: null, grants: ["finding.record"], gate_at: "", injection: "block", blocked: false,
  secret_name: "", model: "big", models: ["big", "small"], fallbacks: [], limits: {}, screening: {}, diagnose_blocks: false, screening_off: false,
  screening_mode: "enforce", runs30d: 0, cost30d: 0, denials30d: 0, gates30d: 0, p50ms: null, scope: {}, gates: [], data_class: "internal",
  policy_digest: "sha256:old", argument_limits: [], mass_action: null, review_before_sinks: null, handoff: null, on_behalf: null,
  approval: { state: "awaiting", digest: "sha256:old", proposed_by: [OWNER] }, block: null, attached_by: null,
};
/** A registered application as backend applications/register.py `view` serves it, its policy leaving screening_mode and gate_at unset. */
const APP_VIEW = {
  id: "app-1", name: "Policy desk", class: "chatbot", source: "application", owner: OWNER, autonomy: "L1", key_prefix: "afapp_1", blocked: false, block: null,
  policy: { models: ["big"], data_class: "internal", rate_per_minute: 30, budget: { amount_usd: 50, period: "week" }, system_prompt: "Answer from policy.", answers: "text", knowledge_stores: [] },
  created_at: "2026-12-10T10:00:00Z", created_by: OWNER, updated_at: "2026-12-10T10:00:00Z", removed_at: null, removed_by: null,
  policy_digest: "sha256:app", state: "proposed", approval: { state: "awaiting", digest: "sha256:app", proposed_by: [OWNER] },
};
/** The workload's own use case as backend usecases/register.py `_view` serves it, waiting for approval. */
const UC_VIEW = {
  id: "uc-1", name: "Scanning", owner: { email: OWNER }, data_classes: ["public", "internal"], autonomy: "L2", workload: "scan-agent",
  gates: [{ name: "Release", approver_role: "security_lead", threshold: "any write", timeout_minutes: 60, on_timeout: "escalate", escalate_to: "platform_admin" }],
  state: "awaiting_approval", registered_at: "2026-12-10T10:00:00Z", registered_by: { email: OWNER }, rag_sources: [], thresholds: {}, eval_criteria: [], approver_roles: [],
};

const MODELS = [
  { id: "big", label: "Big", price_in: 1, price_out: 2, cleared_for: ["public", "internal"] },
  { id: "small", label: "Small", price_in: 1, price_out: 1, cleared_for: ["public", "internal"] },
];
const CTX = { models: MODELS, useCases: [] } as unknown as StepContext;
const CHOICES = {
  models: { value: MODELS, error: "" },
  useCases: { value: [], error: "" },
  tools: { value: [], error: "" },
  presets: { value: [], error: "" },
  stores: { value: [], error: "" },
  appApproval: { value: "record", error: "" },
  bundle: { served: true, reason: "", join: "" },
  issuers: { value: [], error: "" },
  appGateAt: { taken: true, reason: "" },
} as unknown as Choices;
const draw = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/&#x27;/g, "'");

/** What the wizard holds after reading a record: the draft and its edit scope, as `readForEdit` builds them. */
function edited(kind: "agent" | "application", row: Record<string, unknown>, uc: Record<string, unknown> | null = null): { d: Draft; scope: EditScope } {
  const read = kind === "agent" ? draftFromAgent(row, OWNER) : draftFromApplication(row, OWNER);
  const d = uc ? withUseCase(read, uc) : read;
  return { d, scope: { base: d, kept: keptOf(kind, row), useCase: uc ? String(uc.id) : null, useCaseClasses: uc ? (uc.data_classes as string[]) : [], workloadWaiting: (row.approval as { state: string }).state !== "approved" } };
}

/** The keys of an agent's PATCH body that map one to one onto the record's own fields. */
const AGENT_KEYS = ["data_class", "model", "models", "fallbacks", "grants", "gate_at", "limits", "screening", "screening_mode"] as const;

describe("an untouched resubmit leaves the record as stored (W3-onboarding-V2-01, V2-06)", () => {
  const rows: [string, Record<string, unknown>][] = [
    ["a default with an allow-list", AGENT_VIEW],
    ["a default with no allow-list (any model offered)", { ...AGENT_VIEW, model: "big", models: [], fallbacks: [] }],
    ["a default and a fallback with no allow-list", { ...AGENT_VIEW, model: "big", models: [], fallbacks: ["small"] }],
    ["no default and no allow-list", { ...AGENT_VIEW, model: "", models: [], fallbacks: [] }],
    ["no default beside an allow-list", { ...AGENT_VIEW, model: "", models: ["big", "small"] }],
    ["monitor mode", { ...AGENT_VIEW, screening_mode: "monitor" }],
    ["limits and per-run caps", { ...AGENT_VIEW, limits: { requests_per_minute: 60, cost_per_day_usd: 5, per_run: { steps: 10, action: "hold" } } }],
    // W3-onboarding-V3-02 (verify-3 N2): rows whose stored order or shape the draft does not hold as such.
    ["a default that is not the list's first", { ...AGENT_VIEW, model: "small", models: ["big", "small"] }],
    ["grants and fallbacks in a stored order", { ...AGENT_VIEW, grants: ["ticket.read", "finding.record"], fallbacks: ["small"] }],
    ["a per-run cap stored without its action", { ...AGENT_VIEW, limits: { requests_per_minute: 60, per_run: { steps: 10 } } }],
  ];
  for (const [what, row] of rows) {
    it(`agent, ${what}: every key the PATCH sends equals the record's, and no asked step holds a problem`, () => {
      const { d, scope } = edited("agent", row);
      const body = resubmitBody(d, [], scope.kept, scope.base);
      for (const k of AGENT_KEYS) if (k in body) expect(body[k], k).toEqual(row[k]);
      // A key left out is kept by the door (it merges field by field); an untouched list or limits object is left out.
      expect(body, "models").not.toHaveProperty("models");
      expect(body, "limits").not.toHaveProperty("limits");
      expect(body.id).toBe(row.id);
      const asked = stepsOf("agent").slice(0, -1).flatMap((s) => problemsOf(s, d, CTX, scope));
      expect(asked).toEqual([]);
    });
  }

  it("an empty allow-list is kept: model, models and fallbacks are left out, so the door keeps them", () => {
    const row = { ...AGENT_VIEW, model: "big", models: [], fallbacks: ["small"] };
    expect(keptOf("agent", row)).toEqual(["models"]);
    const { d, scope } = edited("agent", row);
    const body = resubmitBody(d, [], scope.kept, scope.base);
    for (const k of ["model", "models", "fallbacks"]) expect(body).not.toHaveProperty(k);
    // Outside an edit the same draft still asks for a list (a new submission must name its models).
    expect(problemsOf("models", { ...d, models: [] }, CTX, null)).toContain("Pick at least one model.");
  });

  const appRows: [string, Record<string, unknown>][] = [
    ["a chatbot with screening_mode and gate_at unset", APP_VIEW],
    ["a bare chatbot (no rate, no budget)", { ...APP_VIEW, policy: { ...APP_VIEW.policy, rate_per_minute: null, budget: null, system_prompt: "" } }],
    ["a RAG application with stores", { ...APP_VIEW, class: "rag", policy: { models: ["big", "small"], data_class: "public", rate_per_minute: null, budget: { amount_usd: 12.5, period: "day" }, answers: "text", knowledge_stores: ["handbook", "faq"] } }],
    ["monitor with a threshold", { ...APP_VIEW, policy: { ...APP_VIEW.policy, screening_mode: "monitor", gate_at: "write", answers: "blocks" } }],
  ];
  for (const [what, row] of appRows) {
    it(`application, ${what}: every policy key the PATCH sends equals the record's, and no asked step holds a problem`, () => {
      const { d, scope } = edited("application", row);
      const body = resubmitBody(d, [], scope.kept, scope.base);
      const stored = row.policy as Record<string, unknown>;
      const policy = body.policy as Record<string, unknown>;
      // gate_at null is "none", which is what an unset one means; every other key is compared as served.
      for (const [k, v] of Object.entries(policy)) expect(v, k).toEqual(k === "gate_at" ? (stored.gate_at ?? null) : stored[k]);
      expect(body.name).toBe(row.name);
      expect(body).not.toHaveProperty("autonomy");
      if (!stored.screening_mode) expect(policy).not.toHaveProperty("screening_mode");
      expect(stepsOf("application").slice(0, -1).flatMap((s) => problemsOf(s, d, CTX, scope))).toEqual([]);
    });
  }

  it("a mode the proposer changes is still sent, either way", () => {
    const { d, scope } = edited("application", APP_VIEW);
    expect((resubmitBody({ ...d, screeningMode: "monitor" }, [], [], scope.base).policy as Record<string, unknown>).screening_mode).toBe("monitor");
    const m = edited("agent", { ...AGENT_VIEW, screening_mode: "monitor" });
    expect(resubmitBody({ ...m.d, screeningMode: "enforce" }, [], m.scope.kept, m.scope.base).screening_mode).toBe("enforce");
  });

  it("the models step is locked with the line, and Review says any model, not a default list", () => {
    const { d, scope } = edited("agent", { ...AGENT_VIEW, model: "big", models: [] });
    const step = draw(createElement(ModelsStep, { draft: d, set: () => {}, choices: { ...CHOICES, kept: scope.kept }, tried: false, editing: true }));
    expect(step).toContain(KEPT_LINE.models);
    expect(controls(step)).toEqual([]);
    const review = draw(createElement(Review, { draft: d, choices: { ...CHOICES, kept: scope.kept }, clientKey: "k", onEdit: () => {}, canSubmit: true, editing: true }));
    expect(review).toContain("any model offered; default big");
    expect(review).not.toContain("big (default)");
  });
});

describe("the workload's own waiting use case is edited with it (W3-onboarding-V2-02)", () => {
  afterEach(() => vi.unstubAllGlobals());
  type Sent = { method: string; url: string; body: unknown };
  /** Answer GETs from the views above and PATCHes as `patch` says; every request is recorded. */
  function serve(sent: Sent[], views: { agent?: Record<string, unknown>; uc?: Record<string, unknown>[] }, patch: (url: string) => Response = () => json({ agent: { ...AGENT_VIEW, policy_digest: "sha256:new" } })) {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = String(init?.method ?? "GET");
      sent.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
      if (method === "GET") return url.includes("/api/use-cases") ? json({ use_cases: views.uc ?? [] }) : json({ agents: [views.agent ?? AGENT_VIEW] });
      return patch(url);
    }));
  }
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", "x-request-id": "r" } });
  const patches = (sent: Sent[]) => sent.filter((s) => s.method === "PATCH");

  it("reads the use case beside the record: its name, autonomy and gates fill the draft, and the scope names it", async () => {
    const sent: Sent[] = [];
    serve(sent, { uc: [UC_VIEW, { ...UC_VIEW, id: "uc-other", workload: "other-agent" }] });
    const r = (await readForEdit("agent", "scan-agent", OWNER))!;
    expect(r.scope).toMatchObject({ useCase: "uc-1", useCaseClasses: ["public", "internal"], workloadWaiting: true, kept: [] });
    expect(r.draft).toMatchObject({ useCase: "uc-1", useCaseName: "Scanning", autonomy: "L2" });
    expect(gatesBody(r.draft.gates)).toEqual(UC_VIEW.gates);
    // An approved use case, or one of another workload, is not edited here.
    serve(sent, { uc: [{ ...UC_VIEW, state: "approved" }] });
    expect((await readForEdit("agent", "scan-agent", OWNER))!.scope.useCase).toBeNull();
    // An approved workload (only its use case was sent back) is read as not waiting, so its own PATCH is not sent.
    serve(sent, { agent: { ...AGENT_VIEW, approval: { state: "approved", digest: "sha256:old" } }, uc: [UC_VIEW] });
    expect((await readForEdit("agent", "scan-agent", OWNER))!.scope).toMatchObject({ workloadWaiting: false, useCase: "uc-1" });
  });

  it("an untouched use case sends nothing (its door would answer 409 for awaiting to awaiting); its gates read back unchanged", async () => {
    const { d, scope } = edited("agent", AGENT_VIEW, UC_VIEW);
    expect(caseBody(d, scope.base)).toBeNull();
    expect(gatesBody(gatesFromWire(UC_VIEW.gates))).toEqual(UC_VIEW.gates);
    const sent: Sent[] = [];
    serve(sent, {});
    expect(await resubmit(d, [], scope)).toEqual({ digest: "sha256:new", useCase: "unchanged", useCaseError: "" });
    expect(patches(sent).map((p) => p.url)).toEqual([expect.stringMatching(/\/api\/attached$/)]);
  });

  it("a moved ceiling the use case already covers sends only the workload's PATCH", async () => {
    const uc = { ...UC_VIEW, data_classes: ["public", "internal", "confidential"] };
    const { d, scope } = edited("agent", AGENT_VIEW, uc);
    const sent: Sent[] = [];
    serve(sent, {});
    expect(await resubmit({ ...d, ceiling: "confidential" }, [], scope)).toEqual({ digest: "sha256:new", useCase: "unchanged", useCaseError: "" });
    expect(patches(sent).map((p) => p.url)).toEqual([expect.stringMatching(/\/api\/attached$/)]);
  });

  it("a changed use case is sent after the workload: only what changed, then sent for approval again", async () => {
    const { d, scope } = edited("agent", AGENT_VIEW, UC_VIEW);
    const changed = { ...d, autonomy: "L1", gates: [] };
    expect(caseBody(changed, scope.base)).toEqual({ autonomy: "L1", gates: [], state: "awaiting_approval" });
    expect(caseBody({ ...d, ceiling: "public" }, scope.base, scope.useCaseClasses)).toEqual({ data_classes: ["public"], state: "awaiting_approval" });
    // A moved ceiling whose list the use case already holds is not sent: the door would see no edit and refuse the move (409).
    expect(caseBody({ ...d, ceiling: "confidential" }, scope.base, ["public", "internal", "confidential"])).toBeNull();
    const sent: Sent[] = [];
    serve(sent, {}, (url) => (url.includes("/api/use-cases/") ? json({ ...UC_VIEW, autonomy: "L1" }) : json({ agent: { ...AGENT_VIEW, policy_digest: "sha256:new" } })));
    expect(await resubmit(changed, [], scope)).toEqual({ digest: "sha256:new", useCase: "resubmitted", useCaseError: "" });
    const p = patches(sent);
    expect(p.map((x) => x.url)).toEqual([expect.stringMatching(/\/api\/attached$/), expect.stringMatching(/\/api\/use-cases\/uc-1$/)]);
    expect(p[1].body).toEqual({ autonomy: "L1", gates: [], state: "awaiting_approval" });
  });

  it("an approved workload whose use case was sent back: only the use case is sent; unchanged, nothing is", async () => {
    const approved = { ...AGENT_VIEW, approval: { state: "approved", digest: "sha256:old" } };
    const { d, scope } = edited("agent", approved, UC_VIEW);
    expect(scope.workloadWaiting).toBe(false);
    const sent: Sent[] = [];
    serve(sent, {}, () => json({ ...UC_VIEW, name: "Scanning v2" }));
    expect(await resubmit({ ...d, useCaseName: "Scanning v2" }, [], scope)).toEqual({ digest: null, useCase: "resubmitted", useCaseError: "" });
    expect(patches(sent).map((x) => x.url)).toEqual([expect.stringMatching(/\/api\/use-cases\/uc-1$/)]);
    await expect(resubmit(d, [], scope)).rejects.toThrow(NOTHING_TO_RESUBMIT);
    // Its own steps ask nothing (they are locked); the use-case step asks what a new one would.
    expect(problemsOf("models", { ...d, models: [] }, CTX, scope)).toEqual([]);
    expect(problemsOf("usecase", { ...d, useCaseName: " ", autonomy: "" }, CTX, scope)).toEqual(["Name the use case.", "Choose an autonomy level."]);
  });

  it("a refused use-case PATCH after the workload's is answered beside the digest; alone, it is the refusal", async () => {
    const { d, scope } = edited("agent", AGENT_VIEW, UC_VIEW);
    const sent: Sent[] = [];
    serve(sent, {}, (url) => (url.includes("/api/use-cases/") ? json({ error: "two gates are named 'Release'" }, 400) : json({ agent: { ...AGENT_VIEW, policy_digest: "sha256:new" } })));
    const r = await resubmit({ ...d, autonomy: "L1" }, [], scope);
    expect(r.digest).toBe("sha256:new");
    expect(r.useCase).toBe("unchanged");
    expect(r.useCaseError).toMatch(/two gates/);
    const only = edited("agent", { ...AGENT_VIEW, approval: { state: "approved" } }, UC_VIEW);
    await expect(resubmit({ ...only.d, autonomy: "L1" }, [], only.scope)).rejects.toThrow(/two gates/);
  });

  it("an application keeps its own autonomy equal to its use case's: sent with the policy, or alone once approved", async () => {
    const uc = { ...UC_VIEW, workload: "app-1", autonomy: "L1" };
    const waiting = edited("application", APP_VIEW, uc);
    expect(resubmitBody({ ...waiting.d, autonomy: "L2" }, [], [], waiting.scope.base)).toMatchObject({ autonomy: "L2" });
    const approved = edited("application", { ...APP_VIEW, approval: { state: "approved" } }, uc);
    const sent: Sent[] = [];
    serve(sent, {}, () => json({}));
    await resubmit({ ...approved.d, autonomy: "L2" }, [], approved.scope);
    expect(patches(sent).map((x) => [x.url.replace(/^.*\/api/, "/api"), x.body])).toEqual([
      ["/api/applications", { id: "app-1", autonomy: "L2" }],
      ["/api/use-cases/uc-1", { autonomy: "L2", state: "awaiting_approval" }],
    ]);
  });

  it("the use-case step draws the use case's own controls with the line, the ceiling locked once the workload is approved", () => {
    const { d } = edited("agent", AGENT_VIEW, UC_VIEW);
    const on = (choices: Choices) => controls(draw(createElement(UseCaseStep, { draft: d, set: () => {}, choices, tried: false, editing: true })));
    const label = (cs: ReturnType<typeof controls>, find: string) => cs.find((c) => c.tag.includes(find));
    const waiting = on({ ...CHOICES, edit: { useCase: true, workloadWaiting: true } });
    for (const f of ['id="ob-uc"', 'aria-label="How much it may do on its own"', 'aria-label="Most sensitive data it handles"']) expect(label(waiting, f)?.off, f).toBe(false);
    expect(draw(createElement(UseCaseStep, { draft: d, set: () => {}, choices: { ...CHOICES, edit: { useCase: true, workloadWaiting: true } }, tried: false, editing: true }))).toContain(EDIT_USE_CASE_SENT_LINE);
    const approved = on({ ...CHOICES, edit: { useCase: true, workloadWaiting: false } });
    expect(label(approved, 'aria-label="Most sensitive data it handles"')?.off).toBe(true);
    expect(label(approved, 'id="ob-uc"')?.off).toBe(false);
  });
});

describe("the steps an edit asks are one function (W3-onboarding-V2-05)", () => {
  it("with no waiting use case the use-case step asks nothing in an edit, and what a new submission asks otherwise", () => {
    const { d, scope } = edited("agent", AGENT_VIEW);
    const bare = { ...d, useCaseName: "", autonomy: "", gates: [{ name: "", approver_role: "", threshold: "", timeout: "", on_timeout: "escalate" as const, escalate_to: "" }] };
    expect(problemsOf("usecase", bare, CTX, scope)).toEqual([]);
    expect(problemsOf("usecase", { ...bare, name: "", useCase: "__new__" }, CTX, null).length).toBeGreaterThan(0);
    expect(problemsOf("usecase", bare, CTX, { ...scope, useCase: "uc-1" })).toContain("Choose an autonomy level.");
  });
});

describe("a change request answered by a resubmission (W3-onboarding-V2-07)", () => {
  const step = (s: string, wid: string) => ({ step: s, what: s, permission: "configure", second_person: true, not: [OWNER], eligible: ["second@example.com"], blocked_by: "", state: "awaiting", address: `POST /x/${wid}`, body: { digest: "sha256:abc" } });
  const b = bundleOf({ bundle_id: "ob-1", workload_id: "scan-agent", use_case_id: "uc-1", proposed_by: { email: OWNER, kind: "person" }, created_at: "2026-12-10T10:00:00Z", state: "awaiting_approval", workload_state: "proposed", key_prefix: "afk_1", steps: [step("workload_approval", "scan-agent"), step("use_case_approval", "uc-1")] });
  const view = bundleView("agent", b, OWNER, {});
  const screen = (about: string) => {
    const readings = inboxReadings({ items: [
      { kind: "workload", id: "scan-agent", can_answer: false, decisions: [], changes_requested: [], detail: { digest: "sha256:abc" }, asked_at: "2026-12-10T10:00:00Z" },
      { kind: "use_case", id: "uc-1", can_answer: false, decisions: [], detail: {}, asked_at: "2026-12-10T11:00:00Z", changes_requested: [{ by: { name: "Second" }, at: "2026-12-10T12:30:00Z", note: "autonomy too high", about }] },
    ] }, [{ kind: "workload", id: "scan-agent" }, { kind: "use_case", id: "uc-1" }]);
    return renderToStaticMarkup(createElement(StatusScreen, { kind: "agent", id: "scan-agent", view, error: "", notFound: "", readings, inboxError: "", appApproval: "record", reload: () => {} }));
  };

  it("asked of the use case as it stands: Edit and resubmit is offered (the wizard now edits it)", () => {
    const out = screen("2026-12-10T11:00:00Z");
    expect(out).toContain("Edit and resubmit");
    expect(out).toContain("Changes asked");
  });

  it("asked of an earlier version (the use case changed since): no longer offered, the note stays in the history", () => {
    const out = screen("2026-12-10T09:00:00Z");
    expect(out).not.toContain("Edit and resubmit");
    expect(out).not.toContain(">Changes asked<");
    expect(out).toContain("autonomy too high");
  });

  it("a request that does not say what it was asked about still counts", () => {
    expect(screen("")).toContain("Edit and resubmit");
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Resubmission } from "@/components/onboarding/wizard";

describe("what the wizard shows and wires for an edit (W3-onboarding-V2-02, V2-03, V2-05)", () => {
  it("the result names the digest, says the use case went again, or names the refusal beside what was written", () => {
    const out = (done: Parameters<typeof Resubmission>[0]["done"]) => draw(createElement(Resubmission, { kind: "agent", id: "scan-agent", done }));
    const both = out({ digest: "sha256:new", useCase: "resubmitted", useCaseError: "" });
    expect(both).toContain("sha256:new");
    expect(both).toContain("Its use case was sent for approval again.");
    const caseOnly = out({ digest: null, useCase: "resubmitted", useCaseError: "" });
    expect(caseOnly).toContain("The workload is approved and stays as it is.");
    const refused = out({ digest: "sha256:new", useCase: "unchanged", useCaseError: "two gates are named 'Release'" });
    expect(refused).toContain("The use case was not resubmitted");
    expect(refused).toContain("two gates are named 'Release'");
    expect(refused).not.toContain("sent for approval again");
  });

  // The console has no DOM test library, so the wizard component is not mounted; these lines are its wiring, read from source.
  it("the wizard asks problemsOf with the edit scope, keeps an edit out of the tab's draft, and locks an approved workload's steps", () => {
    const src = readFileSync(join(__dirname, "..", "components/onboarding/wizard.tsx"), "utf8");
    expect(src).toContain("const problems = problemsOf(step, draft, ctx, editScope);");
    expect(src).toContain("find((s) => problemsOf(s, draft, ctx, editScope).length > 0)");
    expect(src).not.toMatch(/\bstepProblems\(/);
    expect(src).toContain("useKeptDraft(start, Boolean(edit))");
    expect(src).toContain("if (!edit) window.sessionStorage.removeItem(DRAFT_STORE);");
    expect(src).toContain('readOnly={readOnly || (workloadLocked && step !== "usecase")}');
    expect(src).toContain("await resubmit(final, editPresets, scope)");
  });
});
