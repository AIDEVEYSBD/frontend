import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Wave 3, the shell's data layer and the readers it owns (worklist W3-shell-10 to 23). Each case names its item. The
 * withheld marker is the service's (contracts/16 §8): a reader without `replay.read` gets `{"withheld": "needs
 * replay.read"}` in place of a content field, which a decoder must never turn into the text "[object Object]".
 */

const offers = vi.hoisted(() => ({ data: undefined as { id: string; name: string }[] | undefined }));
vi.mock("@/lib/workloads", async (actual) => ({ ...(await actual<typeof import("@/lib/workloads")>()), useWorkloadOffers: () => ({ data: offers.data, status: offers.data ? "ready" : "loading" }) }));
// finding-marks reads the register through the shell's useResource since I3 (useOffers), so the offers path answers there too.
vi.mock("@/components/shell/resource", async (actual) => {
  const real = await actual<typeof import("@/components/shell/resource")>();
  return {
    ...real,
    useResource: (path: string | null, read?: (b: unknown) => unknown) =>
      path === "/api/workloads/offers"
        ? { status: offers.data ? "ready" : "loading", data: offers.data, error: null, refreshing: false, scoped: null, retryAt: null, reload: () => {} }
        : real.useResource(path as string, read as never),
  };
});
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboards",
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ prefetch: () => {}, push: () => {}, replace: () => {} }),
}));

/** The generated client's GET, answered per path (openapi-fetch builds a relative Request, which Node cannot send). */
const reads = vi.hoisted(() => ({ byPath: {} as Record<string, unknown> }));
vi.mock("@/lib/api/client", async (actual) => {
  const real = await actual<typeof import("@/lib/api/client")>();
  return { ...real, api: { ...real.api, GET: async (path: string) => ({ data: reads.byPath[path], error: undefined, response: new Response(null, { status: 200 }) }) } };
});

