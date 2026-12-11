import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { decodeRunEvent, type RunEnd, type Schemas } from "@/lib/api/client";
import { RunLimitsPanel, stoppedBy, type RunSpec } from "@/components/run-limits";
import { runRecordView, Theater } from "@/components/runs";
import { endView, entryView, recordView } from "@/components/access/withheld";
import { readGrants, readVersions, type Read } from "@/lib/api/access-ui";
import { FILTERS, grantsEmptyLine } from "@/components/access/grants";
import { GrantTable, ReadNote, StaleLine, nextShown, type Shown } from "@/components/access/parts";
import { ask, type AccessLog } from "@/lib/api/pending";
import { AccessLogUnserved, AccessRows, dataClassText, type Event } from "@/components/access-log";
import { JobsAnswer, readJobs } from "@/components/jobs";
import { IapAccessCard, type IapAccessAnswer } from "@/components/iap-access";

/*
 * Fix round 1 (reports/w2-access-ui-verify-1.md): D1 / R1 / R2, a run record, stream entry and end frame served to a
 * reader without `replay.read`. The fixture is engine's own output: `withheld_record`, `withheld_entry` and
 * `_end_shown(end, False)` run over the full shapes beside them (tests/access-ui/fixtures/withheld-run.json).
 */

const root = path.join(__dirname, "..", "..");
const FIX = JSON.parse(readFileSync(path.join(root, "tests/access-ui/fixtures/withheld-run.json"), "utf8")) as {
  full: { record: Schemas["RunState"]; end: unknown; entry: unknown };
  withheld: { record: Schemas["RunState"]; end: unknown; entry: unknown };
};
const MARKER = "needs replay.read";
const SPEC: RunSpec = { body: null, from: "none", loading: false, agentDigest: "", runDigest: "", system: "scan-agent" };
const text = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const JSON_TYPE = { "content-type": "application/json" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: JSON_TYPE });
/** The Saros router's own answer for an address it does not serve (agentfactory/api/app.py). */
const noAddress = (path: string) => json(404, { error: `this service has no address GET ${path}` });
const end = (frame: unknown): RunEnd => {
  const decoded = decodeRunEvent("end", JSON.stringify(frame));
  if (!decoded || decoded.type !== "end") throw new Error("the end frame did not decode");
  return decoded.end;
};

