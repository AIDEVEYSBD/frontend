import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CrossingsView } from "@/components/run-boundary";
import { LineageDrawer } from "@/components/lineage";
import { carriedToOf } from "@/components/run-limits";
import { TaintLine } from "@/components/runs";
import type { LineageEntry } from "@/lib/lineage";
import { taintMarks } from "@/lib/run-fold";
import { carriedAfter, crossingsOf, wentLine, wholeRunMarks } from "@/lib/run-trust";

/**
 * Deck item 7. An external agent's journal, as the gateway and the broker write it: the calls after a mark cite nothing, so
 * where the content went is every later marked call, said as "whole run". A native mark goes only where the journal links it.
 */

const E = (id: string, kind: string, more: Partial<LineageEntry> = {}): LineageEntry => ({ id, t: Number(id.slice(1)) * 1000, kind, ...more });
const RUN: LineageEntry[] = [
  E("e1", "run.start"),
  E("e2", "model.call", { data: { model: "gemini-2.5-pro", provider: "vertex-eu" } }),
  E("e3", "tool.call", { title: "web.fetch", data: { tool: "web.fetch" } }),
  E("e4", "tool.result", { title: "web.fetch returned", because: ["e3"], tainted: true, data: { tool: "web.fetch" } }),
  E("e5", "taint", { title: "Marked untrusted", because: ["e4"], tainted: true, data: { scope: "run", sources: ["web.fetch"] } }),
  E("e6", "model.call", { tainted: true, data: { model: "gemini-2.5-pro", provider: "vertex-eu" } }),
  E("e7", "tool.call", { title: "jira.create", tainted: true, data: { tool: "jira.create", sink: true, tainted_by: ["web.fetch"] } }),
  E("e8", "tool.result", { because: ["e7"], tainted: true, data: { tool: "jira.create" } }),
  E("e9", "denied", { title: "Refused mail.send", tainted: true, data: { tool: "mail.send" } }),
  E("e10", "taint", { because: ["e8"], tainted: true, data: { scope: "run", sources: ["web.fetch", "jira.create"] } }),
  E("e11", "model.call", { tainted: true, data: { model: "claude-x", provider: "vertex-eu" } }),
  E("e12", "note", { title: "the agent's own step" }),
];
const text = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

describe("where a whole-run mark went", () => {
  it("is every later entry the service marked, by place in the journal and never the ones before it", () => {
    expect(carriedAfter(RUN, RUN[4]).map((e) => e.id)).toEqual(["e6", "e7", "e8", "e9", "e11"]);
    const sameInstant = RUN.map((e) => ({ ...e, t: 0 }));
    expect(carriedAfter(sameInstant, sameInstant[4]).map((e) => e.id)).toEqual(["e6", "e7", "e8", "e9", "e11"]);
    expect(wholeRunMarks(RUN, RUN[10]).map((e) => e.id)).toEqual(["e5", "e10"]);
    expect(wholeRunMarks(RUN, RUN[1])).toEqual([]);
  });
  it("names each crossing once with what it added, the models and tools it reached, and what was refused", () => {
    const [first, second] = crossingsOf(RUN);
    expect([first.sources, first.by, first.reach]).toEqual([["web.fetch"], "e4", "run"]);
    expect(wentLine(first)).toBe("gemini-2.5-pro at vertex-eu (1 call) · claude-x at vertex-eu (1 call) · jira.create, acts outside (1 call) · 1 refused");
    expect([second.sources, wentLine(second)]).toEqual([["jira.create"], "claude-x at vertex-eu (1 call)"]);
  });
  it("counts the model call the agent sent the content in, which comes before the mark", () => {
    const own = [E("e1", "model.call", { tainted: true, data: { model: "m" } }), E("e2", "taint", { because: ["e1"], data: { scope: "run", sources: ["read_file"] } })];
    expect(wentLine(crossingsOf(own)[0])).toBe("m (1 call)");
  });
  it("content sent to a provider that failed went there, in the call that brought it and in later ones, and refused model calls are counted", () => {
    const failing = [
      E("e1", "error", { title: "Model call failed", data: { via: "gateway", model: "stand-failing", provider: "eu" } }),
      E("e2", "taint", { because: ["e1"], tainted: true, data: { scope: "run", sources: ["read_file"] } }),
      E("e3", "model.call", { tainted: true, data: { model: "m", provider: "eu" } }),
      E("e4", "error", { tainted: true, title: "Model call failed", data: { via: "gateway", model: "m", provider: "eu" } }),
      E("e5", "denied", { title: "Model call refused", data: { via: "gateway", model: null } }),
      E("e6", "denied", { title: "Refused mail.send", tainted: true, data: { tool: "mail.send" } }),
      E("e7", "error", { title: "a step of the agent's own that failed", data: {} }),
    ];
    expect(wentLine(crossingsOf(failing)[0])).toBe("stand-failing at eu (1 call, 1 failed) · m at eu (2 calls, 1 failed) · 2 refused");
    expect(carriedAfter(failing, failing[1]).map((e) => e.id)).toEqual(["e3", "e4", "e5", "e6"]);
    expect(wentLine(crossingsOf(failing.slice(0, 2))[0])).toBe("stand-failing at eu (1 call, 1 failed)");
  });
  it("says there was no call, and says withheld when the reader may not see how far it reaches", () => {
    expect(wentLine(crossingsOf([RUN[4]])[0])).toBe("No call so far.");
    const hidden = crossingsOf(RUN.map((e) => ({ ...e, data: undefined })))[0];
    expect([hidden.reach, wentLine(hidden)]).toEqual(["withheld", "Where it went is withheld."]);
  });
});

