import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parentsWords } from "@/components/agents-inside";
import { DepthMark, depthOf, depthProblem, depthWords } from "@/components/run-depth";
import { filedByWords } from "@/components/run-findings";
import { SubagentsField, declaredProblem, declaredSent, type DeclaredAgent } from "@/components/subagents-field";
import { subagentsOf } from "@/lib/api/subagents";

describe("the agents inside, on the record", () => {
  it("reads declared, parents and purposes, and an older answer without them as before", () => {
    const a = subagentsOf({ agent: { id: "sast", kind: "attached" }, agents: [{ name: "sweep", source: "reported", declared: true, title: "Sweep", purpose: "Reads", parents: [{ name: "discovery", basis: "reported" }, { name: "plan", basis: "declared" }] }, { name: "old", source: "reported" }], totals: {} });
    expect(parentsWords(a.agents[0])).toBe("Under discovery, plan (declared)");
    expect(a.agents[1].declared).toBeUndefined();
    expect(parentsWords(a.agents[1])).toBe("Parent not reported");
    expect(parentsWords({ parents: [{ name: ".", basis: "reported" }] })).toBe("Under the run");
  });
  it("a finding says which agent filed it, or that nobody said", () => {
    expect(filedByWords({ run: "r", subagent: "sweep", subagent_parent: "discovery" })).toBe("By sweep, under discovery");
    expect(filedByWords({ run: "r", subagent: null })).toBe("Agent not reported");
    expect(filedByWords({ run: null })).toBe("Filed outside a run");
  });
});

describe("the expected depth", () => {
  const d = depthOf({ workload: "sast", most: 3, source: "default", default: 3, deepest: 4, over: 1 });
  it("says what is expected, whose word it is, and what the runs did", () => {
    expect(depthWords(d)).toEqual({ expected: "3 levels, the default", seen: "Deepest so far: 4. 1 run was deeper than expected." });
    expect(depthWords({ ...d, source: "workload", setBy: "ada@example.com", most: 1, deepest: 0, over: 0 })).toEqual({ expected: "1 level, set by ada@example.com", seen: "No sub-run so far." });
    expect(() => depthOf({})).toThrow();
  });
  it("needs a whole number and a reason", () => {
    expect([depthProblem("0", "x"), depthProblem("2.5", "x"), depthProblem("33", "x")].every((p) => p.includes("1 to 32"))).toBe(true);
    expect(depthProblem("4", " ")).toContain("reason");
    expect(depthProblem("4", "five stages")).toBe("");
  });
  it("marks only a run deeper than expected", () => {
    const html = (v: unknown) => renderToStaticMarkup(createElement(DepthMark, { value: v }));
    expect(html({ depth: 4, most: 3, over: true })).toContain("Deeper than expected");
    expect(html({ depth: 3, most: 3, over: false })).toBe("");
    expect(html(null)).toBe("");
  });
});

describe("declaring agents in the policy", () => {
  const a = (name: string, parent: string | null = null): DeclaredAgent => ({ name, title: "", purpose: "", parent });
  it("refuses a bad name, a duplicate, an unknown parent and a loop, in words", () => {
    expect(declaredProblem([a("Sweep")])).toContain("not a name");
    expect(declaredProblem([a("x"), a("x")])).toBe("x is declared twice.");
    expect(declaredProblem([a("x", "y")])).toContain("not declared");
    expect(declaredProblem([a("x", "y"), a("y", "x")])).toContain("its own parent");
    expect(declaredProblem([a("discovery"), a("sweep", "discovery")])).toBe("");
  });
  it("sends nothing when nothing is declared, so an existing policy's digest does not move", () => {
    expect(declaredSent([])).toBeUndefined();
    expect(declaredSent([{ name: "sweep", title: " Sweep ", purpose: "", parent: "discovery" }])).toEqual([{ name: "sweep", title: "Sweep", parent: "discovery" }]);
  });
  it("offers the names already seen in calls", () => {
    const out = renderToStaticMarkup(createElement(SubagentsField, { value: [a("sweep")], onChange: () => {}, seen: ["sweep", "judge"] }));
    expect(out).toContain("Add judge");
    expect(out).not.toContain("Add sweep");
  });
});
