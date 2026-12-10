import { afterEach, describe, expect, it, vi } from "vitest";
import { answerBatch, answerItem, readInbox } from "@/lib/api/approvals-ui";
import { answeredItems, attachmentItems, carries, gateRules, nobodyReason, personOf, sameKind, serviceItems, toolApprovalBody, toolPrefill, toolServerItems, workloadItems, type InboxItem, type Me } from "@/components/inbox/model";
import { LIST_EVERY_MS } from "@/lib/api/approvals-ui";

/* The inbox's data-access module against a stubbed service: which reads it makes, how it reads 404/405/501 and
   failures, and the exact body each answer sends to each address. */

const SECOND: Me = { sub: "accounts.google.com:second", email: "second.admin@example.com", roles: ["platform_admin"], appRoles: ["platform_admin"], groups: [], permissions: ["view", "approve", "configure"] };

interface Sent {
  method: string;
  url: string;
  body: unknown;
}

type Route = (method: string, url: string) => Response | undefined;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** Stub fetch: each call is recorded; `route` answers it, and anything it leaves gets an empty list of the right name. */
function stub(route: Route): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    sent.push({ method, url: input, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return route(method, input) ?? json(EMPTY[input.split("?")[0]] ?? {});
  });
  return sent;
}

const EMPTY: Record<string, unknown> = {
  "/api/approvals": { pending: [], closed: [] },
  "/api/budget/holds": { holds: [] },
  "/api/attached": { agents: [] },
  "/api/policy/changes": { changes: [] },
  "/api/use-cases": { use_cases: [] },
  "/api/mcp": { servers: [], two_person: true },
  "/api/peers": { peers: [] },
  "/api/models/connections": { connections: [] },
  "/api/approvals/requests": { requests: [], count: 0 },
  "/api/workloads/register": { workloads: [], count: 0 },
  "/api/controls/settings": { controls: [{ key: "second_person", value: "on" }] },
};

afterEach(() => vi.unstubAllGlobals());

/** An item as the service's inbox would send it, for the answer tests. */
function svc(kind: InboxItem["kind"], id: string, detail: Record<string, unknown> = {}, extra: Partial<InboxItem> = {}): InboxItem {
  return {
    kind,
    id,
    subject: { type: kind, id, name: id },
    title: id,
    asked_by: null,
    asked_at: null,
    deadline: null,
    state: "waiting",
    can_answer: true,
    reading_by: "service",
    why_not: null,
    nobody_can_answer: false,
    nobody_why: null,
    permission: "approve",
    decisions: ["approve", "reject"],
    answer_path: `/api/inbox/${kind}/${id}/answer`,
    source_path: "",
    changes_requested: [],
    detail,
    ...extra,
  };
}

/* A tool server as `GET /api/mcp` lists it after its list changed: the new pin's risks are unset, the last approval marked lookup_ticket. */
const CHANGED_SERVER = {
  id: "desk",
  label: "Service desk tools",
  status: "changed",
  max_data_class: "confidential",
  credentials_waiting: false,
  added_by: "Admin <admin@example.com>",
  pin: {
    digest: "sha256:new",
    tools: [
      { name: "close_ticket", description: "Close one ticket, now with a reason.", risk: null, risk_from_hints: "destructive", outbound: false },
      { name: "lookup_ticket", description: "Read one ticket by id.", risk: null, risk_from_hints: "read", outbound: false },
    ],
  },
  approvals: [{ by: "Second Admin <second.admin@example.com>", at: "2026-12-10T05:37:16.177Z", digest: "sha256:old", outbound: ["lookup_ticket"] }],
};

