import { expect, it } from "vitest";
import { holdsSomewhere, mayStopRun } from "@/lib/may-stop";

const who = (o: object) => ({ sub: "me", roles: ["operator"], permissions: ["view", "run"], ...o }) as Parameters<typeof mayStopRun>[0];

it("Kill run follows the service: run at the run's place, and the run is theirs or they see every run", () => {
  expect(mayStopRun(who({}), "me")).toBe(true);
  expect(mayStopRun(who({}), "key:desk")).toBe(false);
  expect(mayStopRun(who({ roles: ["platform_admin"] }), "key:desk")).toBe(true);
  expect(mayStopRun(who({ permissions: ["view"] }), "me")).toBe(false);
  expect(mayStopRun(who({ permissions: ["view"], scopedPermissions: { run: ["workload:desk"] } }), "me")).toBe(true);
  expect(mayStopRun(who({}), "")).toBe(true);
  expect(mayStopRun(null, "me")).toBe(false);
});

it("a right held at some scopes counts, an empty list of them does not", () => {
  expect(holdsSomewhere(who({ permissions: [], scopedPermissions: { approve: [] } }), "approve")).toBe(false);
  expect(holdsSomewhere(who({ permissions: [], scopedPermissions: { approve: ["workload:a"] } }), "approve")).toBe(true);
});
