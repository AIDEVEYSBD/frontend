import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** W3-shell-32 (W-onboarding-27, W-onboarding-72): the contrast of the dark tokens and the Approvals badge, from globals.css. */

const ROOT = join(__dirname, "..");
const css = readFileSync(join(ROOT, "app/globals.css"), "utf8");
const shell = readFileSync(join(ROOT, "components/shell/app-shell.tsx"), "utf8");

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** A token's value inside the first block whose selector line is `selector {`. */
function token(selector: string, name: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const block = css.slice(start, css.indexOf("\n}", start));
  const m = block.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i"));
  expect(m, `${selector} ${name}`).not.toBeNull();
  return m![1];
}

describe("contrast from the tokens (W3-shell-32)", () => {
  it("the dark subtree's quiet text tiers clear 4.5:1 on its canvas, surface and raise", () => {
    const dark = '[data-theme="dark"]';
    for (const fg of ["--t-fg-4", "--t-fg-5"]) {
      for (const bg of ["--t-canvas", "--t-surface", "--t-raise"]) {
        expect(ratio(token(dark, fg), token(dark, bg)), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("no dark block nobody can reach: the page pins light, so a prefers-color-scheme dark block would be dead theme code", () => {
    expect(readFileSync(join(ROOT, "app/layout.tsx"), "utf8")).toMatch(/data-theme="light"/);
    expect(css).not.toMatch(/prefers-color-scheme:\s*dark/);
  });

  it("My access and Sign out are white on the sidebar's own steps, at rest and on hover, in light and dark", () => {
    const button = shell.match(/const SIDE_BUTTON = `[^`]*`/)?.[0] ?? "";
    expect(button).toContain("SIDE_RAISED");
    expect(button).toContain("text-white ");
    expect(button).toContain("SIDE_FOCUS");
    expect(shell.match(/className=\{SIDE_BUTTON\}>(My access|Sign out)</g)).toHaveLength(2);
    const steps = [...shell.match(/const SIDE_RAISED = "[^"]*"/)![0].matchAll(/white_(\d+)%/g)].map((m) => Number(m[1]) / 100);
    expect(steps).toHaveLength(2);
    // The first block that holds the sidebar's own token, for each theme.
    const sides = [...css.matchAll(/--t-side:\s*(#[0-9a-f]{6})/gi)].map((m) => m[1]);
    expect(sides).toHaveLength(2);
    const mix = (hex: string, w: number) => "#" + [1, 3, 5].map((i) => Math.round(255 * w + parseInt(hex.slice(i, i + 2), 16) * (1 - w)).toString(16).padStart(2, "0")).join("");
    for (const side of sides) {
      for (const w of steps) expect(ratio("#ffffff", mix(side, w)), `${side} ${w}`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(mix(side, 0.7), side), "the focus ring").toBeGreaterThanOrEqual(3);
      expect(ratio(mix(side, 0.65), side), "the role under the name").toBeGreaterThanOrEqual(4.5);
    }
  });

  it("the Approvals count is white on a red that clears 4.5:1", () => {
    const badge = shell.match(/className="tnum min-w-5[^"]*"/)?.[0] ?? "";
    expect(badge).toContain("bg-brand-fill");
    expect(badge).toContain("text-white");
    expect(css).toMatch(/--color-brand-fill:\s*var\(--t-brand-fill/);
    const fill = css.match(/--t-brand-fill:\s*(#[0-9a-f]{6})/i)![1];
    expect(ratio("#ffffff", fill)).toBeGreaterThanOrEqual(4.5);
  });
});