describe("readInbox: which path, and how each answer is read", () => {
  it("uses the service's inbox when it is served, with the lists' facts underneath", async () => {
    const sent = stub((m, url) =>
      url === "/api/inbox"
        ? json({ items: [{ kind: "tool_server", id: "desk", title: "Tool server desk (changed)", can_answer: true, decisions: ["approve", "request_changes"], answer_path: "/api/inbox/tool_server/desk/answer", detail: { url_host: "127.0.0.1:8621" } }], kinds: ["tool_server", "workload"] })
        : url === "/api/mcp"
          ? json({ servers: [CHANGED_SERVER], two_person: true })
          : undefined,
    );
    const r = await readInbox(SECOND);
    expect(r.servedBy).toBe("service");
    expect(r.items).toHaveLength(1);
    expect(r.items[0].reading_by).toBe("service");
    expect(r.items[0].detail.tools).toHaveLength(2);
    expect(r.items[0].detail.max_data_class).toBe("confidential");
    expect(r.kinds).toEqual(["tool_server", "workload"]);
    // Served: the requests are not read one by one.
    expect(sent.filter((s) => s.url.startsWith("/api/approvals/requests/"))).toHaveLength(0);
  });

  it.each([404, 405, 501])("assembles from the lists when /api/inbox answers %i", async (status) => {
    stub((m, url) => (url === "/api/inbox" ? json({ error: "no such address" }, status) : undefined));
    const r = await readInbox(SECOND);
    expect(r.servedBy).toBe("console");
    expect(r.inboxProblem).toBe("");
    expect(r.changeRequests).toBe(false);
  });

  it("reads each waiting request once for the service's reading, in console mode", async () => {
    const sent = stub((m, url) => {
      if (url === "/api/inbox") return json({ error: "Not Found" }, 404);
      if (url === "/api/approvals/requests") return json({ requests: [{ id: "ar-1", kind: "gate", state: "waiting", workload: { id: "claims", kind: "application", name: "Claims" }, shape: "decision" }, { id: "ar-2", kind: "gate", state: "answered", workload: { id: "claims", kind: "application", name: "Claims" } }] });
      if (url === "/api/approvals/requests/ar-1") return json({ request: { id: "ar-1", can_answer: false, why_not: "you registered this application" } });
      return undefined;
    });
    const r = await readInbox(SECOND);
    expect(sent.filter((s) => s.url.startsWith("/api/approvals/requests/")).map((s) => s.url)).toEqual(["/api/approvals/requests/ar-1"]);
    const item = r.items.find((i) => i.id === "ar-1")!;
    expect(item.can_answer).toBe(false);
    expect(item.reading_by).toBe("service");
    expect(item.why_not).toBe("you registered this application");
  });

  it("shows a failed list as failed, a missing one as not served, and keeps the rest", async () => {
    stub((m, url) => {
      if (url === "/api/inbox") return json({}, 404);
      if (url === "/api/approvals") return json({ error: "the run store did not answer" }, 500);
      if (url === "/api/approvals/requests") return json({ detail: "Method Not Allowed" }, 405);
      if (url === "/api/peers") return json({ peers: [{ id: "p1", label: "Partner", status: "pending", card: {}, signed_by: "x", added_by: "Admin <admin@example.com>" }] });
      return undefined;
    });
    const r = await readInbox(SECOND);
    const gates = r.sources.find((s) => s.path === "/api/approvals")!;
    expect(gates).toMatchObject({ state: "failed", message: "the run store did not answer" });
    expect(r.sources.find((s) => s.path === "/api/approvals/requests")).toMatchObject({ state: "not_served", message: "GET /api/approvals/requests answered 405" });
    expect(r.kinds).not.toContain("approval_request");
    expect(r.items.map((i) => i.kind)).toEqual(["peer"]);
    expect(r.items[0].reading_by).toBe("console");
  });

  it("says when the service's inbox failed or sent no items list, and falls back to the lists", async () => {
    stub((m, url) => (url === "/api/inbox" ? json({ error: "the inbox store did not answer" }, 500) : undefined));
    expect((await readInbox(SECOND)).inboxProblem).toBe("the inbox store did not answer");
    stub((m, url) => (url === "/api/inbox" ? json({ count: 0 }) : undefined));
    const r = await readInbox(SECOND);
    expect(r.servedBy).toBe("console");
    expect(r.inboxProblem).toBe("GET /api/inbox answered without an items list");
  });

  it("carries the longest Retry-After of a 429 or 503 so the next read waits", async () => {
    stub((m, url) => (url === "/api/mcp" ? json({ error: "slow down" }, 429, { "retry-after": "30" }) : url === "/api/peers" ? json({ error: "busy" }, 503, { "retry-after": "12" }) : undefined));
    expect((await readInbox(SECOND)).retryAfterS).toBe(30);
  });

  it("lists applications awaiting approval as workload items in console mode", async () => {
    stub((m, url) => {
      if (url === "/api/inbox") return json({}, 404);
      if (url === "/api/workloads/register?kind=application&state=proposed")
        return json({ workloads: [{ id: "app-1", kind: "application", name: "Claims bot", state: "proposed", policy_digest: "sha256:abc", approval: { state: "awaiting", proposed_by: ["admin@example.com"] } }] });
      return undefined;
    });
    const r = await readInbox(SECOND);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ kind: "workload", id: "app-1", can_answer: true, answer_path: "/api/workloads/register/app-1/approve" });
    expect(r.items[0].detail.digest).toBe("sha256:abc");
  });
});

