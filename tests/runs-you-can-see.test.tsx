import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

/** Somebody who sees only their own runs is never told there were none; a list of runs behind a number reaches all of them. */
const at = vi.hoisted(() => ({ answers: {} as Record<string, unknown> }));
vi.mock("next/navigation", () => ({ usePathname: () => "/overview", useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ prefetch() {}, push() {}, replace() {} }) }));
vi.mock("@/components/shell/resource", async (real) => ({
  ...(await real<Record<string, unknown>>()),
  useResource: (path: string | null, read?: (b: unknown) => unknown) => {
    const body = path ? at.answers[path.split("?")[0]] : undefined;
    return { status: body ? "ready" : "loading", data: body && read ? read(body) : body, error: null, scoped: null, at: Date.now(), refresh() {}, reload() {} };
  },
}));

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/&#x27;/g, "'");
const own_only = { said: "You can see only the runs you started. The Auditor role sees every run.", who: { role: "Access admin", people: [] } };
const FALSE = /No agent has run|has not run yet|No runs yet|No runs in|[Nn]othing in flight|Nothing is waiting/;
const estate = (more: object) => ({
  window: "7d", since: null, until: "2026-12-23T04:30:00Z", basis: "", not_included: [], scoped: false, test_apps: { shown: false, count: 0, ids: [] },
  runs: { total: 0, by_state: {} }, latency: null, spend: { cost_usd: 0, calls: 0, unpriced_calls: 0, unpriced_models: [], tokens_in: 0, tokens_out: 0 },
  trend: { unit: "day", size_s: 86400, from: "2026-12-16T18:30:00Z", refused: [], starts: [], runs: [], failed: [], cost_usd: [] }, rank: { agents: [], people: [], tools: [], models: [], refusals: [] },
  refusals: { total: 0, runs: 0, by_control: [], by_agent: [] }, firings: { total: 0, by_control: [] }, gates: { opened: 0, answered: 0 }, now: { running: 0, waiting: 0, last_run_at: null, at_gate: 0 }, ...more,
});
beforeEach(() => void (at.answers = {}));

describe("somebody who sees only their own runs", () => {
  for (const page of ["Overview", "Dashboards"] as const)
    it(`${page} says so, and nothing false`, async () => {
      const mod = (await import(page === "Overview" ? "@/components/overview" : "@/components/dashboards")) as unknown as Record<string, () => null>;
      const draw = () => text(renderToStaticMarkup(createElement(mod[`${page}View`])));
      at.answers = { "/api/estate": estate({ own_only }) };
      expect(draw()).toContain("None of the runs you can see. There may be others.");
      expect(draw()).not.toMatch(FALSE);
      at.answers = { "/api/estate": estate({}) };
      expect(draw()).toMatch(FALSE);
    }, 30_000); // a whole page is compiled on its first import
  it("an app's Runs tab leaves it to the line above", async () => {
    const { RunRows } = await import("@/components/connect/records");
    const draw = (own: unknown) => text(renderToStaticMarkup(createElement(RunRows, { rows: [], narrowed: false, own: own as never, onOpen() {} })));
    expect(draw(own_only)).toBe("");
    expect(draw(null)).toContain("This app has not run yet.");
  });
  it("the Control room's Estate never draws a 0 for runs they can't see", async () => {
    const { WorkloadRows, WorkloadFiguresBody, roomWorkloadsOf } = await import("@/components/security/room-workloads");
    const zero = { runs: 0, calls: 0, cost: 0, unpricedCalls: 0, denials: 0, kills: 0, findings: { total: 0, by_family: {} }, gatesAsked: 0 };
    const of = (more: object, figures = zero) => roomWorkloadsOf({ workloads: [{ id: "bulk", kind: "agent", name: "Bulk", state: "approved", deployed: true, active: 0, pending: 0, askedWaiting: 0, byWindow: { "7d": figures }, ...more }] })!;
    const draw = (w: ReturnType<typeof of>) => [createElement(WorkloadRows, { workloads: w, win: "7d", onOpen() {} }), createElement(WorkloadFiguresBody, { w: w[0], win: "7d" })].map((x) => text(renderToStaticMarkup(x)));
    for (const said of draw(of({ runs_hidden: true }))) {
      expect(said).toContain("You can't see its runs");
      expect(said).not.toMatch(/\d|\$/);
    }
    const [row, modal] = draw(of({ runs_hidden: true }, { ...zero, runs: 2, calls: 3, cost: 0.5 }));
    expect(row).toContain("2 runs you can see");
    expect(modal).toContain("Runs you can see 2");
    expect(draw(of({}))[0]).toContain("0 runs");
  });
});

describe("the runs behind a number", () => {
  const run = (n: number) => ({ id: `run-${n}`, agent: "a", state: "done", at: "2026-12-23T04:30:00Z", ms: 1, cost: 0, modelCalls: 0 });
  const page = (from: number, k: number, next: string | null) => ({ runs: Array.from({ length: k }, (_, i) => run(from + i)), next, totals: { runs: 520, shadows: 0, by_state: {} } });
  afterEach(() => vi.unstubAllGlobals());

  it("says how many are shown and offers the rest", async () => {
    const { RunsDrill } = await import("@/components/overview-parts");
    at.answers = { "/api/runs": page(0, 200, "C1") };
    const html = text(renderToStaticMarkup(createElement(RunsDrill, { win: "7d", none: "None" } as never)));
    expect(html).toContain("Showing 200 of 520");
    expect(html).toContain("Load more");
  });

  it("loads page after page until every one is there", async () => {
    const { useRuns } = await import("@/components/overview-data");
    at.answers = { "/api/runs": page(0, 200, "C1") };
    const asked: string[] = [];
    class Target { ownerDocument: unknown = null; nodeType = 1; nodeName = "DIV"; tagName = "DIV"; addEventListener() {} removeEventListener() {} }
    const doc = Object.assign(new Target(), { nodeType: 9 });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", Object.assign(new Target(), { document: doc, location: { pathname: "/" }, HTMLIFrameElement: class {} }));
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(new URL(String(url), "http://x").searchParams.get("cursor") ?? "");
      return new Response(JSON.stringify(asked.length === 1 ? page(200, 200, "C2") : page(400, 120, null)), { status: 200, headers: { "content-type": "application/json" } });
    });
    let seen!: ReturnType<typeof useRuns>;
    const root = createRoot(Object.assign(new Target(), { ownerDocument: doc }) as unknown as HTMLElement);
    const Probe = () => ((seen = useRuns({ win: "7d" }, 200)), null);
    act(() => root.render(createElement(Probe)));
    await act(async () => seen.loadMore());
    expect(seen.runs).toHaveLength(400);
    await act(async () => seen.loadMore());
    expect(new Set(seen.runs?.map((r) => r.id)).size).toBe(520);
    expect([asked, seen.next, seen.moreError]).toEqual([["C1", "C2"], null, ""]);
    act(() => root.unmount());
  });
});
