import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BASELINE } from "@/lib/baseline-policies";
import { GUARDRAILS } from "@/lib/data-guardrails";
import { NOT_FOR_EXTERNAL, baselineStanding, controlsOf, nativeOnly } from "@/lib/controls-status";
import { Row } from "@/components/policy-baseline";
import { html, textOf } from "./harness";

/** Baseline policies never claim an enforcement the service does not report (G-security-ui-01, O-40). */

vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: ["auditor"], permissions: ["view"] }, loaded: true, failure: null, can: () => false, signOut: async () => {} }),
}));

/** The I1 catalogue as GET /api/controls lists it (tests/security-ui/fixtures/controls-i1.json), each control at `state`. */
const I1 = JSON.parse(readFileSync(join(__dirname, "fixtures", "controls-i1.json"), "utf8")) as { controls: { id: string; family: string; title: string; journal: string }[] };
const answer = (state: (id: string) => string | null) =>
  controlsOf({ controls: I1.controls.map((c) => ({ ...c, statement: "", enforcement: { state: state(c.id), why: "read now", facts: [] }, firings: 0, references: [], frameworks: {} })) });

describe("baseline policies against GET /api/controls", () => {
  it("every baseline policy's controls are known to the I1 answer", () => {
    const known = new Set(I1.controls.map((c) => c.id));
    const missing = BASELINE.flatMap((p) => p.controls.filter((id) => !known.has(id)).map((id) => `${p.id}:${id}`));
    expect(missing).toEqual([]);
  });

  it("no baseline policy claims an unreported enforcement: enforced only when all its controls are", () => {
    // One control in each policy not enforced: no policy may read "all enforced".
    for (const p of BASELINE) {
      const read = answer((id) => (id === p.controls[0] ? "partly" : "enforced"));
      expect(baselineStanding(p.controls, read)?.all, p.id).toBe(false);
    }
    const allOn = answer(() => "enforced");
    expect(BASELINE.filter((p) => !baselineStanding(p.controls, allOn)!.all).map((p) => p.id)).toEqual([]);
    // A control the answer does not list is not reported, never counted enforced.
    const withoutOne = controlsOf({ controls: I1.controls.filter((c) => c.id !== "AF-AC-01").map((c) => ({ ...c, enforcement: { state: "enforced", why: "x", facts: [] } })) });
    const p = BASELINE.find((x) => x.controls.includes("AF-AC-01"))!;
    expect(baselineStanding(p.controls, withoutOne)).toMatchObject({ all: false, unreported: ["AF-AC-01"] });
  });

  it("the row says how many of its controls are enforced, and marks one not reported", () => {
    const p = BASELINE.find((x) => x.controls.length > 1)!;
    const read = answer((id) => (id === p.controls[1] ? null : "enforced"));
    const out = html(createElement(Row, { p, status: read, rules: null, open: false, onToggle: () => {} }));
    expect(out).toContain('data-enforced="not-all"');
    expect(textOf(out)).toContain(`${p.controls.length - 1} of ${p.controls.length} enforced`);
  });

  it("a policy resting on native controls is marked not enforced", () => {
    // OM-05 rests on AF-IN-02 (native design-time validation) only.
    const om05 = GUARDRAILS.find((g) => g.id === "OM-05")!;
    expect(om05.implementedBy).toEqual(["AF-IN-02"]);
    expect(nativeOnly(om05.implementedBy)).toBe(true);
    // Reported enforced, it still is not "all enforced" (verify-1 low, W-security-ui-V1-06): it covers no external workload.
    expect(baselineStanding(["AF-IN-02"], answer(() => "enforced"))).toMatchObject({ enforced: 1, of: 1, all: false, external: NOT_FOR_EXTERNAL });
    // A baseline policy with another, non-native carrier is not marked.
    const bp19 = BASELINE.find((x) => x.id === "BP-19")!;
    expect(baselineStanding(bp19.controls, answer(() => "enforced"))!.external).toBeNull();
    // Every guardrail resting only on native-only controls is the set the console marks.
    expect(GUARDRAILS.filter((g) => nativeOnly(g.implementedBy)).map((g) => g.id)).toEqual(["OM-05"]);
  });
});
