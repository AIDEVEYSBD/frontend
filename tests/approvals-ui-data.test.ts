import { afterEach, describe, expect, it, vi } from "vitest";
import { answerBatch, answerItem, LIST_EVERY_MS, readGateReadings, readInbox, serviceBody } from "@/lib/api/approvals-ui";
import { answeredItems, attachmentFacts, carries, gateRules, nobodyReason, personOf, sameKind, serviceItems, toolApprovalBody, toolPrefill, toolServerFacts, withFacts, workloadFacts, type InboxItem, type ListedFacts } from "@/components/inbox/model";

/* The inbox's data-access module against a stubbed service (fetch, under the shell's getJson / sendJson): which reads
   it makes, how it reads failures and addresses not served, and the exact body each answer sends. */

/** The service's own 404 sentence for an address it does not have (the shell reads it as "not served"). */
const NO_ADDRESS = { error: "this service has no address GET /api/x" };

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
    why_not: null,
    nobody_can_answer: false,
    nobody_why: null,
    permission: "approve",
    decisions: ["approve", "reject"],
    answer_path: `/api/inbox/${kind}/${id}/answer`,
    source_path: "",
    changes_requested: [],
    answered_as: null,
    answers_as: null,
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
  registration_digest: "sha256:reg",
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

/** Facts laid under a service item, as the inbox page does. */
const withList = (i: InboxItem, facts: ListedFacts[]): InboxItem => withFacts([i], facts)[0];

const INBOX = (items: unknown[], extra: Record<string, unknown> = {}) => json({ items, kinds: [...new Set(items.map((i) => (i as { kind: string }).kind))], ...extra });

describe("readInbox: the service's inbox, and the facts lists under it", () => {
  it("uses the service's inbox, with the lists' facts underneath", async () => {
    stub((m, url) =>
      url === "/api/inbox"
        ? json({ items: [{ kind: "tool_server", id: "desk", title: "Tool server desk (changed)", can_answer: true, decisions: ["approve", "request_changes"], answer_path: "/api/inbox/tool_server/desk/answer", detail: { url_host: "tools.example.test:8621" } }], kinds: ["tool_server", "workload"] })
        : url === "/api/mcp"
          ? json({ servers: [CHANGED_SERVER], two_person: true })
          : undefined,
    );
    const r = await readInbox();
    expect(r.failure).toBe("");
    expect(r.items).toHaveLength(1);
    expect(r.items[0].can_answer).toBe(true);
    expect(r.items[0].detail.tools).toHaveLength(2);
    expect(r.items[0].detail.max_data_class).toBe("confidential");
    expect(r.kinds).toEqual(["tool_server", "workload"]);
  });

  it("an inbox failure is one failure: no items, no reading assembled from the lists", async () => {
    stub((m, url) =>
      url === "/api/inbox" ? json({ error: "the inbox store did not answer" }, 500) : url === "/api/peers" ? json({ peers: [{ id: "p1", label: "Partner", status: "pending", card: {}, signed_by: "x", added_by: "Admin <admin@example.com>" }] }) : undefined,
    );
    const r = await readInbox();
    expect(r.failure).toBe("the inbox store did not answer");
    expect(r.items).toEqual([]);
    expect(r.kinds).toEqual([]);
    stub((m, url) => (url === "/api/inbox" ? json({ count: 0 }) : undefined));
    expect((await readInbox()).failure).toBe("GET /api/inbox answered without an items list.");
  });

  it.each([[501, { error: "not built: the inbox" }], [404, NO_ADDRESS]])("an inbox the service does not serve (%i) is a failure too, never an assembled inbox", async (status, body) => {
    stub((m, url) => (url === "/api/inbox" ? json(body, status) : undefined));
    const r = await readInbox();
    expect(r.items).toEqual([]);
    expect(r.failure).toContain("Not available on this service yet");
  });

  it("shows a failed facts list as failed and a list not served as not served, and keeps the items", async () => {
    stub((m, url) => {
      if (url === "/api/inbox") return INBOX([{ kind: "peer", id: "p1", can_answer: true }]);
      if (url === "/api/approvals") return json({ error: "the run store did not answer" }, 500);
      if (url === "/api/approvals/requests") return json({ error: "not built: run-less requests" }, 501);
      return undefined;
    });
    const r = await readInbox();
    expect(r.sources.find((s) => s.path === "/api/approvals")).toMatchObject({ state: "failed", message: "the run store did not answer" });
    expect(r.sources.find((s) => s.path === "/api/approvals/requests")?.state).toBe("not_served");
    expect(r.items.map((i) => i.id)).toEqual(["p1"]);
  });

  it("carries the longest Retry-After of a 429 or 503 so the next read waits", async () => {
    stub((m, url) => (url === "/api/inbox" ? INBOX([]) : url === "/api/mcp" ? json({ error: "slow down" }, 429, { "retry-after": "30" }) : url === "/api/peers" ? json({ error: "busy" }, 503, { "retry-after": "12" }) : undefined));
    expect((await readInbox()).retryAfterS).toBe(30);
  });

  it("reads whether the service scoped the inbox to the person", async () => {
    stub((m, url) => (url === "/api/inbox" ? INBOX([], { scoped: true }) : undefined));
    expect((await readInbox()).scoped).toBe(true);
    stub((m, url) => (url === "/api/inbox" ? INBOX([]) : undefined));
    expect((await readInbox()).scoped).toBeNull();
  });

  it("gives the gate dialog the service's reading of each run gate", async () => {
    const sent = stub((m, url) => (url === "/api/inbox?kind=run_gate" ? INBOX([{ kind: "run_gate", id: "r1", can_answer: false, why_not: "You started this run.", nobody_can_answer: true, nobody_why: "nobody can answer this item: all barred" }]) : undefined));
    expect(await readGateReadings()).toEqual({ r1: { can_answer: false, why_not: "You started this run.", nobody_can_answer: true, nobody_why: "nobody can answer this item: all barred" } });
    expect(sent.map((s) => s.url)).toEqual(["/api/inbox?kind=run_gate"]);
    stub(() => json({ error: "the inbox store did not answer" }, 500));
    await expect(readGateReadings()).rejects.toThrow("the inbox store did not answer");
  });
});

