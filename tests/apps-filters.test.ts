import { describe, expect, it } from "vitest";
import { applicationOf } from "@/lib/api/l4";
import { rowOf } from "@/lib/api/onboarding";
import { fleetStateOf } from "@/lib/api/l5";
import { FILTER_WORDS, filterOf, joinRows, rowsFor } from "@/components/apps/rows";
import { filterCount, filterNote } from "@/components/apps/list-figures";
import type { AttachedAgent } from "@/lib/attached";

/** Row 1 (part): Blocked and Paused as filters on Apps and agents. Paused is the fleet's holds (GET /api/fleet). */

const agent = (id: string, blocked = false) => ({ id, name: id, blocked }) as unknown as AttachedAgent;
const rows = joinRows(
  { rows: [rowOf({ id: "sast", kind: "agent" }), rowOf({ id: "bot", kind: "application" })] },
  { rows: [applicationOf({ id: "bot", name: "bot", class: "chatbot", source: "application", blocked: true })] },
  { rows: [agent("sast"), agent("desk", true)] },
  { rows: null },
  null,
);
const held = fleetStateOf({ paused: { sast: { mode: "pause", reason: "incident", by: "ada", at: "2026-12-18T00:00:00Z" }, desk: { mode: "drain", reason: "", by: "ada", at: "" } }, live: {} }).paused;

describe("the Blocked and Paused filters", () => {
  it("are offered and named in the address", () => {
    expect(FILTER_WORDS.map((f) => f.value)).toEqual(expect.arrayContaining(["blocked", "paused"]));
    expect([filterOf("blocked"), filterOf("paused")]).toEqual(["blocked", "paused"]);
  });

  it("data: Blocked lists what the chip calls blocked; Paused lists the fleet's holds, a drain included", () => {
    expect(rowsFor(rows, "blocked").map((r) => r.id)).toEqual(["bot", "desk"]);
    expect(rowsFor(rows, "paused", "", held).map((r) => r.id)).toEqual(["sast", "desk"]);
    expect(filterCount("paused", rows, rowsFor(rows, "paused", "", held).length, held)).toBe(2);
    expect(filterNote("paused", rows, "")).toBeNull();
  });

  it("empty: no hold and no block are a known none", () => {
    const quiet = joinRows({ rows: [rowOf({ id: "sast", kind: "agent" })] }, { rows: [] }, { rows: [agent("sast")] }, { rows: null }, null);
    expect(rowsFor(quiet, "paused", "", {})).toEqual([]);
    expect(filterCount("paused", quiet, 0, {})).toBe(0);
    expect(rowsFor(quiet, "blocked")).toEqual([]);
    expect(filterCount("blocked", quiet, 0, {})).toBe(0);
  });

  it("failed read: a fleet not read shows its error and no count; policies not read make Blocked uncountable", () => {
    expect(filterNote("paused", rows, "403 Forbidden: needs view")).toEqual({ text: "Paused agents could not be read: 403 Forbidden: needs view", tone: "err" });
    expect(filterCount("paused", rows, 0, null)).toBeNull();
    const unread = joinRows({ rows: [rowOf({ id: "sast", kind: "agent" })] }, { rows: null }, { rows: null }, { rows: null }, null);
    expect(filterCount("blocked", unread, 0, {})).toBeNull();
    expect(filterNote("blocked", unread, "")).toEqual({ text: "1 could not be checked: their policies were not read.", tone: "warn" });
  });
});

describe("Blocked when a policy register was not read and its rows are missing altogether", () => {
  it("shows no count and says some may be missing", () => {
    const none = joinRows({ rows: [] }, { rows: null }, { rows: null }, { rows: null }, null);
    expect(filterCount("blocked", none, 0, {}, { apps: true, attached: false })).toBeNull();
    expect(filterNote("blocked", none, "", { apps: false, attached: true })).toEqual({ text: "Some may be missing: the policies where a block is held were not read.", tone: "warn" });
  });
});