describe("answerItem: the body each address gets", () => {
  it("sends a pinned tool list's risks, outbound marks and data class, in both modes", async () => {
    const [item] = toolServerItems([CHANGED_SERVER], SECOND, { secondPerson: true, mcpTwoPerson: true });
    const decided = toolPrefill(item);
    expect(decided).toEqual({ risks: { close_ticket: "", lookup_ticket: "" }, outbound: { close_ticket: false, lookup_ticket: true }, max_data_class: "confidential" });
    const tool = toolApprovalBody({ ...decided, risks: { close_ticket: "destructive", lookup_ticket: "read" } });
    expect(tool).toEqual({ risks: { close_ticket: "destructive", lookup_ticket: "read" }, max_data_class: "confidential", outbound: ["lookup_ticket"] });

    let sent = stub(() => json({ server: {} }));
    await answerItem(item, "approve", { note: "", tool }, "console");
    expect(sent).toEqual([{ method: "POST", url: "/api/mcp/desk/approve", body: tool }]);

    sent = stub(() => json({ result: {} }));
    await answerItem({ ...item, answer_path: "/api/inbox/tool_server/desk/answer" }, "approve", { note: "ok", tool }, "service");
    expect(sent[0]).toEqual({ method: "POST", url: "/api/inbox/tool_server/desk/answer", body: { decision: "approve", ...tool } });
  });

  it("refuses to send a pinned list's approval without its risks, and sends none for credentials", async () => {
    const [item] = toolServerItems([CHANGED_SERVER], SECOND, { secondPerson: true, mcpTwoPerson: true });
    let sent = stub(() => json({}));
    const o = await answerItem(item, "approve", { note: "" }, "service");
    expect(o.ok).toBe(false);
    expect(sent).toHaveLength(0);

    const [waiting] = toolServerItems([{ ...CHANGED_SERVER, status: "pending", credentials_waiting: true, pin: null }], SECOND, { secondPerson: true, mcpTwoPerson: true });
    sent = stub(() => json({ server: { status: "pending" } }));
    await answerItem(waiting, "approve", { note: "" }, "console");
    expect(sent).toEqual([{ method: "POST", url: "/api/mcp/desk/approve", body: undefined }]);
  });

  it("a risk left unset is not sent, and an outbound mark on a tool that is not read is not sent", () => {
    expect(toolApprovalBody({ risks: { a: "", b: "write" }, outbound: { a: true, b: true }, max_data_class: "internal" })).toEqual({ risks: { b: "write" }, max_data_class: "internal" });
  });

  it("approves a workload at its digest, on its own address or through the inbox", async () => {
    const [w] = workloadItems([{ id: "app-1", kind: "application", name: "Claims bot", state: "proposed", policy_digest: "sha256:abc", approval: { state: "awaiting", proposed_by: ["lead@example.com"] } }], SECOND, { secondPerson: true, mcpTwoPerson: true });
    let sent = stub(() => json({ workload: {} }));
    await answerItem(w, "approve", { note: "" }, "console");
    expect(sent).toEqual([{ method: "POST", url: "/api/workloads/register/app-1/approve", body: { digest: "sha256:abc" } }]);

    sent = stub(() => json({ result: {} }));
    await answerItem(svc("workload", "ticket-router", { digest: "sha256:def" }), "approve", { note: "seen" }, "service");
    expect(sent[0].body).toEqual({ decision: "approve", digest: "sha256:def" });
  });

  it("never posts an approval of an agent or workload without its digest", async () => {
    const sent = stub(() => json({}));
    const o = await answerItem(svc("workload", "x", {}), "approve", { note: "" }, "service");
    expect(o).toMatchObject({ ok: false, status: 0 });
    expect(sent).toHaveLength(0);
  });

  it("dispatches each kind to its own address in console mode", async () => {
    const sent = stub(() => json({}));
    await answerItem(svc("run_gate", "r1"), "reject", { note: "no" }, "console");
    await answerItem(svc("budget_hold", "h1"), "continue", { raise_to: 9, reason: "quarter end" }, "console");
    await answerItem(svc("budget_hold", "h2"), "stop", { reason: "enough" }, "console");
    await answerItem(svc("attachment", "a1", { digest: "sha256:1" }), "approve", {}, "console");
    await answerItem(svc("policy_change", "pc-1"), "reject", { reason: "too high" }, "console");
    await answerItem(svc("policy_change", "pc-2"), "approve", { note: "fine" }, "console");
    await answerItem(svc("use_case", "uc-1"), "approve", {}, "console");
    await answerItem(svc("peer", "p1"), "approve", {}, "console");
    await answerItem(svc("model_connection", "mc-1"), "reject", { reason: "wrong region" }, "console");
    await answerItem(svc("approval_request", "ar-1"), "approve", { note: "paid" }, "console");
    await answerItem(svc("approval_request", "ar-2"), "answer", { answer: { aborted: true, reason: "duplicate claim" }, note: "duplicate claim" }, "console");
    await answerItem(svc("workload_budget_hold", "ar-3"), "raise", { raise_to: 8, for_hours: 12, note: "surge" }, "console");
    expect(sent.map((s) => [s.method, s.url, s.body])).toEqual([
      ["POST", "/api/approvals/r1", { approved: false, note: "no" }],
      ["POST", "/api/budget/holds/h1/decide", { decision: "continue", raise_to: 9, reason: "quarter end" }],
      ["POST", "/api/budget/holds/h2/decide", { decision: "stop", reason: "enough" }],
      ["POST", "/api/attached/a1/approve", { digest: "sha256:1" }],
      ["POST", "/api/policy/changes/pc-1/reject", { reason: "too high" }],
      ["POST", "/api/policy/changes/pc-2/approve", { note: "fine" }],
      ["PATCH", "/api/use-cases/uc-1", { state: "approved" }],
      ["POST", "/api/peers/p1/approve", undefined],
      ["POST", "/api/models/connections/mc-1/reject", { reason: "wrong region" }],
      ["POST", "/api/approvals/requests/ar-1/answer", { approved: true, note: "paid" }],
      ["POST", "/api/approvals/requests/ar-2/answer", { answer: { aborted: true, reason: "duplicate claim" }, note: "duplicate claim" }],
      ["POST", "/api/approvals/requests/ar-3/answer", { decision: "raise", raise_to: 8, for_hours: 12, note: "surge" }],
    ]);
  });

  it("hands back the service's refusal unchanged, and reads 404/501 as not served", async () => {
    stub((m, url) => (url.includes("pc-1") ? json({ error: "you proposed policy change pc-1, so someone other than you approves it" }, 403) : json({ error: "not built: reject of a use case; use request_changes" }, 501)));
    expect(await answerItem(svc("policy_change", "pc-1"), "approve", { note: "" }, "service")).toEqual({ ok: false, status: 403, message: "you proposed policy change pc-1, so someone other than you approves it", notServed: false });
    expect(await answerItem(svc("use_case", "uc-1"), "reject", { note: "" }, "service")).toMatchObject({ ok: false, status: 501, notServed: true });
  });
});

