import { describe, expect, it } from "vitest";
import {
  answeredItems,
  attachmentItems,
  attachmentReading,
  batchCheck,
  batchRejectable,
  byUrgency,
  connectionItems,
  connectionReading,
  counts,
  emailOf,
  gateItems,
  gateReading,
  holdReading,
  isMe,
  pageHref,
  peerItems,
  peerReading,
  personOf,
  policyChangeItems,
  policyChangeReading,
  requestItems,
  serviceItems,
  toolServerItems,
  toolServerReading,
  useCaseItems,
  useCaseReading,
  viewOf,
  withFacts,
  type InboxItem,
  type Me,
  type Switches,
} from "@/components/inbox/model";

const ADMIN: Me = { sub: "accounts.google.com:admin", email: "admin@example.com", roles: ["platform_admin"], appRoles: ["platform_admin"], groups: [], permissions: ["view", "run", "approve", "deploy", "configure", "iam", "identity"] };
const SECOND: Me = { ...ADMIN, sub: "accounts.google.com:second", email: "second.admin@example.com" };
const AUDITOR: Me = { sub: "accounts.google.com:auditor", email: "auditor@example.com", roles: ["auditor"], appRoles: ["auditor"], groups: [], permissions: ["view"] };
const ON: Switches = { secondPerson: true, mcpTwoPerson: true };
const OFF: Switches = { secondPerson: false, mcpTwoPerson: true };
const UNREAD: Switches = { secondPerson: null, mcpTwoPerson: true };

describe("reading people", () => {
  it("takes the email out of a signature, and keeps a bare address", () => {
    expect(emailOf("Second Admin <Second.Admin@example.com>")).toBe("second.admin@example.com");
    expect(emailOf("admin@example.com")).toBe("admin@example.com");
    expect(emailOf("Admin")).toBe("");
  });
  it("reads every shape the services use and matches by subject or email", () => {
    expect(personOf("Admin <admin@example.com>")).toEqual({ email: "admin@example.com", name: "Admin" });
    expect(isMe(personOf({ sub: "accounts.google.com:admin", email: "" }), ADMIN)).toBe(true);
    expect(isMe(personOf("ADMIN@example.com"), ADMIN)).toBe(true);
    expect(isMe(personOf("Second Admin <second.admin@example.com>"), ADMIN)).toBe(false);
    expect(personOf("")).toBeNull();
  });
});

