import { afterEach, describe, expect, it, vi } from "vitest";
import { answerBatch, answerItem, ANSWERED_PATH, answeredReadOf, openItem, readGateReadings, readInbox, runPathPath, serviceBody } from "@/lib/api/approvals-ui";
import { keepsNote, nobodyReason, personOf, refusalReason, runPathOf, sameKind, serviceItems, toolPrefill, type InboxItem } from "@/components/inbox/model";
import { riskApprovalBody } from "@/lib/mcp-registry";
import { CREDENTIALS_WAITING, MCP_LIST, TOOL_SERVER, listing, keepsNoteOf, served } from "./approvals-ui/i2-inbox";

/* The inbox's data-access module against a stubbed service (fetch, under the shell's getJson / sendJson), fed items built
   as the I2 service serves them (tests/approvals-ui/i2-inbox.ts): which reads it makes, how it reads failures, and the
   exact body each answer sends. */

/** The service's own 404 sentence for an address it does not have (the shell reads it as "not served"). */
const NO_ADDRESS = { error: "this service has no address GET /api/x" };

interface Sent {
  method: string;
  url: string;
  body: unknown;
}

type Route = (method: string, url: string) => Response | undefined;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** Stub fetch: each call is recorded; `route` answers it, and anything it leaves gets `{}`. */
function stub(route: Route): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    sent.push({ method, url: input, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return route(method, input) ?? json({});
  });
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

/** An item as the service's inbox sends it, read by the console. */
function svc(kind: string, id: string, detail: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): InboxItem {
  return serviceItems([served(kind, id, { detail, ...extra })])[0];
}

const INBOX = (items: unknown[], extra: Record<string, unknown> = {}) => json(listing(items as Record<string, unknown>[], extra));
const gets = (sent: Sent[]) => sent.filter((s) => s.method === "GET").map((s) => s.url);

describe("readInbox: one read, the service's inbox (W3-approvals-ui-14)", () => {
  it("first load reads GET /api/inbox and nothing else; the facts are the items' served detail", async () => {
    const sent = stub((m, url) => (url === "/api/inbox" ? INBOX([TOOL_SERVER, served("use_case", "uc-1", { detail: { workload: "claims", accountable: { name: "Lead", email: "lead@example.com", team: "Claims" } } })]) : undefined));
    const r = await readInbox();
    expect(gets(sent)).toEqual(["/api/inbox"]);
    expect(r.failure).toBe("");
    expect(r.items.map((i) => i.id)).toEqual(["desk", "uc-1"]);
    expect(r.items[0].detail.pin_digest).toBe("sha256:new");
    expect(r.items[0].keeps_note).toEqual(["request_changes"]);
    expect(r.kinds).toContain("tool_server");
  });

  it("an inbox failure is one failure: no items", async () => {
    stub((m, url) => (url === "/api/inbox" ? json({ error: "the inbox store did not answer" }, 500) : undefined));
    const r = await readInbox();
    expect(r.failure).toBe("the inbox store did not answer");
    expect(r.items).toEqual([]);
    expect(r.kinds).toEqual([]);
    stub((m, url) => (url === "/api/inbox" ? json({ count: 0 }) : undefined));
    expect((await readInbox()).failure).toBe("GET /api/inbox answered without an items list.");
  });

  it.each([[501, { error: "not built: the inbox" }], [404, NO_ADDRESS]])("an inbox the service does not serve (%i) is a failure, never an assembled inbox", async (status, body) => {
    stub((m, url) => (url === "/api/inbox" ? json(body, status) : undefined));
    const r = await readInbox();
    expect(r.items).toEqual([]);
    expect(r.failure).toContain("Not available on this service yet");
  });

  it("carries the inbox's Retry-After so the next read waits", async () => {
    stub(() => json({ error: "slow down" }, 429, { "retry-after": "30" }));
    expect((await readInbox()).retryAfterS).toBe(30);
  });

  it("reads scoped and deadlines_paused as served (W3-approvals-ui-18)", async () => {
    stub((m, url) => (url === "/api/inbox" ? INBOX([], { scoped: true, deadlines_paused: true }) : undefined));
    const r = await readInbox();
    expect(r.scoped).toBe(true);
    expect(r.deadlinesPaused).toBe(true);
    stub((m, url) => (url === "/api/inbox" ? INBOX([]) : undefined));
    expect((await readInbox()).deadlinesPaused).toBe(false);
  });

  it("gives the gate dialog the service's reading of each run gate", async () => {
    const sent = stub((m, url) => (url === "/api/inbox?kind=run_gate" ? INBOX([served("run_gate", "r1", { can_answer: false, why_not: "You started this run.", nobody_can_answer: true, nobody_why: "nobody can answer this item: all barred" })]) : undefined));
    expect(await readGateReadings()).toEqual({ r1: { can_answer: false, why_not: "You started this run.", nobody_can_answer: true, nobody_why: "nobody can answer this item: all barred" } });
    expect(sent.map((s) => s.url)).toEqual(["/api/inbox?kind=run_gate"]);
    stub(() => json({ error: "the inbox store did not answer" }, 500));
    await expect(readGateReadings()).rejects.toThrow("the inbox store did not answer");
  });
});