describe("a native run's mark", () => {
  it("goes only where the journal links it, through the entry it marked", () => {
    const native = [
      E("n1", "tool.result", { tainted: true }),
      E("n2", "taint", { because: ["n1"], tainted: true, data: { sources: ["web.fetch"] } }),
      E("n3", "model.call", { because: ["n1"], tainted: true, data: { model: "m" } }),
      E("n4", "model.call", { tainted: true, data: { model: "other" } }),
    ];
    const [c] = crossingsOf(native);
    expect([c.reach, wentLine(c)]).toEqual(["cited", "m (1 call)"]);
    expect(carriedAfter(native, native[1])).toEqual([]);
  });
});

describe("what the screens say", () => {
  it("the trust boundary shows entered, marked and went, and the runs it was carried from and to", () => {
    const from = [{ ...RUN[4], data: { ...RUN[4].data, carried_from: ["sast-0"] } }, ...RUN.slice(5)];
    const out = text(createElement(CrossingsView, { crossings: crossingsOf(from), carriedTo: carriedToOf([{ run: "sast-2", entry: "sast-2#4" }, {}]) }));
    expect(out).toContain("Entered web.fetch carried from sast-0");
    expect(out).toContain("Marked the whole run, from here on");
    expect(out).toContain("Saros cannot see inside the agent, so every later call counts as carrying it.");
    expect(out).toContain("Carried on to 1 other run of this agent: sast-2");
    const fifty = Array.from({ length: 50 }, (_, i) => ({ run: `r-${i}`, entry: "" }));
    expect(text(createElement(CrossingsView, { crossings: crossingsOf(RUN), carriedTo: fifty, more: true }))).toContain("Carried on to more than 50 other runs of this agent; the first 50:");
    expect(renderToStaticMarkup(createElement(CrossingsView, { crossings: [], carriedTo: [] }))).toBe("");
  });
  it("the transcript names the source on a later call that cites nothing, and says the whole run is marked", () => {
    const marks = taintMarks(RUN);
    expect(marks.get("e6")).toEqual({ kind: "tainted", from: [], wholeRun: ["e5"] });
    expect(text(createElement(TaintLine, { mark: marks.get("e6"), marks }))).toBe("tainted carries untrusted content from web.fetch · the whole run is marked");
  });
  it("the lineage of a mark lists the later calls as whole run, not as entries that cite it", async () => {
    const src = (await import("node:fs")).readFileSync("components/lineage.tsx", "utf8");
    expect(src).toContain("Whole run · {reach.carried.length}");
    expect(typeof LineageDrawer).toBe("function");
  });
});
