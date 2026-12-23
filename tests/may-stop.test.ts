import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const me = vi.hoisted(() => ({ permissions: ["view", "run"] as string[] }));
vi.mock("@/lib/use-session", async (real) => ({ ...(await real<object>()), useSession: () => ({ session: { sub: "me", roles: ["operator"], appRoles: [], permissions: me.permissions }, loaded: true, failure: null, can: () => true }) }));

import { KillButton, MoreInFlight, withLive } from "@/components/control";
import { holdsSomewhere, maySteerRun, mayStopOf, mayStopRun } from "@/lib/may-stop";

const who = (o: object) => ({ sub: "me", roles: ["operator"], permissions: ["view", "run"], ...o }) as Parameters<typeof mayStopRun>[0];

it("Kill follows the service's word; without one, whether they hold run anywhere", () => {
  expect(mayStopRun(who({}), false)).toBe(false);
  expect(mayStopRun(who({ permissions: ["view"] }), true)).toBe(true);
  expect(mayStopRun(who({}), undefined)).toBe(true);
  expect(mayStopRun(who({ permissions: ["view"] }), undefined)).toBe(false);
  expect(mayStopRun(who({ permissions: ["view"], scopedPermissions: { run: ["workload:desk"] } }), undefined)).toBe(true);
  expect([mayStopOf({ may_stop: true }), mayStopOf({ may_stop: "yes" }), mayStopOf({}), mayStopOf(null)]).toEqual([true, undefined, undefined, undefined]);
});

it("Steer stays narrower: one's own run, or somebody who sees every run", () => {
  expect(maySteerRun(who({}), "me")).toBe(true);
  expect(maySteerRun(who({}), "key:desk")).toBe(false);
  expect(maySteerRun(who({ roles: ["platform_admin"] }), "key:desk")).toBe(true);
  expect(maySteerRun(who({ permissions: ["view"] }), "me")).toBe(false);
});

it("a right held at some scopes counts, an empty list of them does not", () => {
  expect(holdsSomewhere(who({ permissions: [], scopedPermissions: { approve: [] } }), "approve")).toBe(false);
  expect(holdsSomewhere(who({ permissions: [], scopedPermissions: { approve: ["workload:a"] } }), "approve")).toBe(true);
});

it("Control draws no Kill the service would refuse, and keeps the service's word when the run list is laid over", () => {
  const draw = (mayStop?: boolean, stopping: unknown = null) => renderToStaticMarkup(createElement(KillButton, { id: "r1", busy: false, onKill: () => {}, mayStop, stopping: stopping as never }));
  expect(draw(true)).toContain("Kill");
  expect(draw(false)).toBe("");
  expect(draw(false, { by: "ada" })).toBe("");
  const over = withLive({ live: [], agents: [], totals: {} } as never, [{ id: "r1", system: "desk", started: "", state: "running", may_stop: false }, { id: "r2", system: "desk", started: "", state: "running", may_stop: true }] as never);
  expect(over.live.map((l) => l.may_stop)).toEqual([false, true]);
});

it("Control counts every run in flight, not the one page of them it lists", () => {
  const page = Array.from({ length: 200 }, (_, i) => ({ id: `r${i}`, system: "desk", started: "", state: "running" }));
  const over = withLive({ live: [], agents: [{ id: "desk", active: 260 }, { id: "other", active: 0 }], totals: { active: 260 } } as never, page as never);
  expect([over.totals.active, over.agents.map((a) => a.active), over.live.length]).toEqual([260, [260, 0], 200]);
  const more = (count: number, shown: number) => renderToStaticMarkup(createElement(MoreInFlight, { count, shown })).replace(/<[^>]+>/g, "");
  expect([more(260, 200), more(200, 200), more(3, 0)]).toEqual(["And 60 more. The Runs page has them all.", "", "3 in flight. The Runs page has them all."]);
});