describe("openItem: the record a dialog answers on is read when its row opens (W3-approvals-ui-14)", () => {
  it("a tool server reads GET /api/mcp for its registration digest; other kinds read nothing", async () => {
    let sent = stub((m, url) => (url === "/api/mcp" ? json(MCP_LIST) : undefined));
    const o = await openItem(svc("tool_server", "desk", TOOL_SERVER.detail as Record<string, unknown>, { state: "changed" }));
    expect(gets(sent)).toEqual(["/api/mcp"]);
    expect(o.item.detail.registration_digest).toBe("sha256:reg");
    sent = stub(() => undefined);
    await openItem(svc("use_case", "uc-1"));
    await openItem(svc("peer", "p1"));
    expect(sent).toEqual([]);
  });

  it("a tool server list that cannot be read leaves the digest unread, with the reason", async () => {
    stub(() => json({ error: "the registry did not answer" }, 500));
    const o = await openItem(svc("tool_server", "desk", TOOL_SERVER.detail as Record<string, unknown>, { state: "changed" }));
    expect(o.item.detail.registration_digest).toBeUndefined();
    expect(o.item.detail.registration_unread).toBe("the registry did not answer");
  });

  it("a run gate reads its record from GET /api/approvals, or says why it is not there", async () => {
    stub((m, url) => (url === "/api/approvals" ? json({ pending: [{ run: "r1", agent: "ticket-router", node: "close", asks: "Close it?", shape: "decision" }], closed: [] }) : undefined));
    expect((await openItem(svc("run_gate", "r1"))).gate?.asks).toBe("Close it?");
    expect((await openItem(svc("run_gate", "r9"))).missing).toContain("did not include this run");
    stub(() => json({ error: "the run store did not answer" }, 500));
    expect((await openItem(svc("run_gate", "r1"))).missing).toBe("the run store did not answer");
  });

  it("a budget hold reads its record; a policy change reads its difference from its own address", async () => {
    const sent = stub((m, url) =>
      url === "/api/budget/holds"
        ? json({ holds: [{ id: "h1", run: "run-1", limit: 1, used: 1.2 }] })
        : url === "/api/policy/changes/pc-1"
          ? json({ id: "pc-1", target: { kind: "attached_policy", id: "ticket-router" }, diff: { summary: ["mode: observe -> enforce"] }, effective_at: "2026-12-12T00:00:00Z" })
          : undefined,
    );
    expect((await openItem(svc("budget_hold", "h1"))).hold).toMatchObject({ id: "h1", used: 1.2 });
    const pc = await openItem(svc("policy_change", "pc-1", { reason: "go live" }, { source_path: "/api/policy/changes/pc-1" }));
    expect(pc.item.detail).toMatchObject({ reason: "go live", target_kind: "attached_policy", target_id: "ticket-router", summary: ["mode: observe -> enforce"] });
    expect(gets(sent)).toEqual(["/api/budget/holds", "/api/policy/changes/pc-1"]);
  });
});

