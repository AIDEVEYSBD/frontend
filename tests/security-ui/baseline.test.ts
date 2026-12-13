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

/**
 * Which workloads a control acts on, as the service states it (W-security-ui-01, W3-screening-35, api/screening.md section 8.1):
 * `covers_kinds` on each GET /api/controls row, recorded from screening's wave 3 service (fixtures/screening-w3/controls-screening-w3.json)
 * and absent from I2's answer (controls-i2.json), where the console's NATIVE_ONLY_CONTROLS is the fallback.
 */
describe("which workloads a control covers: the service's covers_kinds, the console's list only where the field is absent (W-security-ui-01)", () => {
  type Recorded = { request: string; status: number; body: { controls: Record<string, unknown>[] } };
  const rec = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "screening-w3", `${name}.json`), "utf8")) as Recorded;
  const served = rec("controls-screening-w3");
  const i2 = rec("controls-i2");
  const serviceNative = served.body.controls.filter((c) => JSON.stringify(c.covers_kinds) === '["native"]').map((c) => String(c.id));

  it("screening's recorded answer states covers_kinds on every row, and the console reads it", () => {
    expect([served.request, served.status]).toEqual(["GET /api/controls", 200]);
    expect(served.body.controls.every((c) => Array.isArray(c.covers_kinds))).toBe(true);
    const read = controlsOf(served.body);
    expect(read.byId.get("AF-IN-02")!.coversKinds).toEqual(["native"]);
    expect(read.byId.get("AF-AC-01")!.coversKinds).toEqual(served.body.controls.find((c) => c.id === "AF-AC-01")!.covers_kinds);
    // The service names more native-only controls than the console's list did (AF-IN-02 alone).
    expect(serviceNative).toContain("AF-IN-02");
    expect(serviceNative.length).toBeGreaterThan(1);
    for (const id of serviceNative) expect(nativeOnly([id], read), id).toBe(true);
    for (const c of served.body.controls.filter((c) => (c.covers_kinds as string[]).some((k) => k !== "native"))) expect(nativeOnly([String(c.id)], read), String(c.id)).toBe(false);
  });

  it("a baseline policy resting on controls the service calls native-only reads not enforced for external workloads, though the console's list misses them", () => {
    const read = controlsOf(served.body);
    const p = BASELINE.find((x) => x.controls.length > 0 && x.controls.every((id) => serviceNative.includes(id)) && !x.controls.every((id) => id === "AF-IN-02"))!;
    expect(p).toBeDefined();
    expect(nativeOnly(p.controls)).toBe(false); // the fallback list alone would not mark it
    expect(baselineStanding(p.controls, read)).toMatchObject({ all: false, external: NOT_FOR_EXTERNAL });
    expect(textOf(html(createElement(Row, { p, status: read, rules: null, open: false, onToggle: () => {} })))).toContain(NOT_FOR_EXTERNAL);
  });

  it("where a row states the field, the service wins over the list, both ways; [] (no rule) is not native-only", () => {
    const widened = controlsOf({ controls: served.body.controls.map((c) => (c.id === "AF-IN-02" ? { ...c, covers_kinds: ["native", "attached"] } : c.id === "AF-AC-01" ? { ...c, covers_kinds: [] } : c)) });
    expect(nativeOnly(["AF-IN-02"], widened)).toBe(false);
    expect(nativeOnly(["AF-AC-01"], widened)).toBe(false);
  });

  it("I2's recorded answer has no covers_kinds: the console's list decides, row by row", () => {
    expect([i2.request, i2.status]).toEqual(["GET /api/controls", 200]);
    expect(i2.body.controls.some((c) => "covers_kinds" in c)).toBe(false);
    const read = controlsOf(i2.body);
    expect(read.byId.get("AF-IN-02")!.coversKinds).toBeNull();
    expect(nativeOnly(["AF-IN-02"], read)).toBe(true);
    expect(nativeOnly(["AF-IN-01"], read)).toBe(false);
    // A row without the field falls back even when other rows state it.
    const mixed = controlsOf({ controls: served.body.controls.map((c) => (c.id === "AF-IN-02" ? Object.fromEntries(Object.entries(c).filter(([k]) => k !== "covers_kinds")) : c)) });
    expect(nativeOnly(["AF-IN-02"], mixed)).toBe(true);
  });

  it("the guardrail modal and the baseline rows judge with the read they already hold (no second request)", () => {
    const g = readFileSync(join(__dirname, "..", "..", "components", "guardrails.tsx"), "utf8");
    expect(g).toMatch(/nativeOnly\(openGuardrail\.implementedBy, status\)/);
    const lib = readFileSync(join(__dirname, "..", "..", "lib", "controls-status.ts"), "utf8");
    expect(lib).toMatch(/const external = nativeOnly\(carriers, read\) \? NOT_FOR_EXTERNAL : null;/);
  });
});
