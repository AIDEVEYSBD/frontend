import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { costWords } from "@/components/run-agents";
import { SubagentFlow, SubagentTable, screeningWords } from "@/components/run-subagents";
import { agentsNamed, entryIsOf, flowOf, insideRunOf, parentWords, stateWords, type InsideAgent } from "@/lib/subagent-flow";

/** Deck item 5 for external agents: tiles, columns and lines only from what was reported or declared. */

const raw = (name: string | null, spans: [number, number][], over: object = {}) => ({
  name, title: "", purpose: "", declared: false, declared_parent: null, parent: null, parent_basis: "not_reported", visits: 1, spans, spans_truncated: false, state: null, last_outcome: "answered",
  model_calls: 2, tool_calls: 0, refusals: 0, failures: 0, tokens: 30, cost_usd: 0.01, unpriced_calls: 0, findings: 0, screening: { checked: 2, flagged: 0, withheld: 0, blocked: 0, not_screened: 0 }, ...over,
});
const run = (agents: object[], over: object = {}) => insideRunOf({ run: "r", ended: null, declares: true, agents, idle: [], undeclared: [], unknown_parents: [], loops: [], totals: { model_calls: 4, tool_calls: 0, tokens: 60, cost_usd: 0.02, refusals: 0, findings: 0 }, ...over });
const html = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node);

describe("the picture", () => {
  const seen = run([
    raw("discovery", [[0, 10], [12, 14]], { parent: ".", parent_basis: "reported" }),
    raw("sweep", [[5, 8]], { declared: true, title: "Sweep", parent: "discovery", parent_basis: "reported" }),
    raw("judge", [[20, 22]], { declared: true, parent: "sweep", parent_basis: "declared" }),
    raw(null, [[30, 31]]),
  ]);
  it("puts overlapping agents in one column and later ones to the right", () => {
    expect(flowOf(seen).tiles.map((t) => [t.agent.name, t.column, t.row])).toEqual([["discovery", 0, 0], ["sweep", 0, 1], ["judge", 1, 0], [null, 2, 0]]);
  });
  it("an agent at work between another's two spans did not overlap it", () => {
    expect(flowOf(run([raw("a", [[0, 5], [10, 15]]), raw("b", [[6, 9]])])).tiles.map((t) => t.column)).toEqual([0, 1]);
  });
  it("draws a solid line as reported, a dashed one as declared, and none otherwise", () => {
    expect(flowOf(seen).lines).toEqual([{ from: "discovery\n.", to: "sweep\ndiscovery", dashed: false }, { from: "sweep\ndiscovery", to: "judge\n", dashed: true }]);
    const drawn = html(createElement(SubagentFlow, { run: seen, onOpen: () => {} }));
    expect([drawn.match(/data-line="reported"/g)?.length, drawn.match(/data-line="declared"/g)?.length]).toEqual([1, 1]);
  });
  it("invents no tile for a parent never seen, and no line for a loop", () => {
    const odd = run([raw("a", [[0, 1]], { parent: "b", parent_basis: "reported" }), raw("b", [[2, 3]], { parent: "a", parent_basis: "reported" }), raw("lost", [[4, 5]], { parent: "ghost", parent_basis: "reported" })], { loops: ["a", "b"], unknown_parents: ["ghost"] });
    expect(flowOf(odd).lines).toEqual([]);
    expect(flowOf(odd).tiles).toHaveLength(3);
    expect(parentWords(odd.agents[2], odd.unknownParents)).toBe("Started by ghost (not seen in this run)");
  });
  it("one name under two parents is two tiles", () => {
    expect(flowOf(run([raw("x", [[0, 1]], { parent: "a", parent_basis: "reported" }), raw("x", [[2, 3]], { parent: "b", parent_basis: "reported" })])).tiles).toHaveLength(2);
  });
});

describe("each agent once", () => {
  it("a finished step with no parent belongs to the one parent its agent reported", () => {
    const r = run([raw("x", [[0, 1]], { parent: ".", parent_basis: "reported" })]);
    expect(agentsNamed(r)).toBe(1);
    expect(entryIsOf(r.agents[0], r, "x", null)).toBe(true);
    expect(entryIsOf(r.agents[0], r, "x", ".")).toBe(true);
    expect(entryIsOf(r.agents[0], r, "x", "b")).toBe(false);
    expect(entryIsOf(r.agents[0], r, "y", null)).toBe(false);
  });
  it("where it could be either parent's, it is neither's: it stays in its own row, and it is still one agent", () => {
    const r = run([raw("x", [[0, 1]], { parent: "a", parent_basis: "reported" }), raw("x", [[1, 2]], { parent: "b", parent_basis: "reported" }), raw("x", [[2, 3]])]);
    expect(agentsNamed(r)).toBe(1);
    expect(r.agents.map((a) => entryIsOf(a, r, "x", null))).toEqual([false, false, true]);
  });
});

describe("the words", () => {
  it("a state is the agent's report, and the end of the run never makes it finished", () => {
    expect(stateWords({ state: null, lastOutcome: "answered" }, true).text).toBe("Last call answered");
    expect(stateWords({ state: "started", lastOutcome: "answered" }, true).text).toBe("Started, end not reported");
    expect(stateWords({ state: "finished", lastOutcome: null }, false).text).toBe("Finished");
    expect(stateWords({ state: null, lastOutcome: null }, true).text).toBe("State not reported");
  });
  it("a reported parent that differs from the declared one says both", () => {
    const [a] = run([raw("sweep", [[0, 1]], { declared: true, declared_parent: "discovery", parent: "judge", parent_basis: "reported" })]).agents;
    expect(parentWords(a, [])).toBe("Started by judge (declared under discovery)");
  });
  it("an unknown cost is not $0, and unscreened calls are said", () => {
    const [a] = run([raw("x", [[0, 1]], { cost_usd: null, unpriced_calls: 2, screening: { checked: 0, flagged: 0, withheld: 0, blocked: 0, not_screened: 2 } })]).agents;
    expect(costWords(a)).toBe("cost unknown (2 calls with no price)");
    expect(screeningWords(a as InsideAgent)).toBe("2 not screened");
  });
  it("the table and the tiles mark an undeclared agent and name the unlabelled calls", () => {
    for (const view of [SubagentTable, SubagentFlow]) {
      const text = html(createElement(view, { run: run([raw("scan", [[0, 1]]), raw(null, [[2, 3]])]), onOpen: () => {} })).replace(/<[^>]+>/g, " ");
      expect(text).toContain("Undeclared");
      expect(text).toContain("Not labelled");
      expect(text).toContain("Parent not reported");
    }
  });
  it("an answer without its list is no answer", () => expect(() => insideRunOf({})).toThrow());
});
