import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createElement, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ShownOnly, everyWhileVisible, useShownOrDialogOpen, type DialogBox } from "@/components/security/visible-interval";
import { useControlPageReads } from "@/components/control";
import { useAttention } from "@/components/attention";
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

describe("/control's page-wide reads (W3-security-ui-01, W3-security-ui-32)", () => {
  // The estate read as the I2 service answers it (fixtures/i2/control.json), the fleet, an empty inbox and an empty queue.
  const control = JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", "control.json"), "utf8")).body;
  const reply = (url: string) => {
    if (url.startsWith("/api/control")) return answer(200, control);
    if (url.startsWith("/api/fleet")) return answer(200, { paused: {}, lockdown: { on: false }, live: {} });
    if (url.startsWith("/api/approvals")) return answer(200, { pending: [] });
    if (url.startsWith("/api/attention")) return answer(200, { items: [], not_built: [], truncated: false });
    if (url.startsWith("/api/runs")) return answer(200, { runs: [] });
    return answer(404, { error: `not in this test: ${url}` });
  };
  const PAGE_READS = ["/api/control", "/api/fleet", "/api/approvals", "/api/attention"];
  const count = (prefix: string) => asked.filter((a) => a.url.startsWith(prefix)).length;

  /** The attention queue's own hook, mounted only while the page is shown, as Control mounts AttentionPanel. */
  const Attention = () => (useAttention(), null);
  /** /control's reads as the page mounts them: its page-wide hook, and the attention queue under `reads.shown`. */
  const ControlPage = () => {
    const reads = useControlPageReads();
    return reads.shown ? createElement(Attention) : null;
  };

  it("/control asks nothing while hidden", async () => {
    asked = stubFetch(reply);
    p.mount(ControlPage as unknown as () => null);
    await p.wait(0);
    for (const r of PAGE_READS) expect(count(r), r).toBeGreaterThanOrEqual(1);
    // the attached list is gone: the register rows come from the estate answer (W3-security-ui-02)
    expect(count("/api/attached")).toBe(0);
    p.setVisible(false);
    const before = asked.length;
    await p.wait(40_000);
    expect(asked.slice(before).map((a) => a.url)).toEqual([]);
    p.setVisible(true);
    await p.wait(0);
    const after = asked.slice(before).map((a) => a.url.split("?")[0]);
    for (const r of PAGE_READS) expect(after.filter((u) => u === r), r).toHaveLength(1);
  });

  it("the page mounts the attention queue only while shown (or holding an open dialog of its own), and the queue's job list and a peer's drill-down only while shown", () => {
    const src = readFileSync(join(__dirname, "..", "..", "components", "control.tsx"), "utf8");
    expect(src).toMatch(/const attentionMounted = useShownOrDialogOpen\(reads\.shown, attentionBox\);/);
    expect(src).toMatch(/\{attentionMounted && \(\s*<div className="mt-4" ref=\{attentionBox\}>\s*<AttentionPanel\b/);
    expect(src.match(/<AttentionPanel\b/g)).toHaveLength(1);
    expect(src).toMatch(/const gates = useGates\(shown\)/);
    expect(src).toMatch(/<ShownOnly>\s*<JobsList\b/);
    expect(src).toMatch(/<ShownOnly>\s*<PeerDrill\b/);
    expect(src.match(/<JobsList\b/g)).toHaveLength(1);
    expect(src.match(/<PeerDrill\b/g)).toHaveLength(1);
  });

  it("a panel that polls on its own bare interval asks nothing from a hidden tab under ShownOnly, and asks once on return (the job list and peer drill-down's pattern)", async () => {
    asked = stubFetch(() => answer(200, {}));
    const Polls = () => {
      useEffect(() => {
        void fetch("/api/jobs");
        const id = setInterval(() => void fetch("/api/jobs"), 8000);
        return () => clearInterval(id);
      }, []);
      return null;
    };
    const Open = () => createElement(ShownOnly, null, createElement(Polls));
    p.mount(Open as unknown as () => null);
    await p.wait(8000);
    expect(asked).toHaveLength(2);
    p.setVisible(false);
    await p.wait(40_000);
    expect(asked).toHaveLength(2);
    p.setVisible(true);
    await p.wait(0);
    expect(asked).toHaveLength(3);
  });
});

describe("hiding the tab keeps an open attention dialog (W3-security-ui-V1-02)", () => {
  const reply = (url: string) => (url.startsWith("/api/attention") ? answer(200, { items: [], not_built: [], truncated: false }) : answer(404, { error: `not in this test: ${url}` }));
  let mounts = 0;
  /** The attention queue's hook, and a count of how often the panel mounted (a fresh mount would lose a typed reason). */
  const Attention = () => {
    useAttention();
    useEffect(() => {
      mounts++;
    }, []);
    return null;
  };
  /** The box the panel draws its dialogs in: `open` says whether one of them is open now. */
  const boxWith = (open: { now: boolean }): DialogBox => ({ current: { querySelector: (sel: string) => (sel === '[role="dialog"]' && open.now ? {} : null) } });
  const pageWith = (box: DialogBox) => () => {
    const reads = useControlPageReads();
    return useShownOrDialogOpen(reads.shown, box) ? createElement(Attention) : null;
  };

  it("with a dialog open when the tab is hidden, the panel stays mounted (its dialog and reason kept) until the tab is shown", async () => {
    asked = stubFetch(reply);
    mounts = 0;
    const open = { now: true };
    p.mount(pageWith(boxWith(open)) as unknown as () => null);
    await p.wait(0);
    expect(mounts).toBe(1);
    p.setVisible(false);
    await p.wait(6_000);
    expect(mounts).toBe(1);
    p.setVisible(true);
    await p.wait(0);
    expect(mounts).toBe(1);
  });

  it("with no dialog open, the panel unmounts while hidden and asks nothing, and mounts again on return", async () => {
    asked = stubFetch(reply);
    mounts = 0;
    p.mount(pageWith(boxWith({ now: false })) as unknown as () => null);
    await p.wait(0);
    p.setVisible(false);
    const before = asked.length;
    await p.wait(40_000);
    expect(asked.slice(before)).toEqual([]);
    p.setVisible(true);
    await p.wait(0);
    expect(mounts).toBe(2);
  });
});
