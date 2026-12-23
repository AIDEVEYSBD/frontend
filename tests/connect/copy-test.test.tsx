/** Copy and Test on the Connect page: what it opens on, who may make a block, what a new place changes, and never a green without proof. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }) }));
vi.mock("@/components/kit/Dialog", async (orig) => ({ ...(await orig<object>()), Dialog: ({ children }: { children: ReactNode }) => h("div", null, children) }));

import { blockedBy } from "@/components/connect/app-page";
import { ConnectBody } from "@/components/connect/connect";
import { BlockOnce } from "@/components/connect/copy";
import { CheckChip } from "@/components/connect/parts";
import { CommandView, Outcome, testedOf, toneOf } from "@/components/connect/test-card";
import { pageWords } from "@/components/connect/state";
import { ToastProvider } from "@/components/kit/Toast";
import type { ConnectPage, TestResult } from "@/lib/api/connect";
import { hideKey, linesToChange, makeBlock, saveBlock, type BlockLine, type BlockView, type MadeBlock } from "@/lib/api/connect-block";

const KEY = "afatt_THE-REAL_ONE";
const TEXT = `# One: its connection to Saros. SECRET: it holds the key.\n\nX_ENDPOINT=http://in.svc\nX_KEY=${KEY}\n`;
const who = { role: "ABB's DevOps", people: [], link: null };
const line = (name: string, from: string, value: string | null, more: Partial<BlockLine> = {}): BlockLine => ({ name, from, value, said: "", required: true, unset: null, who: null, fill: false, ...more });
const block = (over: Partial<BlockView> = {}): BlockView => ({
  placement: "cluster", placement_at: "2026-12-20T00:00:00Z", placement_by: "a@example.com",
  lines: [line("X_ENDPOINT", "endpoint", "http://in.svc"), line("X_AGENT", "agent", "one"), line("X_KEY", "key", null)],
  missing: [], complete: true, changed: [], file_name: "saros-one.env", note: null, key_at: null, last_made: null, ...over,
});
const page = (b: BlockView | null, over: Partial<ConnectPage> = {}): ConnectPage => ({
  app: { ref: "one", id: "one", name: "One", sort: "agent", kind: "Agent", retired: false }, via: "team",
  may: { key: true, secret: true, first_secret: true, test: true, env: true, team: false, block: true, placement: true, line: false },
  block: b, placement: b?.placement ?? null, last_connection: null, values: [],
  addresses: { cluster: { address: "http://in.svc", note: "" }, outside: { address: null, note: "" } },
  env_file: "saros-one.env", own_side: [], models: { allowed: [], default: null }, granted: { tools: [], datasets: [], stores: [] }, keys: [],
  signin: null, signin_unread: false, access_admins: { role: "Access admin" }, approval: null, owed: [],
  standing: { state: "ready", stops: 0, last_at: null, key_unused: false }, notices: [], channels: { on: [], says: "" }, ...over,
});
const WORKS = { id: "k1", prefix: "afatt_abc", state: "live" as const, created_at: null, created_by: null, expires_at: null, last_used_at: null };
const el = (e: ReactElement) => renderToStaticMarkup(h(ToastProvider, null, e));
const draw = (p: ConnectPage) => el(h(ConnectBody, { page: p, onChanged: () => {} }));
const button = (html: string, words: string) => html.match(new RegExp(`<button[^>]*>${words}<`))?.[0] ?? "";
const result = (over: Partial<TestResult> = {}): TestResult => ({ ok: false, green: false, waiting: false, said: "S.", fix: "F.", who: { role: "The app's team" }, saros: true, app: false, checks: [], not_tested: "", ...over });

afterEach(() => vi.unstubAllGlobals());

describe("the page", () => {
  it("opens on Copy, then Test, with everything else closed under Details", () => {
    const html = draw(page(block()));
    const at = [html.indexOf("data-copy"), html.indexOf("data-test-card"), html.indexOf(">Details<")];
    expect(at.every((n) => n > 0) && at[0] < at[1] && at[1] < at[2]).toBe(true);
    for (const gone of ["What it needs", ">Values<", "What changed", "Subagents"]) expect(html).not.toContain(gone);
    expect(html).toContain('aria-expanded="false" aria-label="Show details"');
  });
  it("an app that holds no key has no block, and its details stand open", () => {
    const html = draw(page(null, { keys: null }));
    expect(html).not.toContain("data-copy");
    expect(html).toContain(">Values<");
    expect(html.match(/data-test-card/g)).toHaveLength(1);
  });
  it("the team stands under Details, for an admin who may read it", () => {
    const at = (b: BlockView | null) => el(h(ConnectBody, { page: page(b), onChanged: () => {}, more: h("i", { "data-team": "one" }) }));
    expect(at(block())).not.toContain("data-team");
    expect(at(null)).toContain("data-team");
  });
  it("has one primary button: make the block first, Test once there is one", () => {
    const [first, then] = [draw(page(block())), draw(page(block({ last_made: { at: "2026-12-21T00:00:00Z", by: "a" } }), { keys: [WORKS] }))];
    for (const html of [first, then]) expect(html.match(/data-v="primary"/g)).toHaveLength(1);
    expect(button(first, "Make the connection file")).toContain('data-v="primary"');
    expect(button(then, "Test")).toContain('data-v="primary"');
  });
  it("says a new block replaces a key only when one works", () => {
    expect(draw(page(block(), { keys: [{ ...WORKS, state: "revoked" }] }))).toContain("Make the connection file");
    expect(draw(page(block(), { keys: [WORKS] }))).toContain("Make a new connection file");
  });
  it("shows the names the app reads, and says of the key only that it comes with the block", () => {
    const html = draw(page(block()));
    for (const n of ["X_ENDPOINT", "http://in.svc", "X_AGENT", "X_KEY", "A new key, shown once"]) expect(html).toContain(n);
  });
  it("who may not make one gets no button, and is told who can", () => {
    const html = draw(page(block(), { may: { ...page(null).may, block: false, placement: false } }));
    expect(button(html, "Make the connection file")).toBe("");
    expect(html).not.toContain("Change where it runs");
    expect(html).toContain("its owner or a platform admin can make the connection file");
  });
});

describe("where it runs", () => {
  const unset = block({ placement: null, placement_at: null, lines: [line("X_ENDPOINT", "endpoint", null, { unset: "First choose where the app runs.", who })], missing: [{ name: "X_ENDPOINT", said: "", who }], complete: false });
  it("is asked when nobody said, never guessed, and no block is made before", () => {
    const html = draw(page(unset));
    expect(html).toContain("Where does it run?");
    expect(html).not.toContain('aria-checked="true"');
    expect(button(html, "Make the connection file")).toContain("disabled");
  });
  const moved = { placement: "elsewhere" as const, placement_at: "2026-12-22T00:00:00Z", changed: [{ name: "X_ENDPOINT", value: "https://out", was: "http://in.svc", text: "X_ENDPOINT=https://out" }] };
  it("after a change only the lines that change are shown, and the key stays", () => {
    const html = draw(page(block({ ...moved, last_made: { at: "2026-12-21T00:00:00Z", by: null } })));
    expect(html).toContain("X_ENDPOINT=https://out");
    expect(html).toContain("The key and every other line stay.");
    expect(html.split("Lines that change")[1].split("</ul>")[0]).not.toContain("X_AGENT");
  });
  it("nothing to change in an app that never had a block, or got a newer one", () => {
    expect(linesToChange(page(block(moved)))).toEqual([]);
    expect(linesToChange(page(block({ ...moved, last_made: { at: "2026-12-23T00:00:00Z", by: null } })))).toEqual([]);
  });
});

describe("a line Saros does not know", () => {
  const gap = line("X_STOP", "fixed", null, { unset: "Not known: the service account.", who, fill: true });
  const b = block({ lines: [...block().lines, gap], missing: [{ name: "X_STOP", said: gap.unset!, who }], complete: false });
  it("says who sets it, and the block is not called complete", () => {
    const html = draw(page(b));
    expect(html).toContain("Not known: the service account.");
    expect(html).toContain("Who sets it: ABB&#x27;s DevOps.");
    expect(html).toContain("Not complete");
    expect(html).toContain("Make the connection file, not complete");
  });
  it("only a platform admin gets the button to fill it in", () => {
    expect(draw(page(b))).not.toContain("Fill in X_STOP");
    expect(draw(page(b, { may: { ...page(null).may, line: true } }))).toContain("Fill in X_STOP");
  });
  it("the shown block says it too", () => {
    const made: MadeBlock = { text: TEXT, file_name: "f", key_id: "k", once: true, complete: false, missing: b.missing, old_stops_at: null, replaced: 0 };
    const html = el(h(BlockOnce, { made, keyNames: ["X_KEY"], onClose: () => {} }));
    expect(html).toContain("It isn&#x27;t complete");
    expect(html).toContain("X_STOP");
  });
});

describe("the block's text", () => {
  const made: MadeBlock = { text: TEXT, file_name: "saros-one.env", key_id: "k", once: true, complete: true, missing: [], old_stops_at: "2026-12-24T00:00:00Z", replaced: 1 };
  it("is shown once with Copy and Download, its key out of the page until Show", () => {
    const html = el(h(BlockOnce, { made, keyNames: ["X_KEY"], onClose: () => {} }));
    expect(html).not.toContain(KEY);
    expect(html).toContain("X_ENDPOINT=http://in.svc");
    for (const b of ["Copy", "Download", "Show the key"]) expect(button(html, b), b).not.toBe("");
    expect(html).toContain("The old key works until");
    // The script takes the file, so Download is the button to press.
    const look = (b: string) => /data-v="([a-z-]+)"/.exec(button(html, b))?.[1];
    expect([look("Copy"), look("Download")]).toEqual(["secondary", "primary"]);
  });
  it("names the tool's own script, and says so when the old key has stopped", () => {
    const html = el(h(BlockOnce, { made: { ...made, script: "./example.sh", old_stops_at: null }, keyNames: ["X_KEY"], onClose: () => {} }));
    expect(html).toContain("./example.sh connect saros-one.env");
    expect(html).not.toContain("restart the app");
    expect(html).toContain("The old key has stopped.");
    expect(html).not.toContain("works until");
  });
  it("hides a key whatever the line is called", () => {
    expect(hideKey(TEXT, ["X_KEY"])).not.toContain("REAL");
    expect(hideKey(TEXT, [])).not.toContain("REAL");
  });
  it("is asked for in a POST nothing caches, with no key in the address, and is written nowhere", async () => {
    const put = vi.fn();
    const store = { getItem: () => null, setItem: put };
    vi.stubGlobal("localStorage", store);
    vi.stubGlobal("sessionStorage", store);
    const log = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const asked: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => (asked.push({ url: String(url), init }), new Response(JSON.stringify(made), { status: 201, headers: { "content-type": "application/json" } }))));
    expect((await makeBlock("one", "now")).text).toBe(TEXT);
    const links: string[] = [];
    const a = { href: "", download: "", click: () => links.push(a.href), remove: () => {} };
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("document", { createElement: () => a, body: { append: () => {} } });
    saveBlock(TEXT, "saros-one.env");
    expect(asked).toHaveLength(1);
    expect(asked[0].url).toMatch(/\/api\/connect\/apps\/one\/block$/);
    expect(asked[0].init).toMatchObject({ method: "POST", cache: "no-store" });
    expect(links[0]).toMatch(/^blob:/);
    expect(put).not.toHaveBeenCalled();
    for (const l of log) expect(l).not.toHaveBeenCalled();
    for (const f of ["components/connect/copy.tsx", "lib/api/connect-block.ts", "components/connect/connect.tsx"])
      expect(readFileSync(join(__dirname, "../..", f), "utf8"), f).not.toMatch(/localStorage|sessionStorage|console\.|history\.|caches\./);
  });
});

describe("Test", () => {
  it("is green only when the service says green", () => {
    expect(toneOf(result({ green: true, saros: true, app: true })).tone).toBe("ok");
    for (const half of [{ saros: true, app: false }, { saros: false, app: true }, { saros: true, app: true }, { waiting: true, saros: false, app: true }]) expect(toneOf(result(half)).tone).not.toBe("ok");
  });
  it("an earlier green is dropped with a new key or another place", () => {
    const before = testedOf(page(block(), { keys: [WORKS] }));
    expect(testedOf(page(block(), { keys: [WORKS] }))).toBe(before);
    expect(testedOf(page(block(), { keys: [{ ...WORKS, id: "k2" }, { ...WORKS, state: "overlap" }] }))).not.toBe(before);
    expect(testedOf(page(block({ placement: "elsewhere" }), { keys: [WORKS] }))).not.toBe(before);
  });
  it("an outcome from before an approval is dropped, and one that was not green by a newer call too", () => {
    const p = page(block(), { keys: [WORKS], last_connection: { at: "2026-12-23T01:00:00Z", how: "call" } });
    const later = { ...p, last_connection: { at: "2026-12-23T02:00:00Z", how: "call" as const } };
    const approval = { state: "approved" as const, since: null, approvers: null };
    expect(testedOf({ ...p, approval })).not.toBe(testedOf({ ...p, approval: { ...approval, state: "awaiting" } }));
    expect(testedOf(later, false)).not.toBe(testedOf(p, false));
    expect(testedOf(later, true)).toBe(testedOf(p, true));
  });
  it("a refused key is a fault of the app's side: red, Saros is ready, and when the app last came", () => {
    const got = result({ fault: true, app: true, last_connection: { at: "2026-12-23T01:00:00Z", how: "call" }, said: "Saros refused 1 call." });
    expect(toneOf(got)).toEqual({ tone: "err", word: "Fix this" });
    expect(toneOf({ ...got, app: false }).tone).toBe("err");
    const html = el(h(Outcome, { got }));
    expect(html).toContain("Saros: ready. The app: last came with its current key");
    expect(html).not.toContain("not ready");
  });
  it("calls with a key nobody knows are said beside a green, not folded away", () => {
    const html = el(h(Outcome, { got: result({ green: true, app: true, checks: [{ id: "refused_unknown", label: "x", state: "warn", said: "Saros refused calls with a key it doesn't know.", fix: null, who: null }] }) }));
    expect(html).toContain('data-note="refused_unknown"');
  });
  it("screening's own word is on its chip", () => expect(el(h(CheckChip, { state: "not known", word: "off" }))).toContain(">off<"));
  it("before there is a block, says to make it first; the command never says it gives the button's answer", () => {
    expect(draw(page(block()))).toContain("Make the connection file first.");
    expect(el(h(CommandView, { one: { command: "x", uses: null, missing: [] } }))).not.toContain("same answer");
  });
  it("the details never say not connected of an app whose Test is green", () => {
    const before = page(block(), { keys: [WORKS] });
    expect(pageWords(before)?.word).toBe("Not connected");
    expect(pageWords({ ...before, last_connection: { at: "2026-12-23T01:00:00Z", how: "check" } })).toMatchObject({ tone: "ok", word: "Connected" });
  });
  it("a moved app is not connected until it comes from its new place", () => {
    const came = { at: "2026-12-23T01:00:00Z", how: "check" as const };
    const p = page(block(), { keys: [WORKS], last_connection: came });
    const moved = "2026-12-23T02:00:00Z";
    expect(pageWords({ ...p, standing: { ...p.standing, moved } })).toMatchObject({ tone: "neutral", word: "Not connected yet" });
    expect(pageWords({ ...p, standing: { ...p.standing, state: "working", last_at: came.at, moved } })).toMatchObject({ tone: "neutral", word: "Not connected yet" });
    expect(pageWords({ ...p, standing: { ...p.standing, state: "working", last_at: came.at } })?.word).toBe("Connected and working");
  });
  it("a missing half is grey and named; a fault is not grey", () => {
    expect(toneOf(result())).toEqual({ tone: "neutral", word: "Not connected yet" });
    expect(toneOf(result({ saros: false })).tone).toBe("err");
    const html = el(h(Outcome, { got: result() }));
    expect(html).toContain("Saros: ready. The app: hasn&#x27;t come with its current key.");
  });
  it("gives one thing to fix and who does it; the rest is behind a button", () => {
    const check = (id: string, said: string, state: "fail" | "ok" = "fail") => ({ id, label: id, state, said, fix: `Fix ${id}.`, who: null });
    const html = el(h(Outcome, { got: result({ said: "It is blocked.", fix: "Unblock it.", who: { role: "Platform admin", people: ["Ana"] }, saros: false, checks: [check("blocked", "It is blocked."), check("model", "No model.")] }) }));
    expect(html.match(/data-one-fix/g)).toHaveLength(1);
    expect(html).toContain("Who does it: Platform admin: Ana");
    expect(html).not.toContain("No model.");
    expect(html).toContain("Show all 2 checks");
  });
  it("keeps the words for an app that waits", () => {
    expect(el(h(Outcome, { got: result({ waiting: true, said: "Connected. Waiting for approval by a platform or governance admin.", app: true, saros: false }) }))).toContain("Connected. Waiting for approval by a platform or governance admin.");
  });
  it("screening that is off is said in grey, and one that fails stays a warning", () => {
    const at = (state: "not known" | "warn", said: string) => el(h(Outcome, { got: result({ green: true, app: true, checks: [{ id: "screening", label: "Screening", state, said, fix: null, who: null }] }) })).split('data-note="screening"')[1].split("</p>")[0];
    expect(at("not known", "Content screening is not configured in this environment.")).toContain("Content screening is not configured in this environment.");
    expect(at("not known", "Content screening is not configured in this environment.")).not.toContain("look at this");
    expect(at("warn", "It fails.")).toContain("look at this");
  });
  it("one command, or who sets what it still needs", () => {
    expect(el(h(CommandView, { one: { command: "python - <<'PY'\nx\nPY", uses: "Python alone.", missing: [] } }))).toContain("Python alone.");
    const none = el(h(CommandView, { one: { command: null, uses: null, missing: [{ name: "NS", said: "Not known: the namespace.", who }] } }));
    expect(none).toContain("Who sets it: ABB&#x27;s DevOps.");
    expect(none).not.toContain("Copy The command");
  });
});

it("who blocked it: the name, and the email only without one", () => {
  const b = { by: "ana@example.com", at: null, reason: "" };
  expect(blockedBy({ ...b, by_name: "Ana Rao" })).toBe("Ana Rao");
  expect(blockedBy({ ...b, by_name: "" })).toBe("ana@example.com");
  expect(blockedBy(b)).toBe("ana@example.com");
});
