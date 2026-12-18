import { describe, expect, it } from "vitest";
import { applicationOf } from "@/lib/api/l4";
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
    expect(t.spend).toMatchObject({ value: "$1.75", partial: false });
    // The filter narrows the rows shown, never the totals.
    expect(rowsFor(rows, "agent").length).toBe(1);
  });

  it("empty: nothing onboarded is a known zero", () => {
    const t = totalsOf(joinRows({ rows: [] }, { rows: [] }, { rows: [] }, { rows: null }, null));
    expect([t.blocked.value, t.fired.value, t.spend.value]).toEqual(["0", "0", "$0.00"]);
    expect([t.blocked.partial, t.fired.partial, t.spend.partial]).toEqual([false, false, false]);
  });

  it("calls with no price set make the spend partial, and alone are 'no price set', never $0", () => {
    const some = totalsOf(joinRows({ rows: [] }, { rows: [app("a", act(0, 2)), app("b", act(1, null, 4))] }, { rows: [] }, { rows: null }, null));
    expect(some.spend).toEqual({ value: "$2.00", partial: true, note: "4 calls with no price set" });
    const none = totalsOf(joinRows({ rows: [] }, { rows: [app("b", act(1, null, 4))] }, { rows: [] }, { rows: null }, null));
    expect(none.spend).toMatchObject({ value: "no price set", partial: true });
  });

  it("a row whose figures were not carried makes its totals partial", () => {
    const t = totalsOf(joinRows({ rows: [] }, { rows: [app("a", act(2, 1)), app("b", null)] }, { rows: [] }, { rows: null }, null));
    expect(t.fired).toEqual({ value: "2", partial: true, note: "1 not read" });
    expect(t.spend).toMatchObject({ value: "$1.00", partial: true, note: "1 not read" });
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
