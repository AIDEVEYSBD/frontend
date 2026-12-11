import { describe, expect, it } from "vitest";
import {
  answeredItems,
  attachmentFacts,
  batchCheck,
  batchRejectable,
  byUrgency,
  connectionFacts,
  counts,
  emailOf,
  gateFacts,
  itemKey,
  pageHref,
  peerFacts,
  personOf,
  policyChangeFacts,
  requestFacts,
  serviceItems,
  toolServerFacts,
  useCaseFacts,
  viewOf,
  withFacts,
  type InboxItem,
} from "@/components/inbox/model";

describe("reading people", () => {
  it("takes the email out of a signature, and keeps a bare address", () => {
    expect(emailOf("Second Admin <Second.Admin@example.com>")).toBe("second.admin@example.com");
    expect(emailOf("admin@example.com")).toBe("admin@example.com");
    expect(emailOf("Admin")).toBe("");
  });
  it("reads every shape the services use", () => {
    expect(personOf("Admin <admin@example.com>")).toEqual({ email: "admin@example.com", name: "Admin" });
    expect(personOf({ sub: "accounts.google.com:admin", email: "" })).toEqual({ sub: "accounts.google.com:admin", email: "", name: "" });
    expect(personOf("")).toBeNull();
  });
});

/* The rows below are copied from what a backend built from the base answered on 2026-12-10 (scratch database). */
const PENDING_GATE = {
  run: "ticket-router-2026-12-10T03-07-56-wgil4y", agent: "ticket-router", node: "close", asks: "Close ticket INC-1042 and notify the requester?", shape: "decision",
  approvers: ["platform_admin"], deadline: "2026-12-10T05:07:56Z", waiting_since: "2026-12-10T03:07:56Z",
  started_by: { sub: "attached:ticket-router", email: "", name: "Ticket router (attached agent)" },
  author: { sub: "accounts.google.com:admin", email: "admin@example.com" }, authors: [{ sub: "accounts.google.com:admin", email: "admin@example.com" }],
};
const AGENTS = [
  { id: "contract-reader", name: "Contract reader", mode: "sdk", owner: "second.admin@example.com", created_at: "2026-12-10T03:07:56.538Z", grants: [], approval: { state: "awaiting", digest: "sha256:201d", proposed_by: ["second.admin@example.com"] }, attached_by: { sub: "accounts.google.com:second", name: "Second Admin", email: "second.admin@example.com" } },
  { id: "ticket-router", name: "Ticket router", created_at: "2026-12-10T03:07:56.517Z", approval: { state: "approved", by: { sub: "accounts.google.com:second", email: "second.admin@example.com", name: "Second Admin" }, at: "2026-12-10T03:07:56.530Z", digest: "sha256:201d" }, attached_by: { sub: "accounts.google.com:admin", name: "Admin", email: "admin@example.com" } },
];
const CHANGE = { id: "pc-cc733577cea5", target: { kind: "attached", id: "ticket-router" }, state: "pending", diff: { summary: ['limits: none to {"requests_per_minute": 120}'] }, reason: "Allow more runs an hour during the migration", effective_at: null, proposed_by: "Second Admin <second.admin@example.com>", proposed_at: "2026-12-10T03:08:00.797Z" };
const SERVER = { id: "ticket-tools", label: "Ticket tools", url: "http://tools.example.test:8621/mcp", status: "pending", pin: null, approvals: [], added_by: "Admin <admin@example.com>", added_at: "2026-12-10T03:07:56.573Z", credentials: ["standin_mcp_token"], credentials_waiting: true, last_scan: { note: "not read" } };
const PEER = { id: "partner-echo", label: "Partner echo agent", url: "https://tools.example.test:8622", status: "pending", card: null, approvals: [], added_by: "Admin <admin@example.com>", added_at: "2026-12-10T03:07:56.588Z", last_fetch: { ok: false, error: "the peer's agent card: 'tools.example.test' answered HTTP 404" }, signed_by: null };
const CONNECTIONS = [
  { id: "default", source: "deployment", state: "active", label: "Development endpoint" },
  { id: "conn-3c4c298870c2", kind: "openai", label: "Second regional endpoint", source: "console", state: "proposed", proposed_by: "Second Admin <second.admin@example.com>", proposed_at: "2026-12-10T03:07:56.601Z", approved_by: null, approved_at: null, base_url: "https://models.example.com/v1", model_names: ["gpt-4.1-mini"] },
];
const USE_CASE = { id: "uc-80fef69d44bd", name: "Ticket routing for IT service desk", owner: { name: "Admin", email: "admin@example.com" }, data_classes: ["internal"], autonomy: "L1", workload: "ticket-router", gates: [], state: "awaiting_approval", registered_at: "2026-12-10T03:08:00.908Z", registered_by: { sub: "accounts.google.com:admin", name: "Admin", email: "admin@example.com" } };