describe("answerItem: the body each address gets", () => {
  it("sends a pinned tool list's risks, outbound marks and data class through the inbox", async () => {
    const item = withList(svc("tool_server", "desk"), toolServerFacts([CHANGED_SERVER]));
    const decided = toolPrefill(item);
    expect(decided).toEqual({ risks: { close_ticket: "", lookup_ticket: "" }, outbound: { close_ticket: false, lookup_ticket: true }, max_data_class: "confidential" });
    const tool = toolApprovalBody({ ...decided, risks: { close_ticket: "destructive", lookup_ticket: "read" } });
    expect(tool).toEqual({ risks: { close_ticket: "destructive", lookup_ticket: "read" }, max_data_class: "confidential", outbound: ["lookup_ticket"] });
    const sent = stub(() => json({ result: {} }));
    await answerItem(item, "approve", { note: "ok", tool });
    expect(sent[0]).toEqual({ method: "POST", url: "/api/inbox/tool_server/desk/answer", body: { decision: "approve", ...tool, registration_digest: "sha256:reg", digest: "sha256:new" } });
  });

  it("refuses to send a pinned list's approval without its risks, and sends none for credentials", async () => {
    const item = withList(svc("tool_server", "desk"), toolServerFacts([CHANGED_SERVER]));
    let sent = stub(() => json({}));
    const o = await answerItem(item, "approve", { note: "" });
    expect(o.ok).toBe(false);
    expect(sent).toHaveLength(0);
    const waiting = withList(svc("tool_server", "desk"), toolServerFacts([{ ...CHANGED_SERVER, status: "pending", credentials_waiting: true, pin: null }]));
    sent = stub(() => json({ result: { server: { status: "pending" } } }));
    await answerItem(waiting, "approve", { note: "" });
    expect(sent).toEqual([{ method: "POST", url: "/api/inbox/tool_server/desk/answer", body: { decision: "approve", registration_digest: "sha256:reg" } }]);
  });

  it("binds a tool server's approval to the registration and pin digests shown, and sends nothing when they were not read (W-approvals-ui-C-01)", async () => {
    const unread = withList(svc("tool_server", "desk"), toolServerFacts([{ ...CHANGED_SERVER, registration_digest: undefined }]));
    const sent = stub(() => json({}));
    const tool = { risks: { close_ticket: "destructive", lookup_ticket: "read" }, max_data_class: "confidential" };
    const o = await answerItem(unread, "approve", { note: "", tool });
    expect(o).toMatchObject({ ok: false, status: 0 });
    expect(sent).toHaveLength(0);
    expect(await answerItem(svc("tool_server", "desk"), "approve", { note: "", tool })).toMatchObject({ ok: false, status: 0 });
    expect(sent).toHaveLength(0);
    // A change request binds nothing: it approves nothing.
    expect(serviceBody(withList(svc("tool_server", "desk"), toolServerFacts([CHANGED_SERVER])), "request_changes", { note: "why" })).not.toHaveProperty("registration_digest");
  });


  it("a risk left unset is not sent, and an outbound mark on a tool that is not read is not sent", () => {
    expect(toolApprovalBody({ risks: { a: "", b: "write" }, outbound: { a: true, b: true }, max_data_class: "internal" })).toEqual({ risks: { b: "write" }, max_data_class: "internal" });
  });

  it("approves a workload at its digest through the inbox", async () => {
    const w = withList(svc("workload", "app-1"), workloadFacts([{ id: "app-1", kind: "application", name: "Claims bot", state: "proposed", policy_digest: "sha256:abc", approval: { state: "awaiting", proposed_by: ["lead@example.com"] } }]));
    let sent = stub(() => json({ result: {} }));
    await answerItem(w, "approve", { note: "" });
    expect(sent).toEqual([{ method: "POST", url: "/api/inbox/workload/app-1/answer", body: { decision: "approve", digest: "sha256:abc" } }]);
    sent = stub(() => json({ result: {} }));
    await answerItem(svc("workload", "ticket-router", { digest: "sha256:def" }), "approve", { note: "seen" });
    expect(sent[0].body).toEqual({ decision: "approve", digest: "sha256:def" });
  });

  it("never posts an approval of an agent or workload without its digest", async () => {
    const sent = stub(() => json({}));
    const o = await answerItem(svc("workload", "x", {}), "approve", { note: "" });
    expect(o).toMatchObject({ ok: false, status: 0 });
    expect(sent).toHaveLength(0);
  });

  it("sends each kind's extras through its inbox answer path", async () => {
    const sent = stub(() => json({ result: {} }));
    await answerItem(svc("run_gate", "r1"), "reject", { note: "no" });
    await answerItem(svc("budget_hold", "h1"), "continue", { raise_to: 9, reason: "quarter end" });
    await answerItem(svc("policy_change", "pc-1"), "reject", { reason: "too high" });
    await answerItem(svc("workload_budget_hold", "ar-3"), "raise", { raise_to: 8, for_hours: 12, note: "surge" });
    await answerItem(svc("workload_budget_hold", "ar-4"), "stop", { note: "enough" });
    expect(sent.map((s) => [s.url, s.body])).toEqual([
      ["/api/inbox/run_gate/r1/answer", { decision: "reject", note: "no" }],
      ["/api/inbox/budget_hold/h1/answer", { decision: "continue", raise_to: 9, reason: "quarter end" }],
      ["/api/inbox/policy_change/pc-1/answer", { decision: "reject", reason: "too high" }],
      ["/api/inbox/workload_budget_hold/ar-3/answer", { decision: "raise", raise_to: 8, for_hours: 12, note: "surge" }],
      ["/api/inbox/workload_budget_hold/ar-4/answer", { decision: "stop", note: "enough" }],
    ]);
  });

  it("hands back the service's refusal unchanged, reads 501 as not served and 409 as moved on", async () => {
    stub((m, url) =>
      url.includes("pc-1")
        ? json({ error: "you proposed policy change pc-1, so someone other than you approves it" }, 403)
        : url.includes("uc-1")
          ? json({ error: "not built: reject of a use case; use request_changes" }, 501)
          : json({ error: "policy change pc-2 is not pending: approved" }, 409),
    );
    expect(await answerItem(svc("policy_change", "pc-1"), "approve", { note: "" })).toEqual({ ok: false, status: 403, message: "you proposed policy change pc-1, so someone other than you approves it", notServed: false, conflict: false });
    expect(await answerItem(svc("use_case", "uc-1"), "reject", { note: "" })).toMatchObject({ ok: false, status: 501, notServed: true });
    expect(await answerItem(svc("policy_change", "pc-2"), "approve", { note: "" })).toMatchObject({ ok: false, status: 409, conflict: true, message: "policy change pc-2 is not pending: approved" });
  });

  it("sends a gate's shaped answer through the service's inbox as decision answer", async () => {
    const sent = stub(() => json({ result: {} }));
    await answerItem(svc("approval_request", "ar-9", {}, { decisions: ["answer"] }), "answer", { answer: { amount_eur: 14200, channel: "bank" }, note: "agreed" });
    expect(sent[0]).toEqual({ method: "POST", url: "/api/inbox/approval_request/ar-9/answer", body: { decision: "answer", answer: { amount_eur: 14200, channel: "bank" }, note: "agreed" } });
  });

  it("refusing an application gate of a form shape sends an abort with its reason", async () => {
    const sent = stub(() => json({ result: {} }));
    await answerItem(svc("approval_request", "ar-2", { shape: "form" }, { decisions: ["answer"] }), "answer", { answer: { aborted: true, reason: "duplicate claim" }, note: "duplicate claim" });
    expect(sent[0].body).toEqual({ decision: "answer", answer: { aborted: true, reason: "duplicate claim" }, note: "duplicate claim" });
  });
});

