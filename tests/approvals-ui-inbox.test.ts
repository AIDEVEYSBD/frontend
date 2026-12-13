import { describe, expect, it } from "vitest";
import { answeredOf, batchCheck, batchRejectable, byUrgency, counts, emailOf, itemKey, pageHref, personOf, serviceItems, viewOf, type InboxItem } from "@/components/inbox/model";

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

/** A waiting item as the service's inbox sends it. */
const served = (kind: string, id: string, extra: Record<string, unknown> = {}): InboxItem => serviceItems([{ kind, id, title: id, can_answer: true, ...extra }])[0];

describe("order and counts", () => {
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

describe("approval requests (application gates, workload budget holds)", () => {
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
  it("shows the asker the service names, and keeps null as null: no list is borrowed from (W3-approvals-ui-20)", () => {
    const [named] = serviceItems([SERVED]);
    expect(named.asked_by).toEqual({ sub: "accounts.google.com:second", email: "second.admin@example.com", name: "Second Admin" });
    const [unnamed] = serviceItems([{ ...SERVED, asked_by: null }]);
    expect(unnamed.asked_by).toBeNull();
    // A workload's request is asked by the workload: approvals/inbox.py `_requests` names it with no sub or email.
    const [byWorkload] = serviceItems([{ ...SERVED, kind: "approval_request", asked_by: { sub: "", email: "", name: "Claims bot", workload: { id: "claims-bot", kind: "application", name: "Claims bot" } } }]);
    expect(byWorkload.asked_by?.name).toBe("Claims bot");
  });
});

describe("answered approval requests, as the answered listing serves them", () => {
  it("names the answer, who gave it, and says when it expired or was withdrawn", () => {
    const out = answeredOf([
      { kind: "gate", id: "ar-1", title: "Pay out claim 8812 (EUR 14,200)?", workload: "claims-bot", answered_by: { name: "Second Admin", email: "second.admin@example.com" }, answered_at: "2026-12-10T10:00:00Z", approved: false, digest: "sha256:r", answered_as: null, state: "answered" },
      { kind: "gate", id: "ar-x", title: "Pay out claim 8813?", workload: "claims-bot", answered_by: null, answered_at: "2026-12-10T09:30:00Z", approved: false, digest: "sha256:x", answered_as: null, state: "expired" },
      { kind: "budget_hold", id: "ar-hold", title: "Claims bot reached its daily cost limit", workload: "claims-bot", answered_by: null, answered_at: "2026-12-10T09:00:00Z", approved: null, digest: "sha256:h", answered_as: null, state: "withdrawn" },
    ]);
    expect(out.map((a) => [a.kind, a.outcome, a.by])).toEqual([
      ["gate", "Refused", "Second Admin"],
      ["gate", "Expired", ""],
      ["budget_hold", "Withdrawn by the workload", ""],
    ]);
  });
});