describe("answerBatch", () => {
  it("sends console-mode run gates together and every other item on its own", async () => {
    const sent = stub((m, url) => (url === "/api/approvals" ? json({ results: [{ run: "r1", ok: true }, { run: "r2", ok: false, error: "you started this run" }] }) : json({})));
    const rows = await answerBatch([svc("run_gate", "r1"), svc("run_gate", "r2"), svc("peer", "p1")], "approve", { note: "ok" }, "console");
    expect(sent.map((s) => [s.url, s.body])).toEqual([
      ["/api/approvals", { runs: ["r1", "r2"], approved: true, note: "ok" }],
      ["/api/peers/p1/approve", undefined],
    ]);
    expect(rows.map((r) => [r.item.id, r.outcome.ok])).toEqual([
      ["r1", true],
      ["r2", false],
      ["p1", true],
    ]);
    expect(rows[1].outcome).toMatchObject({ message: "you started this run" });
  });

  it("sends a gate's shaped answer through the service's inbox as decision answer", async () => {
    const sent = stub(() => json({ result: {} }));
    await answerItem(svc("approval_request", "ar-9", {}, { decisions: ["answer"] }), "answer", { answer: { amount_eur: 14200, channel: "bank" }, note: "agreed" }, "service");
    expect(sent[0]).toEqual({ method: "POST", url: "/api/inbox/approval_request/ar-9/answer", body: { decision: "answer", answer: { amount_eur: 14200, channel: "bank" }, note: "agreed" } });
  });

  it("goes through the service's inbox one by one when it is served", async () => {
    const sent = stub(() => json({ result: {} }));
    await answerBatch([svc("run_gate", "r1"), svc("workload", "w1", { digest: "sha256:w" })], "approve", { note: "" }, "service");
    expect(sent.map((s) => [s.url, s.body])).toEqual([
      ["/api/inbox/run_gate/r1/answer", { decision: "approve", note: "" }],
      ["/api/inbox/workload/w1/answer", { decision: "approve", digest: "sha256:w" }],
    ]);
  });
});

