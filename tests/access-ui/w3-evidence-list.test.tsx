import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * W3-access-ui-18 (drill_audit): /evidence has a list whose rows drill down. The list is the controls catalogue as the
 * service answers `GET /api/controls` (tests/fixtures/l9-captures.json "controls", recorded from the backend); a row is a
 * button that opens the control's pack in the shared modal, whose footer is "Go to page" to /evidence?control=<id>.
 */
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), usePathname: () => "/evidence", useRouter: () => ({ push: () => {} }) }));
vi.mock("@/components/drill", async (orig) => ({
  ...(await orig<typeof import("@/components/drill")>()),
  DrillModal: ({ title, href, children }: { title: ReactNode; href?: string; children: ReactNode }) =>
    createElement("div", { role: "dialog", "aria-modal": "true" }, createElement("h2", null, title), children, href ? createElement("a", { href }, "Go to page") : null),
}));

const { ControlPacks, ControlPackModal } = await import("@/components/evidence");
const { catalogueOf } = await import("@/lib/api/l9");
const FX = JSON.parse(readFileSync(path.join(__dirname, "..", "fixtures", "l9-captures.json"), "utf-8"));
const catalogue = catalogueOf(FX.controls.body);
const ROOT = path.join(__dirname, "..", "..");

describe("W3-access-ui-18: Evidence has a list whose rows drill down", () => {
  it("W3-access-ui-18: every control of the recorded catalogue is a row button, its label long enough to read as a record", () => {
    const html = renderToStaticMarkup(createElement(ControlPacks, { controls: catalogue.controls }));
    const rows = html.match(/<li><button type="button"[^>]*>/g) ?? [];
    expect(catalogue.controls.length).toBeGreaterThan(10);
    expect(rows).toHaveLength(catalogue.controls.length);
    for (const c of catalogue.controls) expect(html).toContain(c.id);
    expect(html).toContain(`${catalogue.controls.length} controls · the last 30 days`);
  });
  it("W3-access-ui-18: a row's modal builds that control's pack and offers Go to page, never a navigation", () => {
    const c = catalogue.controls[0];
    const html = renderToStaticMarkup(createElement(ControlPackModal, { control: c, onClose: () => {} }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain(`Evidence pack · ${c.id}`);
    expect(html).toContain(`href="/evidence?control=${encodeURIComponent(c.id)}"`);
    expect(html).toContain("Go to page");
    expect(html).toContain("Building the pack…");
  });
  it("W3-access-ui-18: the row opens the modal in place (state), and the page shows the list while no pack is built", () => {
    const src = readFileSync(path.join(ROOT, "components/evidence.tsx"), "utf-8");
    expect(src).toMatch(/onClick=\{\(\) => setOpen\(c\)\}/);
    expect(src).toMatch(/\{open && <ControlPackModal control=\{open\} onClose=\{\(\) => setOpen\(null\)\} \/>\}/);
    expect(src).toMatch(/\{catalogue && <ControlPacks controls=\{catalogue\.controls\} \/>\}/);
    expect(src).not.toMatch(/router\.push|window\.location/);
  });
  it("W3-access-ui-18: an empty catalogue says so", () => {
    expect(renderToStaticMarkup(createElement(ControlPacks, { controls: [] }))).toContain("The catalogue lists no control.");
  });
});
