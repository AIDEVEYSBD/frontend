import { describe, expect, it } from "vitest";
import { NO_FILTERS, agentOptions, countLine, narrowed, runListPath, runTotalsOf, withPage } from "@/lib/run-list";
import { runListOf } from "@/components/runs";

/** Deck item 3, the run inventory: every filter is the service's, the counts are the service's, and a later page is added once. */

const TOTALS = { runs: 512, states: { running: 3, done: 480, failed: 29 }, shadows: 2, agents: [{ id: "sast", name: "SAST", runs: 500 }, { id: "x-1", name: "Helper", runs: 7 }, { id: "x-2", name: "Helper", runs: 5 }] };

describe("the run list's address", () => {
  it("asks the first page for its totals and sends every filter to the service", () => {
    expect(runListPath(NO_FILTERS)).toBe("/api/runs?totals=true");
    const f = { q: " a&b ", agent: "sast", state: "failed", scope: "mine" as const, hideShadows: true };
    const asked = new URLSearchParams(runListPath(f).split("?")[1]);
    expect(Object.fromEntries(asked)).toEqual({ scope: "mine", q: "a&b", agent: "sast", state: "failed", shadows: "without", totals: "true" });
  });
  it("a later page carries the same filters and the cursor, and asks for no totals", () => {
    const asked = new URLSearchParams(runListPath({ ...NO_FILTERS, state: "done" }, "CUR").split("?")[1]);
    expect(Object.fromEntries(asked)).toEqual({ state: "done", cursor: "CUR" });
  });
  it("knows when something narrows the list", () => {
    expect(narrowed(NO_FILTERS)).toBe(false);
    expect(narrowed({ ...NO_FILTERS, scope: "all", q: "  " })).toBe(false);
    expect(narrowed({ ...NO_FILTERS, agent: "sast" })).toBe(true);
  });
});

describe("what the page says about how many there are", () => {
  const totals = runTotalsOf({ totals: TOTALS })!;
  it("the total is the service's, with what is loaded beside it", () => {
    expect(countLine(200, totals, true)).toBe("512 runs · 200 shown");
    expect(countLine(512, totals, false)).toBe("512 runs");
    expect(countLine(1, { ...totals, runs: 1 }, false)).toBe("1 run");
  });
  it("without a total it claims only what is loaded", () => {
    expect(runTotalsOf({ runs: [] })).toBeNull();
    expect(countLine(200, null, true)).toBe("200 runs loaded, more on record");
    expect(countLine(3, null, false)).toBe("3 runs");
  });
  it("the agent picker lists the agents with runs, tells namesakes apart and keeps a picked one with none left", () => {
    expect(agentOptions(totals, "").map((o) => o.label)).toEqual(["Every agent", "SAST (500)", "Helper · x-1 (7)", "Helper · x-2 (5)"]);
    expect(agentOptions(totals, "gone").at(-1)).toEqual({ value: "gone", label: "gone (0)" });
  });
});

describe("pages", () => {
  it("a run already held is not listed twice", () => {
    expect(withPage([{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }]).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
  it("the answer's cursor and totals are read; the last page has no cursor", () => {
    expect(runListOf({ runs: [], next: "CUR", totals: TOTALS })).toMatchObject({ next: "CUR", totals: { runs: 512 } });
    expect(runListOf({ runs: [], next: null })).toMatchObject({ next: null, totals: null });
  });
});