/** A waiting item as the service's inbox sends it. */
const served = (kind: string, id: string, extra: Record<string, unknown> = {}): InboxItem => serviceItems([{ kind, id, title: id, can_answer: true, ...extra }])[0];

describe("facts from the existing lists", () => {
  it("each list gives the facts of what waits, never who may answer", () => {
    const all = [
      ...gateFacts([PENDING_GATE]),
      ...attachmentFacts(AGENTS),
      ...policyChangeFacts([CHANGE, { ...CHANGE, id: "pc-done", state: "applied" }]),
      ...useCaseFacts([USE_CASE, { ...USE_CASE, id: "uc-draft", state: "draft" }]),
      ...toolServerFacts([SERVER]),
      ...peerFacts([PEER]),
      ...connectionFacts(CONNECTIONS),
    ];
    expect(all.map((i) => `${i.kind}:${i.id}`)).toEqual([
      "run_gate:ticket-router-2026-12-10T03-07-56-wgil4y",
      "attachment:contract-reader",
      "policy_change:pc-cc733577cea5",
      "use_case:uc-80fef69d44bd",
      "tool_server:ticket-tools",
      "peer:partner-echo",
      "model_connection:conn-3c4c298870c2",
    ]);
    for (const f of all) expect(Object.keys(f).sort()).toEqual(["asked_by", "detail", "id", "kind"]);
    const by = Object.fromEntries(all.map((i) => [i.kind, i]));
    expect(by.attachment.detail.digest).toBe("sha256:201d");
    expect(by.policy_change.detail).toMatchObject({ target_kind: "attached", target_id: "ticket-router" });
    expect(by.model_connection.detail.models).toEqual(["gpt-4.1-mini"]);
  });
  it("orders overdue first, then the nearest deadline, then the longest wait", () => {
    const a = served("run_gate", "a", { deadline: "2026-12-10T05:00:00Z" });
    const b = served("run_gate", "b", { deadline: "2026-12-10T04:00:00Z" });
    const c = served("attachment", "contract-reader", { can_answer: false, asked_at: "2026-12-10T03:07:56Z" });
    const d = served("peer", "p", { can_answer: false });
    expect([c, a, b].sort(byUrgency).map((i) => i.id)).toEqual(["b", "a", "contract-reader"]);
    expect(counts([a, b, c, d], Date.parse("2026-12-10T04:30:00Z"))).toEqual({ mine: 2, others: 2, overdue: 1, soon: 1 });
    expect(viewOf(d)).toBe("others");
    expect(viewOf(served("use_case", "u", { can_answer: undefined }))).toBe("mine");
  });
});

