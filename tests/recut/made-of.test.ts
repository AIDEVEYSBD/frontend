import { describe, expect, it } from "vitest";
import { billOff, hasBill, nodeOf } from "@/components/apps/made-of-rows";
import type { AppRow } from "@/components/apps/rows";

const row = (over: object): AppRow => ({ id: "x", register: null, application: null, attached: null, ...over } as unknown as AppRow);

describe("a record's bill of materials and dependencies", () => {
  it("an agent and an application have both; a declared workload and a sign-in app have neither", () => {
    const agent = row({ register: { kind: "agent", version: 2 }, attached: { id: "x" } });
    const app = row({ register: { kind: "application", version: 1 }, application: { source: "application", removed_at: null } });
    expect([hasBill(agent), nodeOf(agent), billOff(agent)]).toEqual([true, "agent:x", ""]);
    expect([hasBill(app), nodeOf(app)]).toEqual([true, "application:x"]);
    for (const r of [row({ register: { kind: "declared" } }), row({})]) expect([hasBill(r), nodeOf(r)]).toEqual([false, null]);
  });
  it("says why the bill is off before a version is approved, and draws no node for a removed application", () => {
    expect(billOff(row({ register: { kind: "agent", version: null } }))).toMatch(/approved yet/);
    expect(nodeOf(row({ application: { source: "application", removed_at: "2026-12-01" } }))).toBeNull();
  });
});
