import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { everyWhileVisible } from "@/components/security/visible-interval";
import { useFleetAndLockdown } from "@/components/operate";
import { readPolicyTargets } from "@/lib/api/security-ui";
import { targetKindsOf } from "@/lib/api/l9";
import { answer, page, stubFetch, type Asked } from "./harness";

/**
 * W-security-ui-55, hidden-tab half: the inherited pages' refreshes (guardian 5 s, policy changes 10 s, the control room's
 * attached list 15 s and estate 4 s, the fleet and lockdown reads every `everyMs`) ask nothing while the tab is hidden and ask
 * once when it is shown again. Mounted for real on the harness's stub document. Verify-1 low: the policy page reads the
 * targets door once per refresh, and a failure is a failure.
 */

let p: ReturnType<typeof page>;
let asked: Asked[];
beforeEach(() => {
  p = page();
});
afterEach(() => p.close());

describe("everyWhileVisible", () => {
  it("asks on the interval while visible, nothing while hidden, once on return, and nothing after the cleanup", async () => {
    let n = 0;
    const stop = everyWhileVisible(() => n++, 1000);
    await p.wait(3000);
    expect(n).toBe(3);
    p.setVisible(false);
    await p.wait(10_000);
    expect(n).toBe(3);
    p.setVisible(true);
    expect(n).toBe(4);
    stop();
    await p.wait(5000);
    p.setVisible(false);
    p.setVisible(true);
    expect(n).toBe(4);
  });
});

describe("the fleet and lockdown reads of the control room", () => {
  const lockdown = { on: true, reason: "incident 41", by: "admin-b@example.test", at: "2026-12-10T09:00:00Z", controls: [], audit_id: 7 };
  // GET /api/fleet as reliability's api/routes/fleet.py answers it: the holds, the lockdown as GET /api/lockdown answers it, the runs in flight.
  const fleet = { paused: {}, lockdown, live: { "sast-triage": 2 } };
  let seen: ReturnType<typeof useFleetAndLockdown> | null = null;
  const Probe = () => ((seen = useFleetAndLockdown(true, 8000)), null);

  it("one read of /api/fleet gives both; a hidden tab asks nothing; showing it asks once (W-security-ui-55)", async () => {
    asked = stubFetch(() => answer(200, fleet));
    p.mount(Probe);
    await p.wait(0);
    expect(asked.map((a) => a.url)).toEqual(["/api/fleet"]);
    expect(seen!.lockdown).toMatchObject({ on: true, reason: "incident 41" });
    expect(seen!.fleet?.live).toEqual({ "sast-triage": 2 });
    await p.wait(8000);
    expect(asked).toHaveLength(2);
    p.setVisible(false);
    await p.wait(8000 * 5);
    expect(asked).toHaveLength(2);
    p.setVisible(true);
    await p.wait(0);
    expect(asked.map((a) => a.url)).toEqual(["/api/fleet", "/api/fleet", "/api/fleet"]);
  });

  it("a fleet answer without the lockdown, or a failed one, asks /api/lockdown: a missing lockdown is never read as off", async () => {
    asked = stubFetch((url) => answer(200, url.startsWith("/api/fleet") ? { paused: {}, live: {} } : lockdown));
    p.mount(Probe);
    await p.wait(0);
    expect(asked.map((a) => a.url)).toEqual(["/api/fleet", "/api/lockdown"]);
    expect(seen!.lockdown?.on).toBe(true);
  });

  it("a failed fleet read keeps its reason and still reads the lockdown", async () => {
    asked = stubFetch((url) => (url.startsWith("/api/fleet") ? answer(500, { error: "the fleet could not be read" }) : answer(200, lockdown)));
    p.mount(Probe);
    await p.wait(0);
    expect(seen!.fleetError).toBe("the fleet could not be read");
    expect(seen!.lockdown?.on).toBe(true);
  });
});

describe("no bare interval on this team's pages", () => {
  it("every refresh in this team's components goes through everyWhileVisible or useResource", () => {
    const root = join(__dirname, "..", "..");
    const security = readdirSync(join(root, "components", "security")).map((f) => `components/security/${f}`);
    const owned = [
      "components/guardian.tsx",
      "components/policy.tsx",
      "components/control.tsx",
      "components/operate.tsx",
      "components/finops.tsx",
      "components/compliance.tsx",
      "components/stop-form.tsx",
      "components/steer.tsx",
      "components/guardrails.tsx",
      "components/guardrails-watch.tsx",
      "components/screener-health.tsx",
      "components/screening-profile.tsx",
      "components/run-flags.tsx",
      ...security.filter((f) => /\.tsx?$/.test(f) && !f.endsWith("visible-interval.ts")),
    ];
    for (const f of owned) {
      let src = "";
      try {
        src = readFileSync(join(root, f), "utf8");
      } catch {
        continue;
      }
      expect(src, f).not.toMatch(/\bsetInterval\(/);
    }
  });
});

describe("policy targets, read once (verify-1 low)", () => {
  it("one GET gives both the targets and the not-built list", async () => {
    asked = stubFetch(() =>
      answer(200, { door: "/api/policy/changes", targets: [{ kind: "estate", what: "the estate", ids: "estate", fields: ["model"] }], not_built: [{ kind: "peer", what: "a peer", why: "A2A peers are a later phase" }] }),
    );
    const out = await readPolicyTargets(targetKindsOf);
    expect(asked.map((a) => a.url)).toEqual(["/api/policy/targets"]);
    expect(out.targets.targets.map((t) => t.kind)).toEqual(["estate"]);
    expect(out.notBuilt).toEqual([{ kind: "peer", what: "a peer", why: "A2A peers are a later phase" }]);
  });

  it("a failed read rejects with the service's sentence, never an empty not-built list", async () => {
    stubFetch(() => answer(500, { error: "the policy store did not answer" }));
    await expect(readPolicyTargets(targetKindsOf)).rejects.toThrow("the policy store did not answer");
  });
});