describe("answering together", () => {
  const gate = served("run_gate", "r1", { detail: { shape: "decision" }, decisions: ["approve", "reject"] });
  const gate2 = served("run_gate", "r2", { detail: { shape: "decision" }, decisions: ["approve", "reject"] });
  const formGate = served("run_gate", "r3", { detail: { shape: "form" } });
  const change = served("policy_change", "pc-1", { decisions: ["approve", "reject", "request_changes"] });
  const server = served("tool_server", "t1");
  const opened = new Set([itemKey(gate)]);
  it("takes decision gates and plain-yes kinds that are yours, once one was opened", () => {
    expect(batchCheck([gate, gate2], opened).ok).toBe(true);
    expect(batchCheck([gate, change], opened).ok).toBe(true);
    expect(batchRejectable([gate, change])).toBe(true);
  });
  it("refuses a lone item, a form gate, a tool server, and anything not yours", () => {
    expect(batchCheck([gate], opened).ok).toBe(false);
    expect(batchCheck([gate, formGate], opened).reason).toContain("form answer");
    expect(batchCheck([gate, server], opened).reason).toContain("answered on its own");
    expect(batchCheck([gate, served("run_gate", "r9", { can_answer: false, why_not: "You started this run." })], opened).reason).toContain("You started this run.");
  });
});

describe("answered", () => {
  it("collects answers across lists, newest first, leaving out the deployment's own connection", () => {
    const out = answeredItems({
      closed: [{ run: "r1", agent: "ticket-router", node: "close", approved: false, aborted: false, by: "Second Admin", at: "2026-12-10T04:00:00Z", note: "no", shape: "decision" }],
      agents: AGENTS,
      changes: [{ ...CHANGE, state: "rejected", rejected_by: "Admin <admin@example.com>", rejected_at: "2026-12-10T05:00:00Z", reject_reason: "too high" }],
      connections: CONNECTIONS,
    });
    expect(out.map((a) => [a.kind, a.outcome, a.by])).toEqual([
      ["policy_change", "Rejected", "Admin"],
      ["run_gate", "Refused", "Second Admin"],
      ["attachment", "Approved", "Second Admin"],
    ]);
  });
});

/* The request below has the published ApprovalRequest shape. */
const REQUEST = {
  id: "ar-3f9a0c41b7e2", object: "approval_request", kind: "gate", workload: { id: "claims-bot", kind: "application", name: "Claims bot" },
  correlation_id: "claim-8812", state: "waiting", approved: null, prompt: "Pay out claim 8812 (EUR 14,200)?", shape: "decision", fields: [], items: [], verdicts: [], transitions: {},
  evidence: { claim: "8812", amount: 14200 }, approvers: ["platform_admin"], deadline: "2026-12-11T09:00:00Z", on_timeout: "abort", hold: null, created_at: "2026-12-10T09:00:00.000Z",
};
const HOLD_REQUEST = { ...REQUEST, id: "ar-hold", kind: "budget_hold", prompt: "", hold: { code: "over_budget", metric: "cost_per_day", limit: 25, used: 25.4, window: "day", message: "Claims bot reached its daily cost limit" } };

describe("approval requests (application gates, workload budget holds)", () => {
  it("the requests list adds the shape's fields and the evidence; the asker is the workload", () => {
    const out = requestFacts([REQUEST, HOLD_REQUEST, { ...REQUEST, id: "ar-done", state: "answered" }]);
    expect(out.map((i) => [i.kind, i.id])).toEqual([
      ["approval_request", "ar-3f9a0c41b7e2"],
      ["workload_budget_hold", "ar-hold"],
    ]);
    expect(out[0].asked_by).toEqual({ name: "application Claims bot" });
    expect(out[0].detail.evidence).toEqual({ claim: "8812", amount: 14200 });
  });
  it("its Go to page is the workload's own page", () => {
    expect(pageHref(served("approval_request", "ar-1", { subject: { type: "workload", id: "claims-bot", name: "Claims bot" } }))).toBe("/workloads/claims-bot");
  });
  it("a form request takes an answer in its shape, and is not batched", () => {
    const form = served("approval_request", "ar-form", { detail: { shape: "form" }, decisions: ["answer"] });
    const yes = served("approval_request", "ar-1", { detail: { shape: "decision" } });
    const g = served("run_gate", "r1", { detail: { shape: "decision" } });
    const opened = new Set([itemKey(yes)]);
    expect(batchCheck([yes, form], opened).reason).toContain("form answer");
    expect(batchCheck([yes, g], opened).ok).toBe(true);
  });
});