describe("the answered listing and a run's path come from the service (W3-approvals-ui-19)", () => {
  it("reads GET /api/inbox?state=answered as served", () => {
    expect(ANSWERED_PATH).toBe("/api/inbox?state=answered&limit=200");
    const r = answeredReadOf({
      state: "answered",
      count: 2,
      scoped: true,
      items: [
        { kind: "run_gate", id: "run-1:7", title: "Close it? (node close)", workload: "claims", answered_by: { name: "Second Admin", email: "second.admin@example.com" }, answered_at: "2026-12-10T05:46:00Z", approved: true, digest: "sha256:run", answered_as: null, source_path: "/api/runs/run-1", run: "run-1", node: "close", note: "ok" },
        { kind: "gate", id: "ar-1", title: "Pay the claim", workload: "claims", answered_by: { name: "Platform Admin" }, answered_at: "2026-12-10T05:40:00Z", approved: false, digest: "sha256:req", answered_as: "platform_admin_override", source_path: "/api/approvals/requests/ar-1", state: "answered" },
      ],
    });
    expect(r.count).toBe(2);
    expect(r.scoped).toBe(true);
    expect(r.items[0]).toMatchObject({ kind: "run_gate", by: "Second Admin", outcome: "Approved", digest: "sha256:run", run: "run-1", override: false, note: "ok" });
    expect(r.items[1]).toMatchObject({ kind: "gate", outcome: "Refused", tone: "err", override: true, run: "" });
  });

  it("reads a run's path in journal order, a waiting gate with no answer", () => {
    expect(runPathPath("run 1")).toBe("/api/inbox?run=run%201");
    const p = runPathOf({
      run: "run-1",
      workload: "claims",
      digest: "sha256:run",
      state: "suspended",
      gates: [
        { node: "triage", opened_at: "2026-12-10T05:00:00Z", asks: "Triage?", seq: 3, answer: { kind: "run_gate", id: "run-1:4", answered_by: { name: "Lead" }, answered_at: "2026-12-10T05:01:00Z", approved: true, digest: "sha256:run" } },
        { node: "close", opened_at: "2026-12-10T05:10:00Z", asks: "Close?", seq: 9, answer: null },
      ],
    });
    expect(p.gates.map((g) => [g.node, g.answer?.outcome ?? "waiting"])).toEqual([["triage", "Approved"], ["close", "waiting"]]);
  });
});

