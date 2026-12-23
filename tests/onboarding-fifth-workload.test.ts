import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Every workload picker offers a fifth workload onboarded through the wizard (W3-onboarding-03, W-qe-journeys-41).
 *
 * The journey `test_fifth_workload` gates on `GET /api/workloads/offers` alone; this proves the pickers' half on its own:
 * fed an offers answer and a register answer that both carry a fifth workload, the use-case picker (which reads the
 * register, because `/offers` lists only workloads with a console address) and every reader of `useWorkloadOffers`
 * (outcomes, findings, acceptance and the workload names of finding-marks) offer it. The shell's read hook is replaced by
 * one that answers each path from the recorded answers below, as the hook would once its read lands.
 */

// Four live workloads before it (the four built-in use cases), so the fifth is really the fifth: a picker capped at four
// (W3-onboarding-V1-03, verify-1 N2, mutant `.slice(0, 4)`) drops it. A retired one comes after it and is never offered.
const FOUR = [
  ["sast", "Code scanning"],
  ["threat-hunting", "Threat hunting"],
  ["firewall-review", "Firewall review"],
  ["pentest", "Penetration testing"],
];
const answers = vi.hoisted(() => {
  const four = [["sast", "Code scanning"], ["threat-hunting", "Threat hunting"], ["firewall-review", "Firewall review"], ["pentest", "Penetration testing"]];
  return {
    "/api/workloads/offers": {
      workloads: [
        ...four.map(([id, name]) => ({ id, name, kind: "agent", line: `${name}.`, inputs: [], gates: [] })),
        { id: "w-fifth", name: "Fifth, onboarded today", kind: "agent", line: "Onboarded through the wizard.", inputs: [], gates: [] },
      ],
    },
    "/api/workloads/register": {
      workloads: [
        ...four.map(([id, name]) => ({ id, kind: "agent", name, state: "approved" })),
        { id: "w-fifth", kind: "agent", name: "Fifth, onboarded today", state: "approved", version: 1, last_run: null },
        { id: "w-gone", kind: "agent", name: "Gone", state: "approved", retired: { at: "2026-12-01T00:00:00Z" } },
      ],
    },
  } as Record<string, unknown>;
});
const asked = vi.hoisted(() => [] as string[]);

// The findings summary, answered: a use case gets its card once it is known whether its runs are the reader's to see.
vi.mock("@/components/pending", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/pending")>()),
  useDoor: () => ({ answer: { state: "ok", data: { window: "30d", workloads: [], totals: { apps: 0, runs: 0, findings: 0, by_severity: {}, by_status: {} } } }, reload() {} }),
}));

// The shell's module itself (lib/data/resource re-exports it): finding-marks imports it directly since I3.
vi.mock("@/components/shell/resource", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/shell/resource")>();
  return {
    ...real,
    useResource: (path: string | null, read?: (b: unknown) => unknown) => {
      if (path === null) return { status: "loading", data: undefined, error: null, refreshing: false, scoped: null, retryAt: null, reload: () => {} };
      asked.push(path);
      const body = answers[path.split("?")[0]];
      if (body === undefined) return { status: "loading", data: undefined, error: null, refreshing: false, scoped: null, retryAt: null, reload: () => {} };
      return { status: "ready", data: read ? read(body) : body, error: null, refreshing: false, scoped: null, retryAt: null, reload: () => {} };
    },
  };
});
vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Lead", email: "lead@example.com", sub: "sso:lead", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure", "approve"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/workloads" }));

import { registerOf } from "@/lib/api/onboarding";
import { useWorkloadOffers, workloadOffersOf } from "@/lib/workloads";
import { workloadChoicesOf } from "@/components/use-cases";
import { workloadOptions } from "@/components/findings";
import { inRegisterOrder } from "@/components/acceptance";
import { useWorkloadName } from "@/components/finding-marks";
import { OutcomesBody } from "@/components/outcomes";

const FIFTH = "w-fifth";

/** Renders a hook's result into markup, so the hook runs exactly as a page runs it. */
function Probe({ use }: { use: () => string }) {
  return createElement("output", null, use());
}
const run = (use: () => string) => renderToStaticMarkup(createElement(Probe, { use }));

describe("a fifth onboarded workload in every picker (W3-onboarding-03)", () => {
  it("the use-case picker offers it from the register, and no retired one", () => {
    const choices = workloadChoicesOf(registerOf(answers["/api/workloads/register"]), null);
    expect(choices.map((c) => c.value)).toEqual([...FOUR.map(([id]) => id), FIFTH]);
    expect(choices.find((c) => c.value === FIFTH)?.label).toBe("Fifth, onboarded today");
  });

  it("useWorkloadOffers reads it from GET /api/workloads/offers", () => {
    const out = run(() => (useWorkloadOffers().data ?? []).map((w) => w.id).join(","));
    expect(out).toBe(`<output>${[...FOUR.map(([id]) => id), FIFTH].join(",")}</output>`);
    expect(asked).toContain("/api/workloads/offers");
  });

  it("the findings filter offers it, and finding-marks names it", () => {
    const opts = run(() => workloadOptions(useWorkloadOffers().data ?? []).map((o) => `${o.value}=${o.label}`).join("|"));
    expect(opts).toContain(`${FIFTH}=Fifth, onboarded today`);
    expect(run(() => useWorkloadName()(FIFTH))).toBe("<output>Fifth, onboarded today</output>");
  });

  it("the acceptance list keeps a record of it in the register's order", () => {
    const offers = workloadOffersOf(answers["/api/workloads/offers"]);
    const records = [{ use_case: FIFTH }, { use_case: "pentest" }, { use_case: "sast" }];
    expect(inRegisterOrder(records, offers).map((r) => r.use_case)).toEqual(["sast", "pentest", FIFTH]);
  });

  it("the outcomes summary draws a card for it", () => {
    const out = renderToStaticMarkup(createElement(OutcomesBody, { win: "30d" }));
    expect(out).toContain("Fifth, onboarded today");
  });
});
