import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { GuardianHeader, guardianWatching, limitsButton, limitsNote, perRunLimits } from "@/components/guardian";
import { limitsOf, type LimitView } from "@/lib/api/security-ui";
import { html, textOf } from "./harness";

/**
 * The Run limits page never says "watching nothing" while a per-run limit can hold a run (W3-security-ui-36, D3-3), over
 * answers recorded from the I2 service (fixtures/i2, record_i2.py): GET /api/guardian with no guardian limit (enabled false),
 * and a per-run steps limit added to the limits table (POST /api/limits).
 */

vi.mock("@/lib/use-session", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/use-session")>()), useSession: () => ({ session: null, loaded: true, can: () => true, signOut: async () => {} }) }));

const fx = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", `${name}.json`), "utf8")) as { request: string; status: number; body: Record<string, unknown> };

describe("the guardian header follows what is watched (W3-security-ui-36)", () => {
  const view = { enabled: fx("guardian").body.enabled as boolean };
  const perRun = perRunLimits(limitsOf({ items: [fx("guardian-run-limit").body, ...(fx("limits").body.items as unknown[])] })!.items)!;

  it("the recorded state: no guardian limit, one per-run limit set", () => {
    expect(view.enabled).toBe(false);
    expect(perRun.map((l) => [l.metric, l.window_type])).toEqual([["steps", "per_run"]]);
  });

  it("with per-run limits set and no guardian limit, the header reads neither \"no limit set\" nor \"watching nothing\"", () => {
    const text = textOf(html(createElement(GuardianHeader, { view, perRun })));
    expect(text).toContain("watching 1 per-run limit");
    expect(text).not.toMatch(/no (per-run )?limit set|watching nothing/);
    expect(guardianWatching(view, perRun)!.line).not.toMatch(/nothing/);
  });

  it("with nothing set it still reads \"no per-run limit set\"; an unread limits table is never read as none", () => {
    expect(textOf(html(createElement(GuardianHeader, { view, perRun: [] })))).toContain("no per-run limit set");
    expect(guardianWatching(view, [])!.line).toBe("no per-run limit set");
    expect(guardianWatching(view, null)!.label).toBe("no guardian limit set");
    expect(guardianWatching({ enabled: true }, [])!.label).toBe("watching");
  });

  it("a disabled per-run limit holds nothing", () => {
    expect(perRunLimits([{ ...perRun[0], disabled: true }])).toEqual([]);
  });
});

describe("a per-run limit means what the guardian's pass acts on (W3-security-ui-V1-05)", () => {
  const steps = fx("guardian-run-limit").body as unknown as LimitView;

  it("a per-run cost limit is not counted: the guardian measures steps, duration and retries only", () => {
    const cost = { ...steps, id: "lim-cost", metric: "cost_usd", code: "limit_cost_usd" };
    expect(perRunLimits([cost])).toEqual([]);
    const text = textOf(html(createElement(GuardianHeader, { view: { enabled: false }, perRun: perRunLimits([cost]) })));
    expect(text).toContain("no per-run limit set");
    expect(text).not.toMatch(/watching 1 per-run limit/);
  });

  it("steps, duration and retries limits are counted, whatever their window", () => {
    const three = (["steps", "duration_s", "retries"] as const).map((metric, i) => ({ ...steps, id: `lim-${i}`, metric, window_type: i === 2 ? "fixed" : "per_run" }));
    expect(perRunLimits(three)!.map((l) => l.metric)).toEqual(["steps", "duration_s", "retries"]);
  });
});

describe("the guardian header over screening's corrected view() (W3-screening-06 shape)", () => {
  it("enabled once a per-run limit or the judge is in force; the judge is named when on", () => {
    expect(guardianWatching({ enabled: true, judge: "off" }, null)!.label).toBe("watching");
    expect(guardianWatching({ enabled: true, judge: "on" }, null)!.label).toBe("watching · model judge on");
    expect(guardianWatching({ enabled: false, judge: "on" }, [])!.label).toBe("watching · model judge on");
    expect(guardianWatching({ enabled: false, judge: "off" }, [])!.label).toBe("no per-run limit set");
  });
});

describe("what happens to a change to the per-run limits", () => {
  it("applies at once where one admin is enough, and the button saves", () => {
    expect(limitsNote(false)).toBe("Changes apply at once. An empty limit only alerts, at its starting value.");
    expect(limitsButton(1, false)).toBe("Save 1 change");
  });
  it("goes to review where a second person is asked for", () => {
    expect(limitsNote(true)).toContain("waits for a second admin");
    expect(limitsButton(2, true)).toBe("Propose 2 changes");
  });
  it("claims neither while it is not known", () => {
    expect(limitsNote(null)).toBe("An empty limit only alerts, at its starting value.");
    expect(limitsButton(0, null)).toBe("No changes");
  });
});