describe("D1: a run record served without replay.read (engine's withheld_record)", () => {
  it("guard: the record as served carries the marker where text is drawn, and React refuses it as a child", () => {
    // What the page did before the fix: meta.error = data.error, drawn as {error} and handed to the limits panel as text.
    const raw = FIX.withheld.record as unknown as { error: unknown; result: unknown };
    expect(typeof raw.error).not.toBe("string");
    expect(raw.error).toEqual({ withheld: MARKER });
    expect(() => renderToStaticMarkup(createElement("p", null, raw.error as never))).toThrow(/Objects are not valid as a React child/);
  });

  it("the record view carries no marker, an empty error, no result, and decisions without the note", () => {
    const view = runRecordView(FIX.withheld.record);
    expect(view.withheld).toBe(true);
    expect(view.meta.error).toBe("");
    expect(view.meta.result).toBeNull();
    expect(view.decisions).toHaveLength(1);
    expect(view.decisions[0].note).toBe("");
    expect(view.decisions[0].by).toBe("user:u2");
    expect(view.entries.map((e) => e.id)).toEqual(["e1", "e2", "e3", "e4"]);
    for (const e of view.entries) {
      expect(e).not.toHaveProperty("detail");
      expect(e).not.toHaveProperty("data");
    }
    const all = JSON.stringify(view);
    expect(all).not.toContain(MARKER);
    expect(all).not.toContain("[object Object]");
    // What the record still says: who, what, when and the figures.
    expect(view.meta.state).toBe("failed");
    expect(view.facts.dataClass).toBe("internal");
  });

  it("the limits panel and the theater render the withheld record without throwing and draw no marker", () => {
    const view = runRecordView(FIX.withheld.record);
    const limits = text(createElement(RunLimitsPanel, { runId: "run-w1", spec: SPEC, facts: view.facts, entries: view.entries, error: view.meta.error, live: false, open: true }));
    expect(limits).not.toContain(MARKER);
    expect(limits).not.toContain("[object Object]");
    const theater = text(
      createElement(Theater, {
        title: view.meta.system,
        subtitle: view.meta.runId,
        runId: view.meta.runId,
        nodes: [{ id: "scan", label: "scan", kind: "" }],
        entries: view.entries,
        allEntries: view.entries,
        live: false,
        finalState: view.meta.state,
        error: view.meta.error,
        outputs: [],
        result: view.meta.result,
        suspension: null,
        onAnswered: () => undefined,
        setup: null,
        footer: null,
        limits: { facts: view.facts, system: view.meta.system, error: view.meta.error },
      }),
    );
    expect(theater).toContain("scan-agent");
    expect(theater).not.toContain(MARKER);
    expect(theater).not.toContain("[object Object]");
  });

  it("the same record served whole keeps its content and no line", () => {
    const view = runRecordView(FIX.full.record);
    expect(view.withheld).toBe(false);
    expect(view.meta.error).toContain("exceeded its budget of 3 tool calls");
    expect(view.meta.result).toEqual({ answer: "the secret answer" });
    expect(view.decisions[0].note).toBe("the secret note");
    expect(view.entries[0].detail).toBe("the secret detail");
    // The panel reads the stop from the error, as before.
    expect(stoppedBy(view.meta.error, view.entries)?.kind).toBe("tool_calls");
  });

  it("a call record carrying withheld fields says so, and one without does not", () => {
    expect(recordView({ call_id: "c-1", prompt: { withheld: MARKER }, cost_usd: 0.01 }).withheld).toBe(true);
    const plain = { call_id: "c-2", prompt: "hello" };
    expect(recordView(plain)).toEqual({ record: plain, withheld: false });
  });
});

describe("D1: the live stream's entries and end frame without replay.read (engine's withheld_entry, _end_shown)", () => {
  it("the end frame view clears error and result and drops the gate's prompt, resume and items, whatever the decoder made of the error", () => {
    const decoded = end(FIX.withheld.end);
    // The shell's decoder today writes the withheld error as "[object Object]" (patch request 14 asks it to stop); the
    // view must clear it in either form, and the marker itself if the decoder ever passes it through.
    for (const error of [decoded.error, "", "[object Object]", { withheld: MARKER } as unknown as string]) {
      const shown = endView({ ...decoded, error });
      expect(shown.withheld).toBe(true);
      expect(shown.end.error).toBe("");
      expect(shown.end.result).toEqual({});
      expect(shown.end.state).toBe("suspended");
      expect(shown.end.suspension).toEqual({ node: "review", approvers: ["platform_admin"], deadline: null });
      expect(JSON.stringify(shown)).not.toContain(MARKER);
    }
  });

  it("an end frame served whole is unchanged", () => {
    const decoded = end(FIX.full.end);
    expect(endView(decoded)).toEqual({ end: decoded, withheld: false });
    expect(decoded.error).toBe("boom: the secret end error");
  });

  it("a streamed entry loses its withheld detail and data and keeps its address", () => {
    const decoded = decodeRunEvent("entry", JSON.stringify(FIX.withheld.entry));
    if (!decoded || decoded.type !== "entry") throw new Error("the entry did not decode");
    const shown = entryView(decoded.entry);
    expect(shown.withheld).toBe(true);
    // Engine also replaces the title by the kind (a tool's title can quote its arguments); the address stays.
    expect(shown.entry).toMatchObject({ id: "e5", kind: "tool.call", node: "scan", title: "tool.call", t: 200 });
    expect(JSON.stringify(shown.entry)).not.toContain(MARKER);
    const whole = decodeRunEvent("entry", JSON.stringify(FIX.full.entry));
    if (!whole || whole.type !== "entry") throw new Error("the entry did not decode");
    expect(entryView(whole.entry)).toEqual({ entry: whole.entry, withheld: false });
  });

  it("every theater (launch, follow, replay), the lineage modal and the digest read through the views and say the line", () => {
    // RunRecord, FollowTheater and LiveTheater hold the flag in state set by effects, which renderToStaticMarkup does
    // not run (the suite's environment is node, no DOM); the views above are what each effect calls.
    const runs = readFileSync(path.join(root, "components/runs.tsx"), "utf8");
    expect(runs.match(/<WithheldBand \/>/g)).toHaveLength(3);
    expect(runs.match(/entryView\(e\)/g)).toHaveLength(2);
    expect(runs.match(/endView\(frame\)/g)).toHaveLength(2);
    expect(runs.match(/endOfRecord\(data\)/g)).toHaveLength(2);
    expect(runs).not.toMatch(/data\.error \?\? ""/);
    expect(readFileSync(path.join(root, "components/lineage.tsx"), "utf8")).toContain("recordView(data)");
    expect(readFileSync(path.join(root, "components/observability-shared.tsx"), "utf8")).toContain("recordView(data).record");
  });
});

