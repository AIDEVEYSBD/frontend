import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RollbackFacts, rollbackChoice } from "@/components/apps/rollback";
import type { PolicyChange } from "@/lib/api/l9";

// Deck item 34: a rollback from the workload's own record, saying only what the service does.
const change = (over: Partial<PolicyChange>): PolicyChange =>
  ({ id: "pc-1", target: { kind: "attached", id: "sast" }, state: "applied", reason: "more tools", rollback_of: null, applied_at: "2026-12-20T10:00:00Z", applied_diff: null, diff: { target: { kind: "attached", id: "sast" }, same: false, changes: [{ field: "grants", label: "tools granted", from: ["finding.record"], to: ["finding.record", "crm.write"], added: null, removed: null, changed: null }], summary: [] }, ...over }) as PolicyChange;

describe("rolling a workload back from its record", () => {
  it("undoes the newest change in force, and never a rollback", () => {
    const newest = change({ id: "pc-3", applied_at: "2026-12-22T10:00:00Z" });
    expect(rollbackChoice([change({}), newest, change({ id: "pc-2", state: "rejected" })])).toEqual({ kind: "ready", change: newest });
    expect(rollbackChoice([change({ id: "pc-4", rollback_of: "pc-1" }), change({ state: "rolled_back" })])).toEqual({ kind: "none" });
    expect(rollbackChoice([])).toEqual({ kind: "none" });
  });

  it("says that a rollback waits instead of offering a second one", () => {
    const filed = change({ id: "pc-5", state: "pending", rollback_of: "pc-1" });
    expect(rollbackChoice([change({}), filed])).toEqual({ kind: "waiting", change: filed });
  });

  it("shows each value now and the one it returns to", () => {
    const out = renderToStaticMarkup(createElement(RollbackFacts, { change: change({}) }));
    expect(out).toContain("finding.record, crm.write → finding.record");
    expect(out).toContain("more tools");
    const limits = change({ diff: { target: { kind: "attached", id: "sast" }, same: false, summary: [], changes: [{ field: "limits", label: "limits", from: {}, to: { cost_per_day_usd: 100 }, added: null, removed: null, changed: null }] } });
    expect(renderToStaticMarkup(createElement(RollbackFacts, { change: limits }))).toContain("cost per day usd: 100 → none");
  });

  it("is on the record, beside its versions, for a person who may approve", () => {
    const read = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");
    expect(read("components/apps/version-diff.tsx")).toMatch(/view\.data\.length >= 2 && <RollbackButton/);
    expect(read("components/apps/governance.tsx")).toContain("<VersionDiff");
    expect(read("components/apps/rollback.tsx").match(/permission="approve"/g)).toHaveLength(2);
  });
});