describe("nobodyReason", () => {
  it("drops the words the row already says", () => {
    expect(nobodyReason("nobody can answer this item: 3 people hold a role today, and each is barred")).toBe("3 people hold a role today, and each is barred");
    expect(nobodyReason("nobody can answer policy change pc-1a2b: the proposer is barred")).toBe("The proposer is barred");
    expect(nobodyReason(null)).toBe("");
  });
});

describe("names", () => {
  it("reads a signature sent as a name into a name and an email", () => {
    expect(personOf({ sub: "s1", email: "", name: "Admin <admin@example.com>" })).toEqual({ sub: "s1", email: "admin@example.com", name: "Admin" });
    expect(personOf("Second Admin <second.admin@example.com>")).toEqual({ email: "second.admin@example.com", name: "Second Admin" });
  });
});

describe("answered and kinds", () => {
  it("names the person who answered a run gate by the signer's name", () => {
    const [a] = answeredItems({ closed: [{ run: "r1", agent: "ticket-router", node: "close", approved: true, shape: "decision", by: "second.admin@example.com", by_name: "Second Admin", at: "2026-12-10T05:46:00Z", note: "ok" }] });
    expect(a.by).toBe("Second Admin");
    const [b] = answeredItems({ closed: [{ run: "r2", approved: false, by: "second.admin@example.com", at: "2026-12-10T05:47:00Z" }] });
    expect(b.by).toBe("second.admin@example.com");
  });

  it("treats attachment and workload as one kind in the filter", () => {
    expect(sameKind("attachment", "workload")).toBe(true);
    expect(sameKind("workload", "attachment")).toBe(true);
    expect(sameKind("peer", "workload")).toBe(false);
    expect(sameKind("peer", "")).toBe(true);
  });
});

