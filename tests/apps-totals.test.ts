import { afterEach, describe, expect, it, vi } from "vitest";
import { applicationOf, readRegister } from "@/lib/api/l4";
import { rowOf } from "@/lib/api/onboarding";
import { joinRows, rowsFor } from "@/components/apps/rows";
import { totalsOf } from "@/components/apps/list-figures";
import type { AttachedAgent } from "@/lib/attached";

/** Row 29: Blocked, Controls fired and Spend over 30 days, over every row (not the filtered ones); unknown is never 0. */

const app = (id: string, activity: unknown, extra: Record<string, unknown> = {}) => applicationOf({ id, name: id, class: "chatbot", source: "application", activity, ...extra });
const act = (controls_fired: number, cost: number | null, unpriced = 0) => ({ last_seen: null, completions: 10, cost, unpriced, controls_fired });
const agent = (id: string, blocked: boolean) => ({ id, name: id, blocked }) as unknown as AttachedAgent;

describe("the Apps and agents totals", () => {
  it("data: blocked rows, controls fired and spend added over every row, whatever the filter shows", () => {
    const rows = joinRows(
      { rows: [rowOf({ id: "bot-a", kind: "application" }), rowOf({ id: "sast", kind: "agent" })] },
      { rows: [app("bot-a", act(3, 1.5)), app("bot-b", act(2, 0.25), { blocked: true })] },
      { rows: [agent("sast", true)] },
      { rows: null },
      null,
    );
    const t = totalsOf(rows);
    expect(t.blocked).toEqual({ value: "2", partial: false, note: "every call refused" });
    expect(t.fired).toMatchObject({ value: "5", partial: false });
    // The filter narrows the rows shown, never the totals.
    expect(rowsFor(rows, "agent").length).toBe(1);
  });

  it("spend is the service's one figure over every call, agents' included, never a sum of the chatbots' rows", () => {
    const rows = joinRows({ rows: [rowOf({ id: "sast", kind: "agent" })] }, { rows: [app("a", act(0, 2))] }, { rows: [agent("sast", false)] }, { rows: null }, null);
    expect(totalsOf(rows, undefined, { calls: 6, cost_usd: 0.04, unpriced_calls: 0, tokens_unknown_calls: 0 }).spend).toEqual({ value: "$0.04", partial: false, note: "6 model calls" });
    expect(totalsOf(rows, undefined, { calls: 6, cost_usd: 2, unpriced_calls: 4, tokens_unknown_calls: 0 }).spend).toEqual({ value: "$2.00", partial: true, note: "4 calls with no price set" });
    expect(totalsOf(rows, undefined, { calls: 4, cost_usd: null, unpriced_calls: 4, tokens_unknown_calls: 0 }).spend).toMatchObject({ value: "no price set", partial: true });
    expect(totalsOf(rows).spend).toMatchObject({ value: "not read", partial: true });
  });

  it("empty: nothing onboarded is a known zero", () => {
    const t = totalsOf(joinRows({ rows: [] }, { rows: [] }, { rows: [] }, { rows: null }, null), undefined, { calls: 0, cost_usd: 0, unpriced_calls: 0, tokens_unknown_calls: 0 });
    expect([t.blocked.value, t.fired.value, t.spend.value]).toEqual(["0", "0", "$0.00"]);
    expect([t.blocked.partial, t.fired.partial, t.spend.partial]).toEqual([false, false, false]);
  });

  it("a row whose figures were not carried makes its totals partial", () => {
    const t = totalsOf(joinRows({ rows: [] }, { rows: [app("a", act(2, 1)), app("b", null)] }, { rows: [] }, { rows: null }, null));
    expect(t.fired).toEqual({ value: "2", partial: true, note: "1 not read" });
  });

  it("failed reads: the policies not read make every total 'not read', never 0", () => {
    const rows = joinRows({ rows: [rowOf({ id: "bot-a", kind: "application" }), rowOf({ id: "sast", kind: "agent" })] }, { rows: null }, { rows: null }, { rows: null }, null);
    const t = totalsOf(rows);
    expect(t.blocked).toEqual({ value: "not read", partial: true, note: "2 not read" });
    expect(t.fired).toEqual({ value: "not read", partial: true, note: "1 not read" });
    expect(t.spend).toMatchObject({ value: "not read", partial: true });
  });
});

describe("totals when a policy register was not read and its rows are missing altogether", () => {
  it("are 'not read', never a known 0", () => {
    const rows = joinRows({ rows: [] }, { rows: null }, { rows: null }, { rows: null }, null);
    const t = totalsOf(rows, { apps: true, attached: true });
    expect([t.blocked.value, t.fired.value, t.spend.value]).toEqual(["not read", "not read", "not read"]);
    expect([t.blocked.partial, t.fired.partial, t.spend.partial]).toEqual([true, true, true]);
  });
});

describe("a call the model gave no token count for", () => {
  const spend = { calls: 3, cost_usd: 1.5, unpriced_calls: 1, tokens_unknown_calls: 1 };
  it("does not read as a missing price", () => {
    const f = totalsOf([], undefined, spend).spend;
    expect(f).toMatchObject({ partial: false, note: "1 call stopped or without a token count" });
    expect(totalsOf([], undefined, { ...spend, cost_usd: null }).spend.value).toBe("not known");
  });
  it("leaves a call that has no price as it was", () => {
    expect(totalsOf([], undefined, { ...spend, unpriced_calls: 2 }).spend).toMatchObject({ partial: true, note: "1 call with no price set" });
  });
  it("is carried from the service's answer to the list", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ applications: [], spend }), { status: 200, headers: { "content-type": "application/json" } }));
    expect((await readRegister()).spend).toEqual(spend);
  });
  afterEach(() => { vi.unstubAllGlobals(); });
});
