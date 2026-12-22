import { describe, expect, it } from "vitest";
import { insideOf } from "@/components/apps/agents-inside-of";
import { insideView } from "@/components/agents-inside";
import { subagentsOf, subagentCostText } from "@/lib/api/subagents";
import { rowOf } from "@/lib/api/onboarding";

/** Rows 13 and 26: "Agents inside" is offered on a workload's and an agent's record, and says what the service answered. */
describe("which agents inside a record offers", () => {
  const reg = rowOf({ id: "sast", kind: "agent" });
  it("a declared workload or a registered agent asks by workload; an agent off the register asks by agent", () => {
    expect(insideOf({ id: "threat-hunt", kind: "declared", register: rowOf({ id: "threat-hunt", kind: "declared" }) })).toEqual({ workload: "threat-hunt" });
    expect(insideOf({ id: "sast", kind: "agent", register: reg })).toEqual({ workload: "sast" });
    expect(insideOf({ id: "desk-agent", kind: "agent", register: null })).toEqual({ agent: "desk-agent" });
  });
  it("a chatbot or a RAG app offers it once it is on the register; a sign-in app never does", () => {
    for (const kind of ["chatbot", "rag", "signin"] as const) expect(insideOf({ id: "x", kind, register: null })).toBeNull();
    for (const kind of ["chatbot", "rag"] as const) expect(insideOf({ id: "x", kind, register: rowOf({ id: "x", kind: "application" }) })).toEqual({ workload: "x" });
    expect(insideOf({ id: "x", kind: "signin", register: rowOf({ id: "x", kind: "application" }) })).toBeNull();
  });
});

describe("what the Agents inside modal shows", () => {
  const data = subagentsOf({
    agent: { id: "sast", kind: "attached" },
    reason: null,
    agents: [{ name: "triager", source: "reported", runs: 3, model_calls: 12, models: ["gemini-2.5-pro"], cost_usd: 0.42, unpriced_calls: 0 }, { name: null, source: "reported", runs: 1, model_calls: 2, models: [], cost_usd: null, unpriced_calls: 2 }],
    totals: { runs: 3, model_calls: 14, models: ["gemini-2.5-pro"], cost_usd: 0.42, unpriced_calls: 2 },
  });
  it("data: the agents with their calls, models and cost; an unpriced cost is never $0", () => {
    expect(insideView(data, "")).toEqual({ kind: "table", text: "" });
    expect(data.agents.map((a) => [a.name, a.model_calls, a.models, subagentCostText(a)])).toEqual([
      ["triager", 12, ["gemini-2.5-pro"], "$0.42"],
      [null, 2, [], "No price set"],
    ]);
    expect(subagentCostText(data.totals)).toBe("$0.42 + 2 unpriced");
  });
  it("empty: the service's reason, for no agent connected or no calls yet", () => {
    const none = subagentsOf({ agent: null, reason: "no agent is connected to the workload 'x'", agents: [], totals: {} });
    expect(insideView(none, "")).toEqual({ kind: "none", text: "no agent is connected to the workload 'x'" });
    const quiet = subagentsOf({ agent: { id: "sast", kind: "attached" }, reason: "the attached agent 'sast' has opened no run yet", agents: [], totals: {} });
    expect(insideView(quiet, "")).toEqual({ kind: "empty", text: "the attached agent 'sast' has opened no run yet" });
  });
  it("failed read: the error, never an empty list; in flight: reading", () => {
    expect(insideView(null, "403 Forbidden: needs view")).toEqual({ kind: "error", text: "Could not read the agents inside: 403 Forbidden: needs view" });
    expect(insideView(data, "503 Service Unavailable").kind).toBe("error");
    expect(insideView(null, "").kind).toBe("reading");
  });
});