describe("one place answers run gates in batches", () => {
  it("the data module never posts POST /api/approvals {runs}: a batch goes through answer-many", async () => {
    const sent = stub(() => json({ results: [{ id: "r1", ok: true }, { id: "r2", ok: true }] }));
    await answerBatch([svc("run_gate", "r1", { shape: "decision" }), svc("run_gate", "r2", { shape: "decision" })], "approve", "ok");
    expect(sent.map((s) => s.url)).toEqual(["/api/inbox/answer-many"]);
    expect(sent.some((s) => s.url === "/api/approvals")).toBe(false);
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

describe("a note goes only where its path keeps it", () => {
  it("offers a note on the kinds whose answer path records one, and a reason on refusals that take one", () => {
    expect(["run_gate", "approval_request", "workload_budget_hold", "policy_change", "grant", "routing"].map((k) => carries(k as InboxItem["kind"]).note)).toEqual([true, true, true, true, true, true]);
    expect(["use_case", "tool_server", "peer", "workload", "attachment", "model_connection", "budget_hold", "dataset"].map((k) => carries(k as InboxItem["kind"]).note)).toEqual([false, false, false, false, false, false, false, false]);
    expect(carries("policy_change").reason).toBe("required");
    expect(carries("model_connection").reason).toBe("optional");
  });

  it("a mixed batch sends the note with the gate only, and a refusal's words as its reason", async () => {
    const sent = stub(() => json({ results: [] }));
    await answerBatch([svc("run_gate", "r1", { shape: "decision" }), svc("use_case", "uc-1"), svc("model_connection", "mc-1")], "approve", "Reviewed together");
    expect(sent.map((s) => s.body)).toEqual([
      { kind: "run_gate", ids: ["r1"], decision: "approve", note: "Reviewed together" },
      { kind: "use_case", ids: ["uc-1"], decision: "approve", note: "" },
      { kind: "model_connection", ids: ["mc-1"], decision: "approve", note: "" },
    ]);
    sent.length = 0;
    await answerItem(svc("model_connection", "mc-2"), "reject", { reason: "wrong region", note: "wrong region" });
    expect(sent[0].body).toEqual({ decision: "reject", reason: "wrong region" });
  });
});

describe("decisions a service item does not list", () => {
  it("falls back to the kind's own decisions, and to approve only for a kind that cannot be refused", () => {
    const [uc, pc, wl, wh] = serviceItems([{ kind: "use_case", id: "uc-1" }, { kind: "policy_change", id: "pc-1" }, { kind: "workload", id: "w1" }, { kind: "workload_budget_hold", id: "ar-1" }]);
    expect(uc.decisions).toEqual(["approve"]);
    expect(pc.decisions).toEqual(["approve", "reject"]);
    expect(wl.decisions).toEqual(["approve"]);
    expect(wh.decisions).toEqual(["raise", "keep", "stop"]);
  });
});

describe("what an agent's approval shows", () => {
  it("carries the mode, the granted tools and each gate rule in a short line", () => {
    expect(gateRules([{ at_or_above: "risky", approvers: ["platform_admin"], timeout_s: 86400 }, { at_or_above: "destructive", approvers: ["soc_lead", "ciso"], when: "amount > 1000" }, { approvers: ["x"] }])).toEqual([
      "risky and above · platform_admin",
      "destructive and above · soc_lead or ciso · when amount > 1000",
    ]);
    const [a] = attachmentFacts([{ id: "contract-reader", name: "Contract reader", mode: "observe", grants: ["lookup_ticket"], gates: [{ at_or_above: "risky", approvers: ["platform_admin"] }], approval: { state: "awaiting", digest: "sha256:c" }, attached_by: "Second Admin <second.admin@example.com>" }]);
    expect(a.detail).toMatchObject({ mode: "observe", grants: ["lookup_ticket"], gates: ["risky and above · platform_admin"], digest: "sha256:c" });
  });

  it("an application's proposer reads the service's own wording, never the console's", () => {
    const [w] = serviceItems([{ kind: "workload", id: "app-1", can_answer: false, why_not: "you registered application app-1, so someone other than you approves it", detail: { workload_kind: "application" } }]);
    const shown = withList(w, workloadFacts([{ id: "app-1", kind: "application", name: "Claims bot", state: "proposed", policy_digest: "sha256:abc", approval: { state: "awaiting", proposed_by: ["second.admin@example.com"] } }]));
    expect(shown.can_answer).toBe(false);
    expect(shown.why_not).toBe("you registered application app-1, so someone other than you approves it");
    expect(shown.detail.digest).toBe("sha256:abc");
  });
});

describe("polling: what each read asks", () => {
  const SERVED = { items: [{ kind: "use_case", id: "uc-1", title: "Use case", decisions: ["approve", "request_changes"] }], kinds: ["use_case"] };
  const gets = (sent: Sent[]) => sent.filter((s) => s.method === "GET").map((s) => s.url);

  it("with the service's inbox, reads only the inbox within 30 s, the lists after, and every list after an answer", async () => {
    let body: unknown = SERVED;
    const sent = stub((m, url) => (url === "/api/inbox" ? json(body) : url.startsWith("/api/workloads/register") ? json({ error: "not built: the register" }, 501) : undefined));
    const first = await readInbox(null, { now: 0 });
    expect(gets(sent)).toHaveLength(11);
    sent.length = 0;

    const second = await readInbox(first, { now: 10_000 });
    expect(gets(sent)).toEqual(["/api/inbox"]);
    expect(second.items.map((i) => i.id)).toEqual(["uc-1"]);
    // Remembered, not dropped: the not-served list still shows as not available.
    expect(second.sources.find((x) => x.kinds.includes("workload"))?.state).toBe("not_served");
    sent.length = 0;

    const third = await readInbox(second, { now: LIST_EVERY_MS });
    expect(gets(sent)).toHaveLength(10);
    expect(gets(sent)).not.toContain("/api/workloads/register?kind=application&state=proposed");
    sent.length = 0;

    await readInbox(third, { now: LIST_EVERY_MS + 1_000, force: true });
    expect(gets(sent)).toHaveLength(10);
    sent.length = 0;

    // An item the last read did not hold: its list is read in the same cycle, so its dialog has the record.
    body = { ...SERVED, items: [...SERVED.items, { kind: "run_gate", id: "run-7", title: "Gate", decisions: ["approve", "reject"] }] };
    await readInbox(third, { now: LIST_EVERY_MS + 2_000 });
    expect(gets(sent)).toHaveLength(10);
  });

  it("reads the lists again within 30 s when an item keeps its id but changes state (credentials cleared)", async () => {
    let body: unknown = { items: [{ kind: "tool_server", id: "desk", state: "credentials_waiting", title: "Tool server desk (credentials waiting)" }], kinds: ["tool_server"] };
    const sent = stub((m, url) => (url === "/api/inbox" ? json(body) : undefined));
    const first = await readInbox(null, { now: 0 });
    sent.length = 0;
    body = { items: [{ kind: "tool_server", id: "desk", state: "pending", title: "Tool server desk (pending)" }], kinds: ["tool_server"] };
    await readInbox(first, { now: 10_000 });
    expect(gets(sent)).toContain("/api/mcp");
  });

  it("takes a Retry-After only from addresses asked in this read", async () => {
    const sent = stub((m, url) => (url === "/api/mcp" ? json({ error: "slow down" }, 429, { "retry-after": "40" }) : url === "/api/inbox" ? json(SERVED) : undefined));
    const first = await readInbox(null, { now: 0 });
    expect(first.retryAfterS).toBe(40);
    sent.length = 0;
    const second = await readInbox(first, { now: 10_000 });
    expect(gets(sent)).toEqual(["/api/inbox"]);
    expect(second.retryAfterS).toBe(0);
  });
});