/* The item below has the shape the approvals team's `GET /api/inbox` answers (api/approvals.md section 4). */
const SERVED = {
  kind: "attachment", id: "contract-reader", subject: { type: "workload", id: "contract-reader", name: "Contract reader" }, title: "Attachment of Contract reader (contract-reader)",
  asked_by: { sub: "accounts.google.com:second", email: "second.admin@example.com", name: "Second Admin" }, asked_at: "2026-12-10T03:07:56.538Z", deadline: null, state: "awaiting_approval",
  source_path: "/api/attached?id=contract-reader", detail: { digest: "sha256:201d" }, can_answer: false, why_not: "you attached 'contract-reader' or changed its policy, so a second person approves it",
  nobody_can_answer: false, nobody_why: null, permission: "configure", decisions: ["approve", "request_changes"], answer_path: "/api/inbox/attachment/contract-reader/answer", changes_requested: [],
};

describe("the service's inbox", () => {
  it("keeps the service's reading, decisions and answer path", () => {
    const [i] = serviceItems([SERVED]);
    expect(i.can_answer).toBe(false);
    expect(i.why_not).toContain("second person");
    expect(i.decisions).toEqual(["approve", "request_changes"]);
    expect(i.answer_path).toBe("/api/inbox/attachment/contract-reader/answer");
    expect(i.asked_by?.email).toBe("second.admin@example.com");
  });
  it("reads the contract's alternative names, and leaves what it does not say unknown", () => {
    const [i] = serviceItems([{ kind: "workload", id: "w-1", title: "Workload claims-bot", workload: { id: "claims-bot", name: "Claims bot" }, created: { by: { name: "Admin" }, at: "2026-12-10T09:00:00Z" }, state: "open" }]);
    expect(i.subject).toEqual({ type: "workload", id: "claims-bot", name: "Claims bot" });
    expect(i.asked_by?.name).toBe("Admin");
    expect(i.asked_at).toBe("2026-12-10T09:00:00Z");
    expect(i.can_answer).toBeNull();
    expect(i.permission).toBe("configure");
    expect(i.answer_path).toBe("/api/inbox/workload/w-1/answer");
  });
  it("lays the lists' facts under the service's item without changing who may answer", () => {
    const [i] = withFacts(serviceItems([SERVED]), attachmentFacts(AGENTS));
    expect(i.detail.mode).toBe("sdk");
    expect(i.detail.digest).toBe("sha256:201d");
    expect(i.can_answer).toBe(false);
  });
  it("borrows the list's asker only where the service names none", () => {
    const [named] = withFacts(serviceItems([SERVED]), [{ kind: "attachment", id: "contract-reader", asked_by: { name: "Someone else" }, detail: {} }]);
    expect(named.asked_by?.name).toBe("Second Admin");
    const [unnamed] = withFacts(serviceItems([{ ...SERVED, asked_by: null }]), [{ kind: "attachment", id: "contract-reader", asked_by: { name: "Second Admin" }, detail: {} }]);
    expect(unnamed.asked_by?.name).toBe("Second Admin");
  });
});

describe("answered approval requests", () => {
  it("names the answer, who gave it, and the deadline when it expired", () => {
    const out = answeredItems({
      requests: [
        { ...REQUEST, state: "answered", approved: false, answer: { approved: false, note: "amount too high" }, answered_by: { kind: "person", name: "Second Admin" }, answered_at: "2026-12-10T10:00:00Z" },
        { ...REQUEST, id: "ar-x", state: "expired", approved: false, answered_by: { kind: "deadline", name: "deadline" }, answered_at: "2026-12-10T09:30:00Z" },
        { ...HOLD_REQUEST, state: "answered", answer: { decision: "raise", raise_to: 40 }, answered_by: { kind: "person", name: "Admin" }, answered_at: "2026-12-10T09:00:00Z" },
        REQUEST,
      ],
    });
    expect(out.map((a) => [a.kind, a.outcome, a.by, a.note])).toEqual([
      ["approval_request", "Refused", "Second Admin", "amount too high"],
      ["approval_request", "Expired", "the deadline", ""],
      ["workload_budget_hold", "Limit raised", "Admin", ""],
    ]);
  });
});