describe("D2: the Grants page offers Pending, which the service's default (live) leaves out", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("a Pending chip asks state=pending and its rows read Waiting for a second person", async () => {
    expect(FILTERS.map((f) => f.id)).toEqual(["live", "pending", "expired", "revoked", "all"]);
    const asked: string[] = [];
    const PENDING = {
      id: "g-pend", principal: { id: "u1", label: "ana@example.com", kind: "user" }, app: "saros", role: "platform_admin", scopes: [], global: true,
      granted_via: "RITM0012345", granted_by: "user:u2", granted_at: "2026-12-10T09:00:00Z", expires_at: null, review_due_at: null, state: "pending", request_id: "req-77",
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (asked.push(String(url)), json(200, { grants: [PENDING] }))));
    const r = await readGrants({ state: "pending" });
    expect(asked).toEqual(["/api/authz/grants?state=pending"]);
    if (r.state !== "ok") throw new Error("not read");
    const html = text(createElement(GrantTable, { grants: r.data, now: Date.parse("2026-12-10T12:00:00Z"), onOpen: () => undefined, empty: grantsEmptyLine("pending") }));
    expect(html).toContain("Waiting for a second person");
    expect(text(createElement(GrantTable, { grants: [], now: 0, onOpen: () => undefined, empty: grantsEmptyLine("pending") }))).toContain("No grant is waiting for a second person.");
  });
});

describe("D3: a polled list that fails after a success keeps its rows and says it is stale", () => {
  const OK: Read<string[]> = { state: "ok", data: ["row"] };
  const BAD: Read<string[]> = { state: "error", status: 502, message: "the service did not answer GET /api/authz/reviews (502)" };
  const empty: Shown<string[]> = { read: null, at: null, stale: null };
  const t0 = Date.parse("2026-12-10T09:00:00Z");
  it("a later failure of the same list keeps the last good answer and marks it stale since it was read", () => {
    const first = nextShown(empty, OK, false, t0);
    const failed = nextShown(first, BAD, true, t0 + 30_000);
    expect(failed.read).toBe(OK);
    expect(failed.stale).toEqual({ failed: BAD, since: "2026-12-10T09:00:00.000Z" });
    const again = nextShown(failed, BAD, true, t0 + 60_000);
    expect(again.stale?.since).toBe("2026-12-10T09:00:00.000Z");
    expect(nextShown(again, OK, true, t0 + 90_000)).toEqual({ read: OK, at: "2026-12-10T09:01:30.000Z", stale: null });
  });
  it("a failure of a new list (another filter) or before any success shows the failure", () => {
    expect(nextShown(nextShown(empty, OK, false, t0), BAD, false, t0)).toEqual({ read: BAD, at: null, stale: null });
    expect(nextShown(empty, BAD, true, t0)).toEqual({ read: BAD, at: null, stale: null });
  });
  it("the stale line names the failure; no line when fresh", () => {
    const line = text(createElement(StaleLine, { stale: { failed: BAD, since: "2026-12-10T09:00:00Z" } }));
    expect(line).toMatch(/^Stopped answering; shown as of \d\d:\d\d:\d\d: the service did not answer GET \/api\/authz\/reviews \(502\)$/);
    expect(renderToStaticMarkup(createElement(StaleLine, { stale: null }))).toBe("");
  });
});

