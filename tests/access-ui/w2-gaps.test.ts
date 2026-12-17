import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { changeRow, createGrant, createRow, pendingOf, readGrant, readGrants, readSignInCutoff, readUser, type Grant } from "@/lib/api/access-ui";
import { GrantTable, writeOutcome } from "@/components/access/parts";
import { grantModal, PendingFact, PendingLine } from "@/components/access/grants";
import { grantLive, grantState, signInLine, SENT_LINE, WAITING_LINE } from "@/components/access/logic";
import { tickOutcome } from "@/components/access/editor/matrix";
import { CutoffLine, UserTable } from "@/components/access/users";
import { recordView, WITHHELD_LINE } from "@/components/access/withheld";
import { EntryDetail, EntryRow, emptyLine, exploreTitle, queryOf, readPage, type Entry } from "@/components/explore";
import { readAddress } from "@/components/explore-parts";
import { runFiguresLine, runListOf, runsEmptyLine } from "@/components/runs";

/* Wave 2 requirement tasks (wave2/work/access-ui.md section 1): W-access-ui-01, 02, 06, 09, 10, 16 and the opener of 27. */

const root = path.join(__dirname, "..", "..");
const src = (f: string) => readFileSync(path.join(root, f), "utf8");
const JSON_TYPE = { "content-type": "application/json" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: JSON_TYPE });
const text = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/* A recorded `GET /api/authz/grants` row as authz writes a grant stored pending (second_person_admin on). */
const PENDING = {
  id: "g-pend", principal: { id: "u1", label: "ana@example.com", kind: "user" }, app: "saros", role: "platform_admin", scopes: [], global: true,
  granted_via: "RITM0012345", granted_by: "user:u2", granted_at: "2026-12-10T09:00:00Z", expires_at: null, review_due_at: null,
  state: "pending", request_id: "req-77",
};
const LIVE = { ...PENDING, id: "g-live", role: "viewer", state: "live", request_id: null };

describe("W-access-ui-01: a pending grant reads Waiting for a second person", () => {
  afterEach(() => vi.unstubAllGlobals());
  const now = Date.parse("2026-12-10T12:00:00Z");
  it("the row shows the line; a pending grant is not live", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { grants: [PENDING, LIVE] })));
    const r = await readGrants();
    expect(r.state).toBe("ok");
    const grants = (r as { data: Grant[] }).data;
    expect(grants[0].requestId).toBe("req-77");
    expect(grantState(grants[0], now)).toBe("pending");
    expect(grantLive(grants[0], now)).toBe(false);
    const row = text(createElement(GrantTable, { grants, now, empty: "none" }));
    expect(row).toContain(WAITING_LINE);
    expect(row.match(/Waiting for a second person/g)).toHaveLength(1);
  });
  it("its modal names the request, offers Go to page to the inbox, and offers no Revoke or edit", () => {
    const g = readGrant(PENDING);
    expect(grantModal(g, now)).toEqual({ pending: true, ended: false, editable: false, href: "/approvals" });
    expect(grantModal(readGrant(LIVE), now)).toEqual({ pending: false, ended: false, editable: true, href: undefined });
    expect(text(createElement(PendingFact, { grant: g }))).toBe("Inbox request req-77");
    expect(text(createElement(PendingLine))).toBe("Waiting for a second person: it decides nothing until approved in the inbox.");
    const detail = src("components/access/grants.tsx");
    expect(detail).toContain("size=\"md\" href={href} onClose={onClose}>");
    expect(detail).toContain("{!ended && !pending && !gate.off && ("); // W3-access-ui-17: and only for a person holding iam
    expect(src("components/drill.tsx")).toContain("Go to page");
  });
  it("a 202 to the grant form, to a grid scopes PATCH and to a matrix role_actions create each read as sent, never done", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(202, PENDING)));
    const made = await createGrant({ principal: { user: "u1" }, app: "saros", role: "platform_admin", scopes: [], granted_via: "RITM0012345" });
    expect(writeOutcome(made, "Granted platform_admin on saros.").text).toBe(`${SENT_LINE} (request req-77); nothing changes until then.`);

    vi.stubGlobal("fetch", vi.fn(async () => json(202, { row: { ...PENDING, id: "g-new", replaces: "g-old" }, pending: [{ request_id: "req-78", op: "widen" }] })));
    const patched = await changeRow("grants", "g-old", { values: { scopes: ["region:EU", "region:US"] }, version: 3, reason: "" });
    expect(patched.state === "ok" && pendingOf(patched.data)).toBe("req-78");

    vi.stubGlobal("fetch", vi.fn(async () => json(202, { row: { id: "r1:a1" }, pending: [{ request_id: "req-79", op: "role_actions" }] })));
    const ticked = await createRow("role_actions", { values: { role: "saros:auditor", action: "saros:iam" }, reason: "" });
    expect(ticked.state === "ok" && tickOutcome(ticked.data)).toBe(`${SENT_LINE} (request req-79); nothing changes until then.`);
  });
  it("an applied write is still done", async () => {
    expect(writeOutcome({ state: "ok", data: readGrant(LIVE) }, "Granted viewer on saros.").text).toBe("Granted viewer on saros.");
    expect(tickOutcome({ row: { id: "r1:a1" } })).toBeNull();
  });
  it("nothing in the access area navigates on its own", () => {
    for (const f of ["apps", "decisions", "grants", "machines-page", "people", "person-modal", "give-access", "roles-page", "sso-page", "parts", "reviews", "scopes", "users", "editor/grid", "editor/matrix", "editor/tree", "editor/dialogs", "editor/data-editor"])
      expect(src(`components/access/${f}.tsx`), f).not.toMatch(/router\.push|useRouter/);
  });
});

