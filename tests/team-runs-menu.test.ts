import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TEAM_AREAS, areaHref, resolve } from "@/components/shell/nav";

/** The menu of somebody with no role who is on an app's team: their apps' pages and the runs of those apps, and no other page. */
describe("the menu of an app's team", () => {
  it("holds three pages, each with its own address", () => {
    expect(TEAM_AREAS.map((a) => [a.label, areaHref(a)])).toEqual([["Your apps", "/connect"], ["Runs", "/runs"], ["Limits", "/limits"]]);
    expect(TEAM_AREAS.every((a) => a.pages.every((p) => !p.needs))).toBe(true);
  });
  it("marks Runs as the page on show, by the ids the whole menu uses", () => {
    const here = resolve("/runs", new URLSearchParams("id=run-1"));
    expect(here.kind === "area" && TEAM_AREAS.some((a) => a.id === here.area.id && a.pages.some((p) => p.id === here.page.id))).toBe(true);
  });
  it("steering is drawn only for whoever may steer, in both places a run is followed", () => {
    const runs = readFileSync("components/runs.tsx", "utf8");
    expect(runs.match(/<SteerPanel /g)).toHaveLength(2);
    expect(runs.match(/steer=\{maySteer && /g)).toHaveLength(2);
    // A run just started here is its starter's own; a run opened by address asks lib/may-stop.ts.
    expect(runs).toContain('const maySteer = useSession().can("run");');
    expect(runs).toContain("const maySteer = maySteerRun(session, ownerSub);");
  });
});