describe("W-access-ui-15: the access log on the merged backend (api/observability.md 8.3)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const who = { sub: "accounts.google.com:1", name: "Ana Example", email: "ana@example.com" };
  const EVENTS: Event[] = [
    { at: "2026-12-10T09:00:00Z", who, action: "viewed", kind: "run", id: "run-7", data_class: "confidential" },
    { at: "2026-12-10T09:01:00Z", who, action: "viewed", kind: "explore", id: "kind=model_call&since=2026-12-09", label: "content withheld: needs replay.read", data_class: "confidential" },
    { at: "2026-12-10T09:02:00Z", who, action: "viewed", kind: "call", id: "call-3", data_class: "confidential" },
    { at: "2026-11-01T09:00:00Z", who, action: "downloaded", kind: "evidence", id: "pack-1", data_class: null },
  ];
  it("rows render with their class, the record_read kinds (run, call, explore) included; a null class reads unknown", () => {
    const html = text(createElement("table", null, createElement(AccessRows, { events: EVENTS, teamUnbuilt: false, onOpen: () => undefined, onPerson: () => undefined })));
    expect(html).toContain("Model call");
    expect(html).toContain("Activity page");
    expect(html).toContain("content withheld: needs replay.read");
    expect(html.match(/confidential/g)).toHaveLength(3);
    expect(html).toContain("unknown");
    expect(dataClassText({ data_class: undefined })).toBe("unknown");
    expect(dataClassText({ data_class: "internal" })).toBe("internal");
    const markup = renderToStaticMarkup(createElement("table", null, createElement(AccessRows, { events: EVENTS, teamUnbuilt: false, onOpen: () => undefined, onPerson: () => undefined })));
    expect(markup).toContain('href="/explore?kind=model_call&amp;since=2026-12-09"');
  });
  it("a 501 renders not available with its door, never an empty log", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(501, { error: "not built" })));
    const a = await ask<AccessLog>("accessLog", { query: {} });
    if (a.state !== "pending") throw new Error(`expected not built, got ${a.state}`);
    const html = text(createElement(AccessLogUnserved, { door: a.door }));
    expect(html).toContain("Not available on this service yet: answered 501");
    expect(html).toContain("GET /api/access-log");
  });
});