const ENTRY: Entry = {
  id: "j-1", source: "journal", run: "run-1", seq: 4, at: "2026-12-10T09:00:00Z", kind: "model", entry_kind: "model_call", node: "triage", agent: "triage-agent",
  control: "", outcome: "ok", actor: "ana@example.com", starter: "", title: "Model call", detail: "the secret prompt text", tool: "", model: "m-large",
  cost_usd: null, unpriced: false, tainted: false, ms: 1200,
};

describe("W-access-ui-02: withheld content reads as one line, never as content", () => {
  const withheld: Entry = { ...ENTRY, detail: { withheld: "needs replay.read" } };
  it("an Explore replay row and its modal say the line and draw none of the content", () => {
    const row = text(createElement("table", null, createElement("tbody", null, createElement(EntryRow, { e: withheld, onOpen: () => undefined }))));
    expect(row).toContain(WITHHELD_LINE);
    expect(row).not.toContain("needs replay.read\"");
    const modal = text(createElement(EntryDetail, { e: withheld }));
    expect(modal.match(new RegExp(WITHHELD_LINE, "g"))).toHaveLength(1);
    expect(modal).not.toContain("the secret prompt text");
  });
  it("the same row without withheld draws its content and no line", () => {
    const modal = text(createElement(EntryDetail, { e: ENTRY }));
    expect(modal).toContain("the secret prompt text");
    expect(modal).not.toContain(WITHHELD_LINE);
  });
  it("a run record and a call record: the withheld fields are taken out and the record says so", () => {
    const entries = [
      { seq: 1, kind: "model_call", data: { model: "m-large", prompt: { withheld: "needs replay.read" }, reply: { withheld: "needs replay.read" }, tokens: 120 } },
      { seq: 2, kind: "tool_call", data: { tool: "scan", result: { withheld: "needs replay.read" } } },
    ];
    const v = recordView({ run_id: "run-1", journal: { entries } });
    expect(v.withheld).toBe(true);
    expect(JSON.stringify(v.record)).not.toContain("withheld");
    expect(v.record.journal.entries[0].data).toEqual({ model: "m-large", tokens: 120 });
    const whole = { run_id: "run-1", journal: { entries: [{ seq: 1, kind: "model_call", data: { prompt: "hello" } }] } };
    expect(recordView(whole)).toEqual({ record: whole, withheld: false });
    const calls = recordView({ call_id: "c-1", prompt: { withheld: "needs replay.read" }, cost_usd: 0.01 });
    expect(calls.withheld).toBe(true);
  });
  // The run record's own render over engine's withheld shape: tests/access-ui/w2-fix-1.test.ts (fix round 1, D1).
});

describe("W-access-ui-06: sign-in path and last sign-in in one line, the cut-off sentence once", () => {
  afterEach(() => vi.unstubAllGlobals());
  const u = (sign_in: unknown) => readUser({ id: "u1", email: "ana@example.com", name: "Ana Example", sign_in });
  it("the row shows path and last sign-in in one line; nulls read never signed in; no answer reads unknown", () => {
    expect(signInLine(u({ path: "iap-workforce", last_at: "2026-12-09T08:00:00Z" }).signIn)).toBe("IAP, workforce pool · 9 Dec 2026");
    expect(signInLine(u({ path: "oidc", last_at: "2026-12-09T08:00:00Z" }).signIn)).toMatch(/^Entra sign-in · /);
    expect(signInLine(u({ path: null, last_at: null }).signIn)).toBe("never signed in");
    expect(signInLine(u(undefined).signIn)).toBe("unknown");
    const html = text(createElement(UserTable, { users: [u({ path: "iap-google", last_at: "2026-12-09T08:00:00Z" }), u({ path: null, last_at: null })], searched: false, onOpen: () => undefined }));
    expect(html).toContain("IAP, Google account · 9 Dec 2026");
    expect(html).toContain("never signed in");
  });
  it("the cut-off sentence comes from the session answer and shows exactly once", async () => {
    const cutoff = "People sign in through IAP: removing someone from IAP's access list refuses their very next request.";
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { signedIn: true, signInCutoff: cutoff })));
    expect(await readSignInCutoff()).toBe(cutoff);
    expect(text(createElement(CutoffLine, { text: cutoff })).split(cutoff)).toHaveLength(2);
    expect(renderToStaticMarkup(createElement(CutoffLine, { text: null }))).toBe("");
    expect(src("components/access/users.tsx").match(/<CutoffLine /g)).toHaveLength(1);
  });
});