describe("a note goes only where its path keeps it (both modes)", () => {
  it("offers a note on the kinds whose answer path records one, and a reason on refusals that take one", () => {
    expect(["run_gate", "approval_request", "workload_budget_hold", "policy_change"].map((k) => carries(k as InboxItem["kind"]).note)).toEqual([true, true, true, true]);
    expect(["use_case", "tool_server", "peer", "workload", "attachment", "model_connection", "budget_hold"].map((k) => carries(k as InboxItem["kind"]).note)).toEqual([false, false, false, false, false, false, false]);
    expect(carries("policy_change").reason).toBe("required");
    expect(carries("model_connection").reason).toBe("optional");
  });

  it("a mixed batch through the service's inbox sends the note with the gate only, and a refusal's words as its reason", async () => {
    const sent = stub(() => json({ result: {} }));
    await answerBatch([svc("run_gate", "r1"), svc("use_case", "uc-1"), svc("tool_server", "t1", { credentials_waiting: true }), svc("model_connection", "mc-1")], "approve", { note: "Reviewed together" }, "service");
    expect(sent.map((s) => [s.url, s.body])).toEqual([
      ["/api/inbox/run_gate/r1/answer", { decision: "approve", note: "Reviewed together" }],
      ["/api/inbox/use_case/uc-1/answer", { decision: "approve" }],
      ["/api/inbox/tool_server/t1/answer", { decision: "approve" }],
      ["/api/inbox/model_connection/mc-1/answer", { decision: "approve" }],
    ]);
    sent.length = 0;
    await answerItem(svc("model_connection", "mc-2"), "reject", { reason: "wrong region", note: "wrong region" }, "service");
    expect(sent[0].body).toEqual({ decision: "reject", reason: "wrong region" });
  });
});

describe("decisions a service item does not list", () => {
  it("falls back to the kind's own decisions, and to approve only for a kind that cannot be refused", () => {
    const [uc, pc, wl] = serviceItems([{ kind: "use_case", id: "uc-1" }, { kind: "policy_change", id: "pc-1" }, { kind: "workload", id: "w1" }]);
    expect(uc.decisions).toEqual(["approve"]);
    expect(pc.decisions).toEqual(["approve", "reject"]);
    expect(wl.decisions).toEqual(["approve"]);
  });
});

describe("what an agent's approval shows", () => {
  it("carries the mode, the granted tools and each gate rule in a short line", () => {
    expect(gateRules([{ at_or_above: "risky", approvers: ["platform_admin"], timeout_s: 86400 }, { at_or_above: "destructive", approvers: ["soc_lead", "ciso"], when: "amount > 1000" }, { approvers: ["x"] }])).toEqual([
      "risky and above · platform_admin",
      "destructive and above · soc_lead or ciso · when amount > 1000",
    ]);
    const [a] = attachmentItems([{ id: "contract-reader", name: "Contract reader", mode: "observe", grants: ["lookup_ticket"], gates: [{ at_or_above: "risky", approvers: ["platform_admin"] }], approval: { state: "awaiting", digest: "sha256:c" }, attached_by: "Second Admin <second.admin@example.com>" }], SECOND, { secondPerson: true, mcpTwoPerson: true });
    expect(a.detail).toMatchObject({ mode: "observe", grants: ["lookup_ticket"], gates: ["risky and above · platform_admin"], digest: "sha256:c" });
  });

  it("speaks of an application, not an agent, to the person who registered it", () => {
    const [w] = workloadItems([{ id: "app-1", kind: "application", name: "Claims bot", state: "proposed", policy_digest: "sha256:abc", approval: { state: "awaiting", proposed_by: ["second.admin@example.com"] } }], SECOND, { secondPerson: true, mcpTwoPerson: true });
    expect(w.can_answer).toBe(false);
    expect(w.why_not).toBe("You registered this application or changed its policy, so a second person approves it.");
  });
});

