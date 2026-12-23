import { describe, expect, it } from "vitest";
import { byApps, leaders, rankAgents, rankPeople, spendText, unpricedWords, type EstateFigures } from "@/components/overview-data";

/**
 * W-shell-14: Overview reads the estate answer (GET /api/estate). A recorded answer holding an attached agent's runs
 * and a call on a model with no price: the cost is "Not priced" / left out of the spend ranking, never $0.
 */

const estate = {
  window: "7d",
  since: "2026-12-03T00:00:00Z",
  until: "2026-12-10T00:00:00Z",
  runs: { total: 5, by_state: { done: 4, failed: 1 } },
  spend: { calls: 3, priced_calls: 0, unpriced_calls: 3, unpriced_models: ["gpt-4.1"], cost_usd: null, tokens_in: 900, tokens_out: 300 },
  latency: null,
  trend: { unit: "day", size_s: 86400, from: "2026-12-03T00:00:00Z", failed: [0, 1], cost_usd: [0, 0], unpriced_calls: [1, 2] },
  refusals: { total: 0, runs: 0, by_control: [], by_agent: [] },
  firings: { total: 0, by_control: [] },
  gates: { opened: 0, answered: 0 },
  rank: {
    agents: [
      { id: "sast", name: "SAST (attached over the SDK)", runs: 3, cost_usd: null, unpriced_calls: 3 },
      { id: "triage", name: "Triage", runs: 2, cost_usd: 1.25, unpriced_calls: 0 },
    ],
    people: [],
    tools: [],
    models: [{ model: "gpt-4.1", calls: 3, tokens: 1200, cost_usd: null, unpriced_calls: 3 }],
  },
  now: { running: 0, at_gate: 0, oldest_gate_since: null, last_run_at: null, paused_at_budget: 0, in_flight: 0, agents_held: { paused: 0, draining: 0 }, lockdown: { on: false, reason: "", by: "", at: null } },
  budget: null,
  basis: "the run record",
  not_included: [],
} as unknown as EstateFigures;

describe("Overview from the estate answer (W-shell-14)", () => {
  it("a window whose calls are all unpriced reads 'Not priced', and says which model", () => {
    expect(spendText(estate.spend)).toBe("Not priced");
    expect(unpricedWords(estate.spend)).toBe("3 calls with no price set (gpt-4.1)");
  });

  it("ranks the attached agent by its runs", () => {
    expect(leaders(rankAgents(estate, "runs")).top.map((r) => [r.label, r.value])).toEqual([
      ["SAST (attached over the SDK)", 3],
      ["Triage", 2],
    ]);
  });

  it("by spend, an agent whose calls are all unpriced is left out, never ranked at $0", () => {
    const top = leaders(rankAgents(estate, "spend")).top;
    expect(top.map((r) => r.label)).toEqual(["Triage"]);
    expect(top.some((r) => r.value === 0)).toBe(false);
  });

  it("Top people counts people, keys and services; what apps started themselves is said apart", () => {
    const row = (key: string, name: string, kind: string, runs: number) => ({ key, name, email: "", kind, runs, cost_usd: 0, unpriced_calls: 0 });
    const f = { ...estate, rank: { ...estate.rank, people: [row("app-itself", "Started by the app itself", "app", 37), row("p1", "A Person", "person", 2)] } } as EstateFigures;
    expect(rankPeople(f, "runs").map((r) => [r.label, r.value])).toEqual([["A Person", 2]]);
    expect(byApps(f)).toBe(37);
  });
});