describe("who may answer", () => {
  const gate = { started_by: { sub: "attached:ticket-router", email: "", name: "Ticket router" }, authors: [{ sub: "accounts.google.com:admin", email: "admin@example.com" }], approvers: ["platform_admin"] };
  it("a run gate refuses an author, takes a second admin, and refuses someone without approve", () => {
    expect(gateReading(ADMIN, gate)).toEqual({ can: false, why: expect.stringContaining("changed this agent") });
    expect(gateReading(SECOND, gate).can).toBe(true);
    expect(gateReading(AUDITOR, gate)).toEqual({ can: false, why: "You do not hold approve." });
  });
  it("a run gate refuses the person who started the run", () => {
    expect(gateReading(SECOND, { ...gate, started_by: { sub: SECOND.sub, email: "" } }).why).toBe("You started this run, so a second person answers its gate.");
  });
  it("a run gate checks every author, not only the first", () => {
    expect(gateReading(SECOND, { ...gate, authors: [{ email: "x@example.com" }, { email: "second.admin@example.com" }] }).can).toBe(false);
  });
  it("a run gate names the role a non-admin lacks", () => {
    const reviewer: Me = { ...AUDITOR, roles: ["reviewer"], appRoles: ["reviewer"], permissions: ["view", "approve"] };
    expect(gateReading(reviewer, { ...gate, approvers: ["claims_lead"] })).toEqual({ can: false, why: "It needs claims_lead." });
    expect(gateReading(reviewer, { ...gate, approvers: ["reviewer"] }).can).toBe(true);
  });
  it("a budget hold refuses the run's starter", () => {
    expect(holdReading(ADMIN, { owner: { sub: ADMIN.sub } }).can).toBe(false);
    expect(holdReading(SECOND, { owner: { sub: ADMIN.sub } }).can).toBe(true);
  });
  it("an attachment follows the second_person switch: on refuses, off allows, unread is not known", () => {
    const a = { proposed_by: [{ email: "admin@example.com" }] };
    expect(attachmentReading(ADMIN, a, ON).can).toBe(false);
    expect(attachmentReading(ADMIN, a, OFF).can).toBe(true);
    expect(attachmentReading(ADMIN, a, UNREAD).can).toBeNull();
    expect(attachmentReading(SECOND, a, ON).can).toBe(true);
    expect(attachmentReading(AUDITOR, a, ON).why).toContain("configure");
  });
  it("a policy change on an attached agent also refuses whoever attached the agent", () => {
    const c = { proposed_by: personOf("Second Admin <second.admin@example.com>"), attached_by: personOf({ sub: ADMIN.sub, email: ADMIN.email }) };
    expect(policyChangeReading(SECOND, c, ON).why).toContain("You proposed this change");
    expect(policyChangeReading(ADMIN, c, ON).why).toContain("You attached this agent");
    expect(policyChangeReading({ ...SECOND, sub: "x", email: "third@example.com" }, c, ON).can).toBe(true);
  });
  it("a use case is not known for anyone but its registrant, whose answer is no", () => {
    expect(useCaseReading(ADMIN, { registered_by: { sub: ADMIN.sub } }, ON).can).toBe(false);
    expect(useCaseReading(SECOND, { registered_by: { sub: ADMIN.sub } }, ON).can).toBeNull();
    expect(useCaseReading(SECOND, { registered_by: { sub: ADMIN.sub } }, OFF).can).toBe(true);
  });
  it("a tool server needs a platform admin who did not register it, and something to approve", () => {
    const t = { added_by: personOf("Admin <admin@example.com>"), status: "pending", pinned: false, credentials_waiting: true };
    expect(toolServerReading(ADMIN, t, ON).can).toBe(false);
    expect(toolServerReading(SECOND, t, ON).can).toBe(true);
    expect(toolServerReading({ ...SECOND, roles: ["operator"], appRoles: ["operator"] }, t, ON).why).toBe("Only a platform admin approves a tool server.");
    expect(toolServerReading(SECOND, { ...t, credentials_waiting: false }, ON).can).toBe(false);
    expect(toolServerReading(SECOND, { ...t, status: "refused" }, ON).can).toBe(false);
  });
  it("a peer is never approved by its registrar, nor without a signed card", () => {
    expect(peerReading(ADMIN, { added_by: personOf("Admin <admin@example.com>"), has_card: true, signed: true }).can).toBe(false);
    expect(peerReading(SECOND, { added_by: personOf("Admin <admin@example.com>"), has_card: false, signed: false }).why).toContain("no agent card");
    expect(peerReading(SECOND, { added_by: personOf("Admin <admin@example.com>"), has_card: true, signed: true }).can).toBe(true);
  });
  it("a model connection refuses its proposer while second_person is on", () => {
    expect(connectionReading(SECOND, { proposed_by: personOf("Second Admin <second.admin@example.com>") }, ON).can).toBe(false);
    expect(connectionReading(ADMIN, { proposed_by: personOf("Second Admin <second.admin@example.com>") }, ON).can).toBe(true);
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
const SERVER = { id: "ticket-tools", label: "Ticket tools", url: "http://127.0.0.1:8621/mcp", status: "pending", pin: null, approvals: [], added_by: "Admin <admin@example.com>", added_at: "2026-12-10T03:07:56.573Z", credentials: ["standin_mcp_token"], credentials_waiting: true, last_scan: { note: "not read" } };
const PEER = { id: "partner-echo", label: "Partner echo agent", url: "https://127.0.0.1:8622", status: "pending", card: null, approvals: [], added_by: "Admin <admin@example.com>", added_at: "2026-12-10T03:07:56.588Z", last_fetch: { ok: false, error: "the peer's agent card: '127.0.0.1' answered HTTP 404" }, signed_by: null };
const CONNECTIONS = [
  { id: "default", source: "deployment", state: "active", label: "Development endpoint" },
  { id: "conn-3c4c298870c2", kind: "openai", label: "Second regional endpoint", source: "console", state: "proposed", proposed_by: "Second Admin <second.admin@example.com>", proposed_at: "2026-12-10T03:07:56.601Z", approved_by: null, approved_at: null, base_url: "https://models.example.com/v1", model_names: ["gpt-4.1-mini"] },
];
const USE_CASE = { id: "uc-80fef69d44bd", name: "Ticket routing for IT service desk", owner: { name: "Admin", email: "admin@example.com" }, data_classes: ["internal"], autonomy: "L1", workload: "ticket-router", gates: [], state: "awaiting_approval", registered_at: "2026-12-10T03:08:00.908Z", registered_by: { sub: "accounts.google.com:admin", name: "Admin", email: "admin@example.com" } };

describe("items from the existing lists", () => {
  it("lists only what waits, each with the address its answer goes to", () => {
    const attachers = { "ticket-router": personOf(AGENTS[1].attached_by) };
    const all: InboxItem[] = [
      ...gateItems([PENDING_GATE], SECOND),
      ...attachmentItems(AGENTS, SECOND, ON),
      ...policyChangeItems([CHANGE, { ...CHANGE, id: "pc-done", state: "applied" }], attachers, SECOND, ON),
      ...useCaseItems([USE_CASE, { ...USE_CASE, id: "uc-draft", state: "draft" }], SECOND, ON),
      ...toolServerItems([SERVER], SECOND, ON),
      ...peerItems([PEER], SECOND),
      ...connectionItems(CONNECTIONS, SECOND, ON),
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
    const by = Object.fromEntries(all.map((i) => [i.kind, i]));
    expect(by.run_gate.can_answer).toBe(true);
    expect(by.run_gate.deadline).toBe("2026-12-10T05:07:56Z");
    expect(by.attachment.can_answer).toBe(false);
    expect(by.attachment.detail.digest).toBe("sha256:201d");
    expect(by.policy_change.can_answer).toBe(false);
    expect(by.use_case.can_answer).toBeNull();
    expect(by.tool_server.can_answer).toBe(true);
    expect(by.peer.can_answer).toBe(false);
    expect(by.model_connection.can_answer).toBe(false);
    expect(by.model_connection.decisions).toEqual(["approve", "reject"]);
    expect(by.use_case.decisions).toEqual(["approve"]);
    expect(by.policy_change.answer_path).toBe("/api/policy/changes/pc-cc733577cea5/approve");
    expect(pageHref(by.peer)).toBe("/configuration?tab=connections#peer-partner-echo");
    expect(viewOf(by.use_case)).toBe("mine");
    expect(viewOf(by.peer)).toBe("others");
  });
  it("orders overdue first, then the nearest deadline, then the longest wait", () => {
    const a = gateItems([{ ...PENDING_GATE, run: "a", deadline: "2026-12-10T05:00:00Z" }], ADMIN)[0];
    const b = gateItems([{ ...PENDING_GATE, run: "b", deadline: "2026-12-10T04:00:00Z" }], ADMIN)[0];
    const c = attachmentItems(AGENTS, ADMIN, ON)[0];
    expect([c, a, b].sort(byUrgency).map((i) => i.id)).toEqual(["b", "a", "contract-reader"]);
    expect(counts([a, b, c], Date.parse("2026-12-10T04:30:00Z"))).toEqual({ mine: 1, others: 2, overdue: 1, soon: 1 });
  });
});

describe("answering together", () => {
  const gate = gateItems([PENDING_GATE], SECOND)[0];
  const gate2 = gateItems([{ ...PENDING_GATE, run: "r2" }], SECOND)[0];
  const formGate = gateItems([{ ...PENDING_GATE, run: "r3", shape: "form" }], SECOND)[0];
  const change = policyChangeItems([CHANGE], {}, ADMIN, ON)[0];
  const server = toolServerItems([SERVER], SECOND, ON)[0];
  it("takes decision gates and plain-yes kinds that are yours", () => {
    expect(batchCheck([gate, gate2]).ok).toBe(true);
    expect(batchCheck([gate, change]).ok).toBe(true);
    expect(batchRejectable([gate, change])).toBe(true);
  });
  it("refuses a lone item, a form gate, a tool server, and anything not yours", () => {
    expect(batchCheck([gate]).ok).toBe(false);
    expect(batchCheck([gate, formGate]).reason).toContain("form answer");
    expect(batchCheck([gate, server]).reason).toContain("answered on its own");
    expect(batchCheck([gate, gateItems([PENDING_GATE], ADMIN)[0]]).ok).toBe(false);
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
  it("lists waiting requests with the service's own reading of who may answer", () => {
    const out = requestItems([REQUEST, HOLD_REQUEST, { ...REQUEST, id: "ar-done", state: "answered" }], {
      "ar-3f9a0c41b7e2": { can_answer: false, why_not: "you are behind the workload claims-bot" },
      "ar-hold": { failed: "GET /api/approvals/requests/ar-hold answered 500" },
    });
    expect(out.map((i) => [i.kind, i.id, i.can_answer])).toEqual([
      ["approval_request", "ar-3f9a0c41b7e2", false],
      ["workload_budget_hold", "ar-hold", null],
    ]);
    expect(out[0].why_not).toBe("you are behind the workload claims-bot");
    expect(out[0].decisions).toEqual(["approve", "reject"]);
    expect(out[0].deadline).toBe("2026-12-11T09:00:00Z");
    expect(out[0].answer_path).toBe("/api/approvals/requests/ar-3f9a0c41b7e2/answer");
    expect(pageHref(out[0])).toBe("/applications/claims-bot");
    expect(out[1].title).toBe("Claims bot reached its daily cost limit");
    expect(out[1].decisions).toEqual(["raise", "keep"]);
    expect(out[1].why_not).toContain("could not be read");
  });
  it("a request not read one by one is not known, never yes", () => {
    expect(requestItems([REQUEST], {})[0].can_answer).toBeNull();
  });
  it("a form request takes an answer in its shape, and is not batched", () => {
    const form = requestItems([{ ...REQUEST, id: "ar-form", shape: "form" }], { "ar-form": { can_answer: true, why_not: null } })[0];
    const yes = requestItems([REQUEST], { "ar-3f9a0c41b7e2": { can_answer: true, why_not: null } })[0];
    expect(form.decisions).toEqual(["answer"]);
    expect(batchCheck([yes, form]).reason).toContain("form answer");
    expect(batchCheck([yes, gateItems([PENDING_GATE], SECOND)[0]]).ok).toBe(true);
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
    const listed = attachmentItems(AGENTS, SECOND, ON);
    const [i] = withFacts(serviceItems([SERVED]), listed);
    expect(i.detail.mode).toBe("sdk");
    expect(i.detail.digest).toBe("sha256:201d");
    expect(i.can_answer).toBe(false);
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