describe("polling: what each read asks", () => {
  const SERVED = { items: [{ kind: "use_case", id: "uc-1", title: "Use case", decisions: ["approve", "request_changes"] }], kinds: ["use_case"] };
  const gets = (sent: Sent[]) => sent.filter((s) => s.method === "GET").map((s) => s.url);

  it("with the service's inbox, reads only the inbox within 30 s, the lists after, and every list after an answer", async () => {
    let body: unknown = SERVED;
    const sent = stub((m, url) => (url === "/api/inbox" ? json(body) : url.startsWith("/api/workloads/register") ? json({ error: "no such address" }, 404) : undefined));
    const first = await readInbox(SECOND, null, { now: 0 });
    expect(gets(sent)).toHaveLength(12);
    sent.length = 0;

    const second = await readInbox(SECOND, first, { now: 10_000 });
    expect(gets(sent)).toEqual(["/api/inbox"]);
    expect(second.items.map((i) => i.id)).toEqual(["uc-1"]);
    // Remembered, not dropped: the not-served list still shows as not available.
    expect(second.sources.find((x) => x.kinds.includes("workload"))?.state).toBe("not_served");
    sent.length = 0;

    const third = await readInbox(SECOND, second, { now: LIST_EVERY_MS });
    expect(gets(sent)).toHaveLength(11);
    expect(gets(sent)).not.toContain("/api/workloads/register?kind=application&state=proposed");
    sent.length = 0;

    await readInbox(SECOND, third, { now: LIST_EVERY_MS + 1_000, force: true });
    expect(gets(sent)).toHaveLength(11);
    sent.length = 0;

    // An item the last read did not hold: its list is read in the same cycle, so its dialog has the record.
    body = { ...SERVED, items: [...SERVED.items, { kind: "run_gate", id: "run-7", title: "Gate", decisions: ["approve", "reject"] }] };
    await readInbox(SECOND, third, { now: LIST_EVERY_MS + 2_000 });
    expect(gets(sent)).toHaveLength(11);
  });

  it("reads the lists again within 30 s when an item keeps its id but changes state (credentials cleared)", async () => {
    let body: unknown = { items: [{ kind: "tool_server", id: "desk", state: "credentials_waiting", title: "Tool server desk (credentials waiting)" }], kinds: ["tool_server"] };
    const sent = stub((m, url) => (url === "/api/inbox" ? json(body) : undefined));
    const first = await readInbox(SECOND, null, { now: 0 });
    sent.length = 0;
    body = { items: [{ kind: "tool_server", id: "desk", state: "pending", title: "Tool server desk (pending)" }], kinds: ["tool_server"] };
    await readInbox(SECOND, first, { now: 10_000 });
    expect(gets(sent)).toContain("/api/mcp");
  });

  it("without the service's inbox, reads the lists every time but never asks a not-served address again", async () => {
    const sent = stub((m, url) => (url === "/api/inbox" || url.startsWith("/api/workloads/register") ? json({ error: "no such address" }, 404) : undefined));
    const first = await readInbox(SECOND, null, { now: 0 });
    expect(first.servedBy).toBe("console");
    sent.length = 0;
    const second = await readInbox(SECOND, first, { now: 10_000 });
    expect(gets(sent)).toHaveLength(10);
    expect(gets(sent)).not.toContain("/api/inbox");
    expect(second.servedBy).toBe("console");
    expect(second.kinds).not.toContain("workload");
    expect(second.sources.find((x) => x.kinds.includes("workload"))?.message).toContain("answered 404");
  });

  it("takes a Retry-After only from addresses asked in this read", async () => {
    const sent = stub((m, url) => (url === "/api/mcp" ? json({ error: "slow down" }, 429, { "retry-after": "40" }) : url === "/api/inbox" ? json(SERVED) : undefined));
    const first = await readInbox(SECOND, null, { now: 0 });
    expect(first.retryAfterS).toBe(40);
    sent.length = 0;
    const second = await readInbox(SECOND, first, { now: 10_000 });
    expect(gets(sent)).toEqual(["/api/inbox"]);
    expect(second.retryAfterS).toBe(0);
  });
});