describe("answerItem: the body each address gets", () => {
  it("sends a pinned tool list's risks, outbound marks and data class, bound to both digests (W3-approvals-ui-04)", async () => {
    stub((m, url) => (url === "/api/mcp" ? json(MCP_LIST) : undefined));
    const { item } = await openItem(svc("tool_server", "desk", TOOL_SERVER.detail as Record<string, unknown>, { state: "changed" }));
    const decided = toolPrefill(item);
    expect(decided).toEqual({ risks: { close_ticket: "", lookup_ticket: "" }, outbound: { close_ticket: false, lookup_ticket: true }, max_data_class: "confidential" });
    const tool = riskApprovalBody({ ...decided, risks: { close_ticket: "destructive", lookup_ticket: "read" } });
    expect(tool).toEqual({ risks: { close_ticket: "destructive", lookup_ticket: "read" }, max_data_class: "confidential", outbound: ["lookup_ticket"] });
    const sent = stub(() => json({ result: {} }));
    await answerItem(item, "approve", { note: "ok", tool });
    // No note: the tool server's approve keeps none (keeps_note is ["request_changes"]).
    expect(sent[0]).toEqual({ method: "POST", url: "/api/inbox/tool_server/desk/answer", body: { decision: "approve", ...tool, registration_digest: "sha256:reg", digest: "sha256:new" } });
  });

  it("refuses to send a pinned list's approval without its risks, and binds only the registration while credentials wait (W3-approvals-ui-36)", async () => {
    stub((m, url) => (url === "/api/mcp" ? json(MCP_LIST) : undefined));
    const { item } = await openItem(serviceItems([TOOL_SERVER])[0]);
    let sent = stub(() => json({}));
    expect((await answerItem(item, "approve", { note: "" })).ok).toBe(false);
    expect(sent).toHaveLength(0);
    stub((m, url) => (url === "/api/mcp" ? json(MCP_LIST) : undefined));
    const waiting = (await openItem(serviceItems([CREDENTIALS_WAITING])[0])).item;
    expect(waiting.detail.pin_digest).toBe("sha256:approved-before");
    sent = stub(() => json({ result: { server: { status: "pending" } } }));
    await answerItem(waiting, "approve", { note: "" });
    expect(sent).toEqual([{ method: "POST", url: "/api/inbox/tool_server/desk/answer", body: { decision: "approve", registration_digest: "sha256:reg" } }]);
  });

  it("binds nothing and sends nothing when the registration digest was not read (W-approvals-ui-C-01)", async () => {
    const unread = serviceItems([TOOL_SERVER])[0];
    const sent = stub(() => json({}));
    const tool = { risks: { close_ticket: "destructive", lookup_ticket: "read" }, max_data_class: "confidential" };
    expect(await answerItem(unread, "approve", { note: "", tool })).toMatchObject({ ok: false, status: 0 });
    expect(sent).toHaveLength(0);
    // A change request binds nothing: it approves nothing.
    expect(serviceBody({ ...unread, detail: { ...unread.detail, registration_digest: "sha256:reg" } }, "request_changes", { note: "why" })).not.toHaveProperty("registration_digest");
  });

  it("a tool gateway is approved with the digest it was reviewed at, and never without one (W3-approvals-ui-A-01)", async () => {
    const gw = svc("tool_gateway", "gw-1", { digest: "sha256:gw", base_url: "https://gateway.example.test" });
    expect(gw.permission).toBe("configure");
    let sent = stub(() => json({ result: {} }));
    await answerItem(gw, "approve", { note: "" });
    expect(sent).toEqual([{ method: "POST", url: "/api/inbox/tool_gateway/gw-1/answer", body: { decision: "approve", digest: "sha256:gw" } }]);
    sent = stub(() => json({}));
    expect(await answerItem(svc("tool_gateway", "gw-2", {}), "approve", { note: "" })).toMatchObject({ ok: false, status: 0 });
    expect(sent).toHaveLength(0);
  });

  it("approves a workload at its digest through the inbox", async () => {
    const w = svc("workload", "app-1", { digest: "sha256:abc", workload_kind: "application" });
    let sent = stub(() => json({ result: {} }));
    await answerItem(w, "approve", { note: "", mode: "monitor" });
    expect(sent).toEqual([{ method: "POST", url: "/api/inbox/workload/app-1/answer", body: { decision: "approve", digest: "sha256:abc", screening_mode: "monitor" } }]);
    sent = stub(() => json({ result: {} }));
    await answerItem(svc("workload", "ticket-router", { digest: "sha256:def" }), "approve", { note: "seen", mode: "enforce" });
    expect(sent[0].body).toEqual({ decision: "approve", digest: "sha256:def", screening_mode: "enforce" });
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

describe("kinds", () => {
  it("treats attachment and workload as one kind in the filter", () => {
    expect(sameKind("attachment", "workload")).toBe(true);
    expect(sameKind("workload", "attachment")).toBe(true);
    expect(sameKind("peer", "workload")).toBe(false);
    expect(sameKind("peer", "")).toBe(true);
  });
});

describe("a note goes only where the service's keeps_note says (W3-approvals-ui-17)", () => {
  it("reads keeps_note per item, budget hold continue and stop and model connection reject included", () => {
    expect(keepsNote(svc("budget_hold", "h1"), "continue")).toBe(true);
    expect(keepsNote(svc("budget_hold", "h1"), "stop")).toBe(true);
    expect(keepsNote(svc("model_connection", "mc-1"), "reject")).toBe(true);
    expect(keepsNote(svc("model_connection", "mc-1"), "approve")).toBe(false);
    expect(keepsNote(svc("tool_server", "t1"), "approve")).toBe(false);
    expect(keepsNote(svc("dataset", "d@1"), "approve")).toBe(true);
    // Not served: no note anywhere, never a guess.
    expect(keepsNote(svc("run_gate", "r1", {}, { keeps_note: undefined }), "approve")).toBe(false);
    expect(refusalReason("policy_change")).toBe("required");
    expect(refusalReason("model_connection")).toBe("optional");
  });

  it("no answer body carries a note for a decision outside the item's list", async () => {
    const sent = stub(() => json({ result: {} }));
    for (const kind of ["use_case", "tool_server", "peer", "workload", "model_connection", "run_gate", "budget_hold", "policy_change"]) {
      const i = svc(kind, `${kind}-1`, kind === "workload" ? { digest: "sha256:w" } : {});
      for (const d of i.decisions.filter((x) => x !== "answer")) await answerItem(i, d, { note: "said", reason: "said" });
    }
    for (const s of sent) {
      const [, , kind, , ] = s.url.split("/").slice(1);
      const decision = (s.body as { decision: string }).decision;
      expect("note" in (s.body as object), `${kind} ${decision}`).toBe(keepsNoteOf(kind).includes(decision));
    }
    expect(sent.length).toBeGreaterThan(10);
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
    expect(sent[0].body).toEqual({ decision: "reject", reason: "wrong region", note: "wrong region" });
  });
});

describe("decisions a service item does not list", () => {
  it("falls back to the kind's own decisions; a dataset version is approve only (W3-approvals-ui-28)", () => {
    const [uc, pc, wl, wh, ds] = serviceItems([{ kind: "use_case", id: "uc-1" }, { kind: "policy_change", id: "pc-1" }, { kind: "workload", id: "w1" }, { kind: "workload_budget_hold", id: "ar-1" }, { kind: "dataset", id: "d@1" }]);
    expect(uc.decisions).toEqual(["approve"]);
    expect(pc.decisions).toEqual(["approve", "reject"]);
    expect(wl.decisions).toEqual(["approve"]);
    expect(wh.decisions).toEqual(["raise", "keep", "stop"]);
    expect(ds.decisions).toEqual(["approve"]);
  });
});