const WITHHELD = { withheld: "needs replay.read" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-request-id": "rq" } });
afterEach(() => vi.unstubAllGlobals());

describe("W3-shell-10: gateOf reads a withheld asks as withheld", () => {
  it("the marker gives asks \"\" and the note in `withheld`, never \"[object Object]\"; a string passes unchanged", async () => {
    const { gateOf } = await import("@/lib/api/l5");
    const hidden = gateOf({ run: "r1", agent: "a", node: "review", asks: WITHHELD, items: WITHHELD });
    expect(hidden.asks).toBe("");
    expect(hidden.withheld).toBe("needs replay.read");
    expect(JSON.stringify(hidden)).not.toContain("[object Object]");
    const shown = gateOf({ run: "r1", agent: "a", node: "review", asks: "Release the report?" });
    expect([shown.asks, shown.withheld]).toEqual(["Release the report?", null]);
  });
});

describe("W3-shell-11: decodeRunEvent keeps a withheld error a marker", () => {
  it("an end frame's withheld error decodes to \"\" flagged withheld, never \"[object Object]\"; a string error is unchanged", async () => {
    const { decodeRunEvent } = await import("@/lib/api/client");
    const hidden = decodeRunEvent("end", JSON.stringify({ state: "failed", error: WITHHELD, result: WITHHELD }));
    expect(hidden).toMatchObject({ type: "end", end: { state: "failed", error: "", withheld: true } });
    expect(JSON.stringify(hidden)).not.toContain("[object Object]");
    const shown = decodeRunEvent("end", JSON.stringify({ state: "failed", error: "the tool refused", result: {} }));
    expect(shown).toMatchObject({ end: { error: "the tool refused" } });
    expect("withheld" in (shown as { end: object }).end).toBe(false);
  });

  it("W3-shell-V1-05: an error in any other shape is still said, as its JSON; none reads \"\"", async () => {
    const { decodeRunEvent } = await import("@/lib/api/client");
    const end = (error: unknown) => (decodeRunEvent("end", JSON.stringify({ state: "failed", error, result: {} })) as { end: { error: string; withheld?: true } }).end;
    expect(end({ code: "tool_refused", message: "the tool refused" })).toEqual(expect.objectContaining({ error: '{"code":"tool_refused","message":"the tool refused"}' }));
    expect("withheld" in end({ code: "tool_refused" })).toBe(false);
    expect(end(42).error).toBe("42");
    expect(end(["first", "second"]).error).toBe('["first","second"]');
    expect(end(null).error).toBe("");
    expect((decodeRunEvent("end", JSON.stringify({ state: "done", result: {} })) as { end: { error: string } }).end.error).toBe("");
  });
});

describe("W3-shell-12: signedDecisionOf does not read a withheld note as text", () => {
  it("a withheld note is \"\" with the note in `withheld`; a written note is unchanged", async () => {
    const { signedDecisionOf } = await import("@/lib/api/l9");
    const hidden = signedDecisionOf({ run: "r1", gate: "e1", approved: true, by: "b@x", note: WITHHELD });
    expect([hidden.note, hidden.withheld]).toEqual(["", "needs replay.read"]);
    const shown = signedDecisionOf({ run: "r1", gate: "e1", approved: false, by: "b@x", note: "not this week" });
    expect([shown.note, shown.withheld]).toEqual(["not this week", null]);
  });
});

describe("W3-shell-13: the assistant's run card reads the record through recordView", () => {
  const record = { id: "run-9", agent: "sast", state: "failed", error: WITHHELD, result: WITHHELD, values: WITHHELD, spent: { cost_usd: 0.25 } };
  it("a record with withheld fields loads as withheld, with no marker left in error or result", async () => {
    reads.byPath = { "/api/runs/{run_id}": record, "/api/runs": { runs: [{ id: "run-9", denials: 0, agent: "sast", state: "failed", at: "2026-12-11T10:00:00Z" }] } };
    const { loadCard } = await import("@/lib/assistant-cards");
    const load = await loadCard({ kind: "run", id: "run-9", href: "/runs?id=run-9", path: "/runs" });
    expect(load.state).toBe("ok");
    const run = load.state === "ok" && load.data.kind === "run" ? load.data.run : null;
    expect(run).toMatchObject({ id: "run-9", withheld: true, error: "", result: null });
  });

  it("the card draws the withheld line once and no marker text", async () => {
    const { RunBody } = await import("@/components/assistant-cards");
    const r = { id: "run-9", agent: "sast", agentVersion: null, state: "failed", startedAt: null, finishedAt: null, cost: 0.25, unpriced: 0, toolCalls: null, refusals: 0, refusalsUnread: "", error: "", result: null, withheld: true, waitingOn: "", useCase: "", external: false, kill: null };
    const html = renderToStaticMarkup(createElement(RunBody, { r, open: () => {} }));
    expect(html).toContain("Your access does not include prompts, replies and tool results. An access admin can give it.");
    expect(html).not.toContain("[object Object]");
    expect(html).not.toContain("needs replay.read\"");
    const plain = renderToStaticMarkup(createElement(RunBody, { r: { ...r, withheld: false, error: "the tool refused" }, open: () => {} }));
    expect(plain).not.toContain("Your access does not include prompts, replies and tool results. An access admin can give it.");
    expect(plain).toContain("the tool refused");
  });
});

describe("W3-shell-14: the dependency map keeps registered and app_class on its nodes", () => {
  it("a registered application keeps its class and a registered agent its kind; every other node answers null", async () => {
    const { depNodeOf } = await import("@/lib/api/l7");
    expect(depNodeOf({ id: "application:helpdesk", kind: "application", label: "Helpdesk", registered: "application", app_class: "rag" })).toMatchObject({ registered: "application", app_class: "rag" });
    expect(depNodeOf({ id: "agent:sast", kind: "agent", registered: "agent" })).toMatchObject({ registered: "agent", app_class: null });
    expect(depNodeOf({ id: "tool:casedesk.lookup", kind: "tool" })).toMatchObject({ registered: null, app_class: null });
  });
});

describe("W3-shell-15: a 429's sentence reaches the person once", () => {
  const body = { error: "rate limit: 2 runs started for tiny in the last minute, 2 allowed (run_starts_per_minute); retry in 60s", control: "rate_limit", scope: "agent", limit: "run_starts_per_minute", used: 2, allowed: 2, retry_after_s: 60, agent: "tiny", tree: "", kind: "start" };
  it("rateLimitOf carries the service's sentence with one status; the start line says it once; rateLimitText gives the figures", async () => {
    const { rateLimitOf } = await import("@/lib/api/l7");
    const { rateLimitText } = await import("@/lib/rate-limit");
    const { startRefusalOf } = await import("@/lib/start-refusal");
    const rl = rateLimitOf(429, body, "60")!;
    expect(rl.error).toBe(`${body.error} (429)`);
    expect(rl.error.split(body.error).length - 1).toBe(1);
    expect(rl.error.match(/\(429\)/g)).toHaveLength(1);
    const refusal = startRefusalOf("tiny", 429, body, "60", json(body, 429));
    expect(refusal.kind).toBe("rate_limit");
    expect(refusal.text.split("in the last minute").length - 1).toBe(1);
    expect(refusal.text).not.toMatch(/\(429\)/);
    expect(rateLimitText(rl)).toBe("Rate limited for agent tiny: runs started per minute, 2 used of 2 allowed (run_starts_per_minute). Retry in 1 min.");
  });
});

describe("W3-shell-16: the tool registry keeps registration_digest and sends the digests on approval", () => {
  it("serverOf keeps the digest; approveServer sends registration_digest and digest as given", async () => {
    const { serverOf, approveServer } = await import("@/lib/api/l6");
    expect(serverOf({ id: "s1", status: "pending", registration_digest: "sha256:reg" }).registration_digest).toBe("sha256:reg");
    expect(serverOf({ id: "s1", status: "pending" }).registration_digest).toBe("");
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => (sent.push(JSON.parse(String(init?.body))), json({ server: { id: "s1", status: "approved", registration_digest: "sha256:reg" } }))));
    const s = await approveServer("s1", { risks: { "s1.read": "read" }, registration_digest: "sha256:reg", digest: "sha256:pin" });
    expect(sent).toEqual([{ risks: { "s1.read": "read" }, registration_digest: "sha256:reg", digest: "sha256:pin" }]);
    expect(s.registration_digest).toBe("sha256:reg");
    // The credentials approval: the registration digest alone.
    sent.length = 0;
    await approveServer("s1", { registration_digest: "sha256:reg" });
    expect(sent).toEqual([{ registration_digest: "sha256:reg" }]);
  });
});