describe("W-access-ui-47: callers of unmounted or unserved doors say not available on the router's 404", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("the jobs list (GET /api/queue/jobs, no route, REQ-385)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => noAddress("/api/queue/jobs")));
    const r = await readJobs({ limit: 50 });
    expect(r).toEqual({ state: "unavailable", method: "GET", path: "/api/queue/jobs", status: 404 });
    const html = text(createElement(JobsAnswer, { read: r }));
    expect(html).toBe("Not available on this service yet GET /api/queue/jobs answered 404");
    // A served list still renders its jobs; a fault is an error, not "not available".
    vi.stubGlobal("fetch", vi.fn(async () => json(500, { error: "the queue could not be read" })));
    const bad = await readJobs({ limit: 50 });
    expect(bad).toMatchObject({ state: "error", status: 500 });
  });
  it("the BOM version pick and the Attest dialog (GET /api/agents/{agent}/versions, agents.py unmounted at I-05)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => noAddress("/api/agents/triage/versions")));
    const r = await readVersions("triage");
    expect(r).toEqual({ state: "unavailable", method: "GET", path: "/api/agents/{agent}/versions", status: 404 });
    expect(text(createElement(ReadNote, { read: r }))).toBe("Not available on this service yet: GET /api/agents/{agent}/versions answered 404.");
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { versions: [{ version: 1, digest: "sha256:aa", deployed: true }] })));
    const ok = await readVersions("triage");
    expect(ok.state).toBe("ok");
    expect(renderToStaticMarkup(createElement(ReadNote, { read: ok }))).toBe("");
    // An ordinary 404 (an agent that does not exist) is the service's sentence, not "not available".
    vi.stubGlobal("fetch", vi.fn(async () => json(404, { error: "there is no agent 'gone'" })));
    expect(await readVersions("gone")).toMatchObject({ state: "error", status: 404 });
  });
  it("both pages read versions through readVersions, so the Attest button stays off with no version", () => {
    for (const f of ["components/bom.tsx", "components/attestations.tsx"]) {
      const src = readFileSync(path.join(root, f), "utf8");
      expect(src).toContain("readVersions(agent)");
      expect(src).toContain("<ReadNote read={versionsRead} />");
      expect(src).not.toContain('"/api/agents/{agent}/versions"');
    }
  });
});

describe("W-access-ui-48: /iam's access card renders the OIDC listing and a 502 in one line", () => {
  const OIDC: IapAccessAnswer = {
    enabled: true, readable: true, resource: null, levels: [], mappedOnly: [], checkedAt: "2026-12-10T09:00:00Z", via: "oidc",
    principals: [
      { member: "user:ana@example.com", kind: "person", name: "ana@example.com", level: "saros", role: "platform_admin", defaulted: false },
      { member: "group:0f3c", kind: "group", name: "Saros operators", level: "saros", role: "operator, viewer", defaulted: false },
    ],
  };
  it("users and Entra groups holding Saros grants show their grant-derived roles and 'Saros grant'", () => {
    const html = text(createElement(IapAccessCard, { answer: OIDC, failed: null, onReread: () => undefined }));
    expect(html).toContain("2 users and groups hold a Saros grant (Entra sign-in)");
    expect(html.match(/Saros grant/g)?.length).toBeGreaterThanOrEqual(3);
    expect(html).toContain("Saros operators");
    expect(html).not.toContain("set per member at sign-in");
    expect(html).not.toMatch(/\bsaros\b(?! grant)/);
  });
  it("a 502 with the service's reason is one line, with no table", () => {
    const failed = { state: "error" as const, status: 502, message: "none of IAP's access lists for this console could be read as sa@x: project: 403 (502 from GET /api/auth/access)", body: { error: "none of IAP's access lists could be read", needs: { role: "roles/iap.admin" }, levels: [] } };
    const html = renderToStaticMarkup(createElement(IapAccessCard, { answer: null, failed, onReread: () => undefined }));
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html).not.toContain("<table");
    expect(text(createElement(IapAccessCard, { answer: null, failed, onReread: () => undefined }))).toContain("The IAP access list could not be read (answered 502); the service account needs roles/iap.admin .");
    const bare = { state: "error" as const, status: 502, message: "the backend did not answer GET /api/auth/access (502)" };
    const one = renderToStaticMarkup(createElement(IapAccessCard, { answer: null, failed: bare, onReread: () => undefined }));
    expect(one.match(/role="alert"/g)).toHaveLength(1);
  });
  it("the card is its own read beside the roster: /iam draws it without waiting on it", () => {
    const iam = readFileSync(path.join(root, "components/iam.tsx"), "utf8");
    expect(iam).toContain("<IapAccess />");
    // The roster's own reads do not depend on the access card's answer.
    expect(iam).not.toMatch(/authAccess|auth\/access/);
  });
});