describe("W-access-ui-09 / W-access-ui-16: the runs page on the merged answers", () => {
  it("list rows carry duration and cost; a null cost reads unknown, never $0", () => {
    const list = runListOf({ runs: [{ run_id: "r1", ms: 3400, cost: null }, { run_id: "r2", ms: 1000, cost: 0.0123 }], scoped: false });
    expect(runFiguresLine(list.runs[0])).toBe("3.4s · cost unknown");
    expect(runFiguresLine(list.runs[0])).not.toContain("$0");
    expect(runFiguresLine(list.runs[1])).toMatch(/^1\.0s · \$0\.01/);
    expect(runFiguresLine({ ms: null as unknown as number, cost: undefined })).toBe("duration unknown · cost unknown");
  });
  it("a reader's cut reads None you can see; a list without rows is an answer the console cannot read", () => {
    expect(runsEmptyLine(runListOf({ runs: [], scoped: true }), false)).toBe("None you can see.");
    expect(runsEmptyLine(runListOf({ runs: [] }), false)).toBe("No runs recorded yet.");
    expect(() => runListOf({ items: [] })).toThrow("GET /api/runs answered without its runs list");
  });
  it("a 501 is not available with the status, and ?id= still opens that run's record (the deep link others use)", () => {
    const runs = src("components/runs.tsx");
    expect(runs).toContain("<UnavailableBlock");
    expect(runs).toContain('params.get("id")');
  });
  it("W-access-ui-27: the auditor is offered no native run opener on /runs", () => {
    const runs = src("components/runs.tsx");
    expect(runs).not.toContain("Start a run from an agent");
    expect(runs).not.toContain("StartRunModal");
  });
});

describe("W-access-ui-10 / W-access-ui-30: Activity on the merged answer", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("the title is Activity, Security events on that view", () => {
    expect(exploreTitle("security")).toBe("Security events");
    expect(exploreTitle("all" as never)).toBe("Activity");
  });
  it("filters read back from the address equal the filters written to it", () => {
    const a = readAddress("kind=model,tool&outcome=refused&q=scan");
    const q = queryOf(a, "all" as never, "24h" as never);
    expect(q.get("outcome")).toBe("refused");
    expect(q.get("q")).toBe("scan");
    expect(q.get("kind")).toBe("model,tool");
    const again = readAddress(a.key);
    expect(queryOf(again, "all" as never, "24h" as never).toString()).toBe(q.toString());
  });
  it("rows of each kind render; a reader's cut reads None you can see", () => {
    for (const kind of ["model", "tool", "control", "approval", "detection", "authz"]) {
      const e = { ...ENTRY, kind, run: kind === "detection" ? null : "run-1", title: `title of ${kind}` };
      const markup = renderToStaticMarkup(createElement("table", null, createElement("tbody", null, createElement(EntryRow, { e, onOpen: () => undefined }))));
      const row = text(createElement("table", null, createElement("tbody", null, createElement(EntryRow, { e, onOpen: () => undefined }))));
      // Each kind says its own word in the row's label and its own title; a row with no run (a detection outside any
      // run) names the audit trail and links nowhere; a run's row links to its entry in the run.
      expect(markup).toMatch(new RegExp(`aria-label="[^"]+: title of ${kind}"`));
      expect(row).toContain(`title of ${kind}`);
      if (kind === "detection") {
        expect(row).toContain("the audit trail");
        expect(markup).not.toContain("/runs?id=");
      } else expect(markup).toContain("/runs?id=run-1");
    }
    expect(emptyLine({ scoped: true })).toBe("None you can see.");
    expect(emptyLine({ scoped: false })).toBe("Nothing recorded matches these filters.");
  });
  it("a 501 is not available with its status; an answer without entries is a fault, not an empty page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(501, { error: "not built", request_id: "x" })));
    await expect(readPage(new URLSearchParams("limit=50"), null)).rejects.toMatchObject({ status: 501, unavailable: true });
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { rows: [] })));
    await expect(readPage(new URLSearchParams("limit=51"), null)).rejects.toThrow("GET /api/explore answered without its entries list");
  });
  it("a call row's null cost reads unknown in its modal", () => {
    expect(text(createElement(EntryDetail, { e: ENTRY }))).toContain("Cost unknown");
  });
});