describe("W3-shell-17: setLockdown answers the state in force, never the value asked", () => {
  it("200 with the state: that state", async () => {
    const { setLockdown } = await import("@/lib/api/l5");
    vi.stubGlobal("fetch", vi.fn(async () => json({ on: false, reason: "all clear", by: "a@x", at: "2026-12-11T10:00:00Z", controls: [], audit_id: 7 })));
    expect(await setLockdown(false, "all clear")).toMatchObject({ on: false, audit_id: 7 });
  });
  it("202 sent for approval: thrown as LockdownSentForApproval with its sentence; nothing reads as lifted", async () => {
    const { setLockdown, LockdownSentForApproval } = await import("@/lib/api/l5");
    vi.stubGlobal("fetch", vi.fn(async () => json({ change: { id: "pc-12", target: { kind: "release", id: "lockdown" }, state: "proposed" }, sent_for_approval: true }, 202)));
    const e = await setLockdown(false, "all clear").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(LockdownSentForApproval);
    expect((e as Error).message).toBe("Lifting the lockdown was sent for approval as pc-12; nothing changes until a second person approves.");
    expect((e as InstanceType<typeof LockdownSentForApproval>).sent.id).toBe("pc-12");
  });
  it("a 2xx stating neither the state nor a request fails with a sentence", async () => {
    const { setLockdown } = await import("@/lib/api/l5");
    vi.stubGlobal("fetch", vi.fn(async () => json({ ok: true })));
    await expect(setLockdown(true, "incident")).rejects.toThrow("POST /api/lockdown answered without the lockdown's state or a request, so whether it changed is not known; read the lockdown again.");
  });
});

describe("W3-shell-18: model connections carry egress both ways; a refusal keeps its sentence apart", () => {
  it("proposeConnection sends egress and the answer's egress is kept; a refusal names its field and keeps the service's sentence alone", async () => {
    const { proposeConnection, connectionOf } = await import("@/lib/api/connections");
    const egress = { headers: [{ name: "x-route", value: "eu" }], firewall: "blocked by policy" };
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => (sent.push(JSON.parse(String(init?.body))), json({ connection: { id: "c1", kind: "openai", state: "proposed", egress } }))));
    const c = await proposeConnection({ kind: "openai", label: "Gateway", base_url: "https://gw.example.test/v1", egress });
    expect(sent).toEqual([{ kind: "openai", label: "Gateway", base_url: "https://gw.example.test/v1", egress }]);
    expect(c.egress).toEqual(egress);
    expect(connectionOf({ id: "c2" })!.egress).toBeNull();
    const said = "egress may not set a credential or routing header (authorization)";
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: said, field: "egress" }, 400)));
    const e = (await proposeConnection({ kind: "openai", label: "Gateway", egress }).catch((x: unknown) => x)) as Error & { said?: string; field?: string; status?: number };
    expect([e.said, e.field, e.status]).toEqual([said, "egress", 400]);
    expect(e.message).toBe(`${said} (400 from POST /api/models/connections)`);
  });
});

