/**
 * The Results page's own part: the address, which run it opens, what it says of a run, and what it says when there is
 * nothing to show or it isn't the reader's. The service's answers are given here, never asked for.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ search: "", answers: {} as Record<string, unknown>, asked: [] as { path: string; pollMs?: number }[], drawn: [] as Record<string, unknown>[] }));
vi.mock("next/navigation", () => ({ usePathname: () => "/outcomes", useSearchParams: () => new URLSearchParams(at.search), useRouter: () => ({ push() {}, replace() {} }) }));
vi.mock("@/components/shell/resource", async (orig) => ({
  ...((await orig()) as object),
  useResource: (path: string | null, _r: unknown, opts: { pollMs?: number } = {}) => {
    if (path) at.asked.push({ path, pollMs: opts.pollMs });
    const a = path ? at.answers[path.split("?")[0]] : undefined;
    const failed = a instanceof Error;
    return { status: a === undefined ? "loading" : failed ? "error" : "ready", data: failed ? undefined : a, error: failed ? a : null, refreshing: false, reload() {} };
  },
}));
vi.mock("@/components/outcomes/layout", () => ({ ResultsLayout: (p: Record<string, unknown>) => (at.drawn.push(p), "LAYOUT") }));
vi.mock("@/components/outcomes/history", () => ({ ResultsHistory: (p: Record<string, unknown>) => (at.drawn.push(p), "HISTORY") }));

import { ApiError } from "@/lib/api/http";
import { placeOf, readRuns, refusalOf, searchOf, whereOf, whereText, type ResultRun, type ResultTool, type RunRecord } from "@/lib/api/results-view";
import { ResultsPage } from "@/components/outcomes/page";
import { aboutText, findingsText, offerOf, openingRun, openingTool, sentText, startedText, stateOf, tookText } from "@/components/outcomes/page-words";
import { dayEnd, dayStart } from "@/components/outcomes/run-picker";

const ref = (id: string, state: ResultRun["state"] = "finished", when = "2026-12-23T14:32:10Z") => ({ id, at: when, state });
const TOOL: ResultTool = { id: "scanner", name: "Scanner", kind: "agent", use_cases: [], test_app: false, retired: null, runs: 3, findings: 7, documents: null, latest_run: ref("r3"), latest_finished: ref("r3"), latest_with_results: ref("r3"), last_result: "2026-12-23T14:58:39Z" };
const RUN: ResultRun = { id: "r3", at: "2026-12-23T14:32:10Z", started: null, ended: null, seconds: 1591, state: "finished", waiting: false, started_by: { kind: "person", name: "Ana Example", email: "", basis: "verified", note: "" }, findings: 7, documents: null, findings_sent: { state: "sent", said: null }, labels: { kind: null, ids: {} } };
const record = (run: Partial<ResultRun> = {}, more: Partial<RunRecord> = {}): RunRecord => ({ tool: TOOL, run: { ...RUN, ...run }, previous: null, next: null, numbers: { state: "none" }, error: { state: "none" }, documents: [], together: [], ...more });
const error = (status: number, text = "No.") => new ApiError({ status, method: "GET", path: "/api/results/run", text, unavailable: false, body: { error: text }, requestId: "r" });
const draw = (search: string, answers: Record<string, unknown>) => {
  Object.assign(at, { search, answers, asked: [], drawn: [] });
  return renderToStaticMarkup(createElement(ResultsPage, { summary: () => "SUMMARY" })).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
};
const tools = (list: ResultTool[], more = {}) => ({ "/api/results/tools": { tools: list, ...more } });
beforeEach(() => void (at.drawn = []));

describe("the address", () => {
  it("holds the tool, the run and the filters, and comes back the same", () => {
    const text = "tool=scanner&run=r3&where=severity%3Ais%3Ahigh&where=detail.url%3Ais%3Ahttps%3A%2F%2Fa.test%2F%3Fx%3D1&q=two+words&from=2026-12-01&tests=true";
    expect(searchOf(placeOf(text))).toBe(text);
    expect(whereOf("detail.url:is:https://a.test")).toEqual({ key: "detail.url", op: "is", value: "https://a.test" });
    expect(whereText({ key: "k", op: "unset", value: "" })).toBe("k:unset:");
  });
  it("searches a tool's runs at the service, together with the state and the days", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => (asked.push(String(url)), new Response(JSON.stringify({ runs: [] }), { headers: { "content-type": "application/json" } })));
    await readRuns({ tool: "scanner", tests: false, q: "24 dec shop", state: "failed" });
    await readRuns({ tool: "scanner", tests: false, q: "" });
    vi.unstubAllGlobals();
    expect(new URL(asked[0], "http://t.test").searchParams.get("q")).toBe("24 dec shop");
    expect(asked[0]).toContain("state=failed");
    expect(asked[1]).not.toContain("q=");
  });
  it("drops a filter that isn't one, and keeps no run in the history", () => {
    expect(placeOf("where=nonsense&where=a:is:b").filters.where).toEqual(["a:is:b"]);
    expect(searchOf({ ...placeOf("tool=t&run=r"), view: "history", past: "r1" })).toBe("tool=t&view=history&past=r1");
    expect(searchOf(placeOf("view=tools&tool=t&q=x"))).toBe("view=tools");
  });
  it("cuts days in the reader's own zone", () => {
    const zone = process.env.TZ;
    process.env.TZ = "Asia/Kolkata";
    expect([dayStart("2026-12-24"), dayEnd("2026-12-24")]).toEqual(["2026-12-23T18:30:00.000Z", "2026-12-24T18:29:59.999Z"]);
    process.env.TZ = zone;
  });
});

describe("which tool and run it opens", () => {
  it("the latest finished run, not a newer one that still goes; without one the latest; without runs all of them", () => {
    expect(openingRun({ ...TOOL, latest_run: ref("r9", "going") })).toBe("r3");
    expect(openingRun({ ...TOOL, latest_run: ref("r9", "going"), latest_finished: null })).toBe("r9");
    expect(openingRun({ ...TOOL, latest_run: null, latest_finished: null })).toBe("all");
    expect(openingRun({ ...TOOL, latest_run: null, latest_finished: null, findings: null })).toBe("");
  });
  it("the first tool with a finished run that is still in use", () => {
    expect(openingTool([{ ...TOOL, id: "a", latest_finished: null }, { ...TOOL, id: "b", retired: "2026-12-01T00:00:00Z" }, { ...TOOL, id: "c" }])?.id).toBe("c");
    expect(openingTool([])).toBeUndefined();
  });
  it("hands the settled run to the layout for a bare address", () => {
    const text = draw("", { ...tools([TOOL]), "/api/results/run": record() });
    expect(text).toContain("LAYOUT");
    expect(at.drawn.at(-1)).toMatchObject({ run: "r3", tests: false });
    expect(text).toContain("23 Dec 2026, 14:32 UTC");
    expect(text).toContain("Ana Example");
  });
  it("reads no single run for All runs", () => {
    draw("tool=scanner&run=all", tools([TOOL]));
    expect(at.drawn.at(-1)).toMatchObject({ run: "all", record: null });
    expect(at.asked.some((a) => a.path.startsWith("/api/results/run"))).toBe(false);
  });
  it("draws the history, and the summary of all tools without asking for results", () => {
    expect(draw("tool=scanner&view=history&past=r1", tools([TOOL]))).toContain("HISTORY");
    expect(at.drawn.at(-1)).toMatchObject({ open: "r1" });
    expect(draw("view=tools", {})).toContain("SUMMARY");
    expect(at.asked).toEqual([]);
  });
});

describe("what it says of a run", () => {
  it("never calls a run clean that sent nothing", () => {
    const none = { findings: null, documents: null, state: "finished" as const, findings_sent: { state: "none" as const, said: null } };
    expect(sentText(none)).toBe("sent no results");
    expect(stateOf(none).tone).toBe("neutral");
    expect(findingsText({ ...none, findings_sent: { state: "zero", said: 0 } })).toBe("0 findings");
    expect(stateOf({ ...none, findings_sent: { state: "zero", said: 0 } }).tone).toBe("ok");
    expect(findingsText({ ...none, findings_sent: { state: "said_only", said: 7 } })).toBe("reported 7 findings, sent none");
    expect(findingsText({ ...none, state: "going" })).toBe("nothing sent yet");
  });
  it("says whose word the starter is", () => {
    expect(startedText(RUN)).toBe("Ana Example");
    expect(startedText({ started_by: { ...RUN.started_by!, basis: "reported" } })).toBe("Ana Example (reported by app)");
    expect(startedText({ started_by: null })).toBe("Starter not reported");
    expect(startedText({ started_by: { kind: "schedule", name: "", email: "", basis: "platform", note: "" } })).toBe("Scheduled");
  });
  it("says what it looked at, and when it wasn't checked to the end", () => {
    const text = draw("tool=scanner&run=r3", { ...tools([TOOL]), "/api/results/run": record({ about: { key: "repository", label: "Repository", value: "https://git.example.test/demo/shop.git" }, checked: { state: "partial", cap: null } }) });
    expect(aboutText({ about: { key: "r", label: "R", value: "https://git.example.test/demo/shop.git" } })).toBe("git.example.test/demo/shop");
    expect(aboutText({ about: { key: "engagement_id", label: "Engagement id", value: "87c9a8b1b08bf28133fd3f0872018681" } })).toBe("Engagement id 87c9a8b1");
    expect(text).toContain("not checked to the end");
    expect(draw("tool=scanner&run=r3", { ...tools([TOOL]), "/api/results/run": record() })).not.toContain("not checked to the end");
  });
  it("says how long it took", () => expect([42, 1591, 7500, null].map((seconds) => tookText({ seconds }))).toEqual(["42 s", "27 min", "2 h 5 min", ""]));
  it("offers the latest run with results beside one without, and beside no other", () => {
    const empty = { ...RUN, id: "r4", findings: null };
    expect(offerOf(TOOL, empty)).toBe("r3");
    expect(offerOf(TOOL, { ...empty, state: "going" })).toBe("");
    expect(offerOf(TOOL, RUN)).toBe("");
  });
  it("shows why it failed, its kind and the run it belongs with", () => {
    const text = draw("tool=scanner&run=r3", { ...tools([TOOL]), "/api/results/run": record({ state: "failed", labels: { kind: "dast", ids: {} } }, { error: { state: "sent", text: "It ended early." }, together: [{ ...ref("r2"), kind: null, by: "scan_id" }] }) });
    for (const word of ["failed", "dast", "It ended early.", "Related run"]) expect(text).toContain(word);
  });
  it("a hidden reason is only named on a run that failed or was stopped", () => {
    const say = (state: ResultRun["state"]) => draw("tool=scanner&run=r3", { ...tools([TOOL]), "/api/results/run": record({ state }, { error: { state: "hidden" } }) });
    expect(say("failed")).toMatch(/see why it failed/);
    expect(say("stopped")).toMatch(/see why it stopped/);
    for (const state of ["finished", "going"] as const) expect(say(state)).not.toContain("see why it");
  });
  it("a run that sent only its first findings says how many, and never that it wasn't checked", () => {
    const say = (run: Partial<ResultRun>) => draw("tool=scanner&run=r3", { ...tools([TOOL]), "/api/results/run": record(run) });
    const capped = say({ findings: 50, checked: { state: "cap", cap: 50 } });
    expect(capped).toContain("only the first 50 were sent");
    expect(capped).not.toContain("not checked to the end");
    expect(say({ findings: 50, findings_sent: { state: "sent", said: 138 }, checked: { state: "not_said", cap: null } })).toContain("only the first 50 were sent");
    expect(say({ findings: 50, findings_sent: { state: "sent", said: 138 }, checked: { state: "partial", cap: null } })).toContain("not checked to the end");
    for (const state of ["failed", "stopped", "going"] as const) expect(say({ state, findings: 50, checked: { state: "cap", cap: 50 } })).not.toContain("the first 50");
    expect(say({ findings: 7, findings_sent: { state: "sent", said: 7 }, checked: { state: "whole", cap: 50 } })).not.toMatch(/the first|to the end/);
  });
  it("a run that goes on says that it refreshes", () => {
    const text = draw("tool=scanner&run=r3", { ...tools([TOOL]), "/api/results/run": record({ state: "going" }) });
    expect(text).toContain("New results show here by themselves.");
    expect(at.asked.filter((a) => a.path.startsWith("/api/results/run")).at(-1)?.pollMs).toBe(5000);
  });
  it("a run that ended is not asked for again and again", () => {
    draw("tool=scanner&run=r3", { ...tools([TOOL]), "/api/results/run": record() });
    expect(at.asked.filter((a) => a.path.startsWith("/api/results/run")).at(-1)?.pollMs).toBeUndefined();
  });
});

describe("what it says when there is nothing to show", () => {
  it("a run that is gone or not theirs: both in one sentence, and nothing is drawn below", () => {
    const text = draw("tool=scanner&run=r1", { ...tools([TOOL]), "/api/results/run": error(404) });
    expect(text).toContain("This run can't be opened It doesn't exist, or it isn't yours to see.");
    expect(text).toContain("Open the latest run");
    expect(text).not.toContain("LAYOUT");
  });
  it("tells no right, gone and failed apart", () => {
    expect([error(403), error(404), error(500), new Error("x")].map(refusalOf)).toEqual(["not_allowed", "gone", "failed", "failed"]);
  });
  it("hidden is said, never none", () => {
    expect(draw("", tools([], { runs_hidden: true }))).toContain("Some may be hidden from you.");
    expect(draw("", tools([]))).toContain("No results yet");
    expect(draw("tool=x", tools([TOOL]))).toContain("This tool can't be opened");
    expect(draw("", tools([{ ...TOOL, runs: null, runs_hidden: true, latest_run: null, latest_finished: null, findings: null }]))).toContain("No run you can see");
  });
  it("a test app says so while test apps are left out", () => {
    expect(draw("tool=demo", tools([TOOL], { test_apps: { shown: false, count: 1, ids: ["demo"] } }))).toContain("Show test apps to open it.");
  });
  it("a failed reading says the service's sentence and offers to try again", () => {
    const text = draw("", { "/api/results/tools": error(500, "The database is busy.") });
    expect(text).toContain("The results could not be read The database is busy.");
    expect(text).toContain("Try again");
  });
});
