import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AppliesView, isAttached, spendRows, type RunFacts } from "@/components/run-limits";
import { boundScope, noOwnBound, ownBound, runBoundsOf, type BoundsRead } from "@/lib/run-bounds";

/** Deck item 6: the run page says every bound that applies, and "no limit" only when it was read and there is none. */

const ANSWER = {
  run: "r-1",
  as_of: "2026-12-23T10:00:00Z",
  ended: null,
  policy_changed: false,
  guardian: { at: "2026-12-23T09:59:55Z", recent: true },
  acted: [],
  bounds: [
    { key: "guardian:cost_per_run_usd", source: "guardian", scope_kind: "run", scope_ref: "r-1", metric: "cost_usd", tool: "", amount: 2, window: "run", used: 1.9, raised_to: null, action: "stop", state: "near", counts: "" },
    { key: "policy:cost_per_day_usd", source: "policy", scope_kind: "workload", scope_ref: "sast", metric: "cost_usd", tool: "", amount: 5, window: "day", used: 6, raised_to: 8, action: "hold", state: "near", counts: "" },
    { key: "limit:l1", source: "limits", scope_kind: "deployment", scope_ref: "", metric: "tokens", tool: "", amount: 1000000, window: "month", used: null, raised_to: null, action: "refuse", state: "unknown", counts: "calls with no known cost" },
    { key: "limit:l2", source: "limits", scope_kind: "workload", scope_ref: "sast", metric: "tool_calls", tool: "jira.*", amount: 9, window: "day", used: 9, raised_to: null, action: "refuse", state: "reached", counts: "" },
    { key: "cap:silence", source: "deployment", scope_kind: "run", scope_ref: "r-1", metric: "silence_s", tool: "", amount: 300, window: "silence", used: 4, raised_to: null, action: "close", state: "within", counts: "" },
  ],
};
const read = (over: object = {}): BoundsRead => ({ state: "read", bounds: runBoundsOf({ ...ANSWER, ...over }) });
const FACTS: RunFacts = { spec: null, specDigest: "", spent: { tokens: 1200, cost_usd: 1.9, tool_calls: 3, wall_clock_s: 9 }, visits: {}, provider: "", model: "", dataClass: "", startedAt: "", finishedAt: "" };
const ATTACHED = { nodes: [{ id: "agent", harness: "attached" }], policy: {} };
const rowsOf = (r: BoundsRead | null) => Object.fromEntries(spendRows(ATTACHED, FACTS, [], 1.9, null, true, null, undefined, r).map((x) => [x.key, x]));
const text = (r: BoundsRead) => renderToStaticMarkup(createElement(AppliesView, { read: r })).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("the spend rows of an external agent's run", () => {
  it("draw the run's own limit as the ceiling and name shared ones; the engine's 200-call default is not claimed", () => {
    expect(isAttached(ATTACHED)).toBe(true);
    const rows = rowsOf(read());
    expect([rows.cost_usd.ceiling, rows.cost_usd.ceilingText]).toEqual([2, "$2.00"]);
    expect([rows.tokens.ceiling, rows.tokens.ceilingText]).toEqual([null, "1 shared limit applies"]);
    expect([rows.tool_calls.ceiling, rows.tool_calls.ceilingText]).toEqual([null, "1 limit on single tools"]);
  });
  it("never say there is no limit while that is not known", () => {
    expect(rowsOf({ state: "reading" }).cost_usd.ceilingText).toBe("reading its limits…");
    expect(rowsOf({ state: "failed", why: "503" }).cost_usd.ceilingText).toBe("limits not read");
    expect(rowsOf(read({ bounds: [] })).cost_usd.ceilingText).toBe("no limit set");
  });
  it("a native run keeps its definition's ceiling, or a tighter one set elsewhere", () => {
    const native = { nodes: [{ id: "a", harness: "delegate" }], policy: { budget: { cost_usd: 10 } } };
    const cost = (r: BoundsRead | null) => spendRows(native, FACTS, [], 1.9, null, true, null, undefined, r).find((x) => x.key === "cost_usd")!.ceiling;
    expect(cost(null)).toBe(10);
    expect(cost(read())).toBe(2);
    expect(spendRows(native, FACTS, [], 1.9, null).find((x) => x.key === "tool_calls")!.ceiling).toBe(200);
  });
});

describe("the list of limits that apply", () => {
  it("says for each what is used, the most, whose it is, what happens and where it is set", () => {
    const out = text(read());
    expect(out).toContain("Cost Near $1.90 of $2.00 This run · then the run is stopped · Guardian");
    expect(out).toContain("$6.00 of $5.00 a day, raised to $8.00 All runs of this agent · then waits for a person · Agent's policy");
    expect(out).toContain("Tokens not known: calls with no known cost of 1,000,000 a month Everything on Saros");
    expect(out).toContain("Tool calls · jira.* Reached 9 of 9 a day");
    expect(out).toContain("Silence from the agent 4 s of 5 min This run · then the run is closed · Deployment setting");
  });
  it("a failed read says so, and an empty one says none is set", () => {
    expect(text({ state: "failed", why: "HTTP 503" })).toContain("could not be read: HTTP 503");
    expect(text(read({ bounds: [] }))).toContain("No limit is set that applies to this run.");
    expect(() => runBoundsOf({ limits: [] })).toThrow();
  });
  it("says when the figures are not of the run's time, and when the guardian is not watching", () => {
    const out = text(read({ ended: "2026-12-20T00:00:00Z", policy_changed: true, guardian: { at: null, recent: false } }));
    expect(out).toContain("Shared limits show today's figures.");
    expect(out).toContain("policy changed after this run opened");
    expect(out).toContain("The guardian is not watching now");
  });
  it("tells a run's own limit from its parent's", () => {
    const b = { ...runBoundsOf(ANSWER).bounds[2], scopeKind: "run", scopeRef: "r-0", window: "run" };
    expect(boundScope(b, "r-1")).toBe("Run r-0 and its sub-runs");
    expect(boundScope({ ...b, scopeRef: "r-1" }, "r-1")).toBe("This run and its sub-runs");
  });
  it("a tool's own limit is not the run's ceiling, and is never answered with 'no limit set'", () => {
    const r = runBoundsOf(ANSWER);
    expect(ownBound(r, "tool_calls")).toBeNull();
    expect(noOwnBound({ state: "read", bounds: r }, "tool_calls")).toBe("1 limit on single tools");
    expect(noOwnBound({ state: "read", bounds: r }, "steps")).toBe("no limit set");
  });
  it("a child of a run that used its limit up shows what the tree used, never its own 0 as if all were left", () => {
    const limit = { key: "limit:p", source: "limits", scope_kind: "run", scope_ref: "parent", metric: "tokens", tool: "", amount: 100, window: "run", used: 1500, raised_to: null, action: "refuse", state: "reached", counts: "" };
    const child = { ...FACTS, spent: { tokens: 0, cost_usd: 0, tool_calls: 0 } };
    const row = spendRows(ATTACHED, child, [], 0, null, true, null, undefined, read({ bounds: [limit] })).find((x) => x.key === "tokens")!;
    expect([row.used, row.usedText, row.ceilingText]).toEqual([1500, "1,500 in its run tree", "100"]);
    const alone = spendRows(ATTACHED, { ...child, spent: { tokens: 40 } }, [], 0, null, true, null, undefined, read({ bounds: [{ ...limit, used: 40 }] })).find((x) => x.key === "tokens")!;
    expect(alone.usedText).toBe("40");
  });
});