describe("W3-shell-19: a finding filed without a run shows so in the card, with no run link", () => {
  it("run null: \"filed without a run\" and no link; a run: its link", async () => {
    const { FindingBody } = await import("@/components/assistant-cards");
    const f = { id: "f1", title: "SQL injection", severity: "high", status: "open", agent: "sast", run: null, detail: {}, created_at: "2026-12-11T10:00:00Z" } as unknown as import("@/lib/api/pending").Finding;
    const none = renderToStaticMarkup(createElement(FindingBody, { f, open: () => {} }));
    expect(none).toContain("filed without a run");
    expect(none).not.toMatch(/<button[^>]*>[^<]*<[^>]*>run-/);
    const linked = renderToStaticMarkup(createElement(FindingBody, { f: { ...f, run: "run-42" } as typeof f, open: () => {} }));
    expect(linked.replace(/<[^>]+>/g, "")).toContain("run-42");
    expect(linked).not.toContain("filed without a run");
  });
});

describe("W3-shell-20: dashboards name workloads from the register", () => {
  it("a workload's row and links carry the register's name; before the register is read, the id", async () => {
    const { WorkloadsDrill } = await import("@/components/dashboards");
    const summary = { window: "7d", workloads: [{ workload: "dast_scanner", runs: 4, by_severity: { high: 2 }, by_status: { open: 2 } }] };
    offers.data = [{ id: "dast_scanner", name: "Dynamic scanner (EU)" }];
    const named = renderToStaticMarkup(createElement(WorkloadsDrill, { summary }));
    expect(named).toContain("Dynamic scanner (EU)");
    offers.data = undefined;
    const unread = renderToStaticMarkup(createElement(WorkloadsDrill, { summary }));
    expect(unread).not.toContain("Dynamic scanner (EU)");
    expect(unread).toContain("dast_scanner");
  });
  it("no shell file imports the seeded workloadName any more", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    for (const f of ["components/dashboards.tsx", "components/overview.tsx", "components/assistant-cards.tsx"]) {
      expect(readFileSync(join(__dirname, "..", f), "utf8")).not.toMatch(/import\s*{[^}]*\bworkloadName\b[^}]*}/);
    }
  });
});

describe("W3-shell-21: the session carries signInCutoff", () => {
  it("read from /api/auth/session; null when absent or blank, never \"\"", async () => {
    const { loadSession } = await import("@/lib/use-session");
    const base = { signedIn: true, sub: "u1", name: "A", email: "a@x", roles: [], appRoles: [], permissions: ["view"], disabled: false };
    const sentence = "People sign in through IAP: removing someone from IAP's access list refuses their very next request.";
    vi.stubGlobal("fetch", vi.fn(async () => json({ ...base, signInCutoff: sentence })));
    expect((await loadSession(true))?.signInCutoff).toBe(sentence);
    vi.stubGlobal("fetch", vi.fn(async () => json(base)));
    expect((await loadSession(true))?.signInCutoff).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => json({ ...base, signInCutoff: "  " })));
    expect((await loadSession(true))?.signInCutoff).toBeNull();
  });
});

describe("W3-shell-22: the offered models save with the catalogue version the last save answered (QJ-F11)", () => {
  it("tick, then edit a price: the second POST carries the version the first answered, so no 409", async () => {
    const { configWriter } = await import("@/components/settings");
    const sent: { version?: unknown; models: unknown[] }[] = [];
    let current = 7;
    const send = async (body: { version?: unknown; models: unknown[]; default_model: string }) => {
      sent.push(body);
      // The service: a stale version is refused 409; a write moves the catalogue on and answers the new version.
      if (body.version !== current) throw new Error(`409 catalogue_changed (sent ${String(body.version)}, current ${current})`);
      current += 1;
      return { ...body, version: current };
    };
    const refused: unknown[] = [];
    const w = configWriter(send, { saved: () => {}, refused: (e) => refused.push(e) });
    w.seen({ version: 7, models: [], default_model: "" });
    await w.push({ models: [{ id: "m1", label: "M1" }], default_model: "m1", version: 7 });
    await w.push({ models: [{ id: "m1", label: "M1", price_in: 2, price_out: 6 }], default_model: "m1", version: 7 });
    expect(refused).toEqual([]);
    expect(sent.map((b) => b.version)).toEqual([7, 8]);
  });
  it("a write sent for approval (202, no configuration) keeps the version; a burst collapses to the latest", async () => {
    const { configWriter } = await import("@/components/settings");
    const sent: unknown[] = [];
    let release: () => void = () => {};
    const send = (body: { version?: unknown }) => {
      sent.push(body.version);
      return sent.length === 1 ? new Promise<unknown>((r) => (release = () => r({ change: { id: "pc-1" }, sent_for_approval: true }))) : Promise.resolve({ version: 12 });
    };
    const w = configWriter(send, { saved: () => {}, refused: () => {} });
    w.seen({ version: 11 });
    const first = w.push({ models: [], default_model: "a" });
    void w.push({ models: [], default_model: "b" });
    void w.push({ models: [], default_model: "c" });
    release();
    await first;
    expect(sent).toEqual([11, 11]);
  });
});

describe("W3-shell-23: Overview's waiting figure is the inbox's total", () => {
  it("the estate's now.waiting (counted as GET /api/inbox/counts total) is read; absent is null, never 0", async () => {
    const { figuresOf } = await import("@/components/overview-data");
    const base = { window: "24h", since: null, until: "2026-12-11T10:00:00Z", runs: { total: 0, by_state: {} }, spend: {}, trend: { failed: [] }, rank: { agents: [], people: [], tools: [] } };
    expect(figuresOf({ ...base, now: { running: 0, at_gate: 1, waiting: 5 } }).now.waiting).toBe(5);
    expect(figuresOf({ ...base, now: { running: 0, at_gate: 1 } }).now.waiting).toBeNull();
  });
});

describe("W3-shell-V1-09: Needs attention says nothing is waiting only once both of its reads have answered", () => {
  it("one read empty while the other is still being read is 'reading', never 'none'", async () => {
    const { needsPhase } = await import("@/components/overview-data");
    const read = { attention: [], attentionError: "", gates: [], gatesError: "" };
    expect(needsPhase({ ...read, attention: null }, 0)).toBe("reading");
    expect(needsPhase({ ...read, gates: null }, 0)).toBe("reading");
    expect(needsPhase({ ...read, attention: null, gates: null }, 0)).toBe("reading");
    expect(needsPhase(read, 0)).toBe("none");
    expect(needsPhase(read, 2)).toBe("list");
  });

  it("a failed read is said: both unread with a failure, or nothing listed beside a failure", async () => {
    const { needsPhase } = await import("@/components/overview-data");
    expect(needsPhase({ attention: null, attentionError: "503", gates: null, gatesError: "" }, 0)).toBe("failed");
    expect(needsPhase({ attention: null, attentionError: "503", gates: [], gatesError: "" }, 0)).toBe("failed-empty");
    expect(needsPhase({ attention: [], attentionError: "", gates: null, gatesError: "403" }, 0)).toBe("failed-empty");
    expect(needsPhase({ attention: [{}], attentionError: "", gates: null, gatesError: "403" }, 1)).toBe("list");
  });
});

describe("W3-shell-A-01: AttentionKind names the wave 2 kinds, and NEED_TONE is keyed by it", () => {
  const row = (kind: string) => ({ id: `${kind}:1`, kind, title: `a ${kind}`, detail: "", agent: "", run: "", since: "2026-12-10T09:00:00Z", age_s: 60, severity: 6, action: { method: "", path: "", body: null, says: "" } });
  const KINDS = ["gate", "run", "fleet", "lockdown", "refusal", "budget", "dead_letter", "health", "drift", "guardian", "side_channel", "breaker", "override", "rollback", "policy_rollback", "attestation", "retrieval", "alert", "review", "approval_request", "delivery"];

  it("each kind the backend names decodes as itself and gets a tone", async () => {
    const { attentionOf } = await import("@/lib/api/l5");
    const { needsOf } = await import("@/components/overview-data");
    for (const k of KINDS) {
      const item = attentionOf(row(k));
      expect(item.kind, k).toBe(k);
      expect(["warn", "err", "queue", "ok", "neutral"], k).toContain(needsOf([item], [], Date.now())[0].tone);
    }
  });

  it("an unknown kind (and the retired `injection`) reads `unknown`, not `health`, and still shows the service's title", async () => {
    const { attentionOf } = await import("@/lib/api/l5");
    const { needsOf } = await import("@/components/overview-data");
    for (const k of ["injection", "something_new"]) {
      const item = attentionOf(row(k));
      expect(item.kind, k).toBe("unknown");
      const need = needsOf([item], [], Date.now())[0];
      expect(need.tone).toBe("warn");
      expect(need.title).toBe(`a ${k}`);
    }
  });
});
