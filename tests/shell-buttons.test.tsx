import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Buttons: the shared Button (W-shell-39, W-shell-40) and every raw <button> in shell-owned files (W-shell-41, W-shell-64).
 */

const who = vi.hoisted(() => ({ permissions: ["view"] as string[] }));
vi.mock("@/lib/use-session", () => ({
  useSession: () => ({ session: { permissions: who.permissions, appRoles: ["auditor"] }, loaded: true, failure: null, can: () => false, signOut: async () => {} }),
}));
const { Button } = await import("@/components/ui");

const ROOT = join(__dirname, "..");

describe("Button carries what callers give it (W-shell-39)", () => {
  it("aria-* props reach the element", () => {
    const html = renderToStaticMarkup(<Button aria-label="Close the panel" aria-expanded={false} aria-controls="p1">x</Button>);
    expect(html).toContain('aria-label="Close the panel"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="p1"');
  });

  it("a button off for a missing permission stays hoverable and focusable, with the reason as its description", () => {
    const html = renderToStaticMarkup(<Button permission="configure" onClick={() => {}}>Save</Button>);
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toMatch(/\sdisabled=""/);
    expect(html).not.toContain("pointer-events-none");
    const describedBy = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(describedBy).toBeTruthy();
    expect(html).toContain(`id="${describedBy}" class="sr-only">Needs the &quot;configure&quot; permission. Your roles: auditor.</span>`);
    expect(html).toContain('title="Needs the &quot;configure&quot; permission. Your roles: auditor."');
  });

  it("a caller's disabled button with a title keeps it reachable the same way; without one it is plainly disabled", () => {
    const why = renderToStaticMarkup(<Button disabled title="Pick a model first">Run</Button>);
    expect(why).toContain('aria-disabled="true"');
    expect(why).toContain(">Pick a model first</span>");
    const plain = renderToStaticMarkup(<Button disabled>Run</Button>);
    expect(plain).toMatch(/\sdisabled=""/);
    expect(plain).not.toContain("aria-describedby");
  });
});

/** WCAG relative luminance of a #rrggbb colour, and the contrast ratio of two. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe("the neutral tone on white, and solid by default (W-shell-40)", () => {
  it("<Button> with no variant draws the solid class set", () => {
    expect(renderToStaticMarkup(<Button>Back</Button>)).toBe(renderToStaticMarkup(<Button variant="solid">Back</Button>));
  });

  it("the neutral button's edge reaches 3:1 against the white surface (WCAG 1.4.11), from the tokens in globals.css", () => {
    const css = readFileSync(join(ROOT, "app/globals.css"), "utf8");
    const light = css.slice(css.indexOf(':root,\n[data-theme="light"] {'), css.indexOf('[data-theme="dark"] {'));
    const token = (name: string) => new RegExp(`--t-${name}:\\s*(#[0-9a-fA-F]{6})`).exec(light)?.[1] ?? "";
    const html = renderToStaticMarkup(<Button>Refresh</Button>);
    expect(html).toContain("border-ghost");
    expect(css).toContain("--color-ghost: var(--t-fg-5);");
    expect(contrast(token("fg-5"), token("surface"))).toBeGreaterThanOrEqual(3);
    // The hairline it replaced did not (1.7:1).
    expect(contrast(token("line-strong"), token("surface"))).toBeLessThan(3);
  });
});

/* ── Every raw <button> in shell-owned files is solid, or a listed pattern with its reason (W-shell-41, W-shell-64) ──
   The console now follows the design system (components/kit), whose secondary, ghost and menu-row looks are not solid
   fills; those are the "kit" pattern below. */

const SHELL_FILES = [
  "components/application-dashboard.tsx", "components/ask-page.tsx", "components/ask.tsx", "components/assistant-cards.tsx",
  "components/assistant-thread.tsx", "components/assistant.tsx", "components/builder/controls.tsx", "components/chat-pane.tsx", "components/chat.tsx",
  "components/configuration.tsx", "components/dashboards-parts.tsx", "components/digest-chip.tsx", "components/dropdown.tsx", "components/filters.tsx",
  "components/forms.tsx", "components/overlays.tsx", "components/overview-parts.tsx", "components/pipeline-diagram.tsx", "components/pipeline.tsx",
  "components/select.tsx", "components/shell/app-shell.tsx", "components/templates.tsx", "components/ui.tsx", "components/versions.tsx", "components/window-pick.tsx",
];

/**
 * The patterns a raw <button> may take besides a solid fill, each with why the solid-button rule (an action button is
 * never outlined or transparent) does not apply to it:
 * - control: an ARIA radio, tab, checkbox, switch, combobox, option or menu item: a selector or form control on its own
 *   filled track or list, whose selected state is drawn solid (the window picker's chosen segment is bg-ink).
 * - text-link: an underlined phrase inside a sentence ("open at passage"): a link to something on the page.
 * - disclosure: a row that folds or unfolds its own section (aria-expanded): the section's heading.
 * - list-row: a row of a list that selects it or opens its drill-down modal (aria-current, or opening a modal):
 *   COMMON's drill-down rule; the row is the record, not an action.
 * - kit: a look from the design system (components/kit/kit.css) that is not a fill: the shared Button off with a reason
 *   (`offLook`, components/ui.tsx), and a ghost button or menu row, transparent with the hover fill (`hover:bg-hover`).
 */
type Kind = "solid" | "control" | "text-link" | "disclosure" | "list-row" | "kit";

function openingTags(source: string): { line: number; tag: string }[] {
  const out: { line: number; tag: string }[] = [];
  for (const m of source.matchAll(/<button\b/g)) {
    let i = m.index! + 7;
    let depth = 0;
    for (; i < source.length; i += 1) {
      const c = source[i];
      if (c === "{") depth += 1;
      else if (c === "}") depth -= 1;
      else if (c === ">" && depth === 0) break;
    }
    out.push({ line: source.slice(0, m.index).split("\n").length, tag: source.slice(m.index, i + 1) });
  }
  return out;
}

const OPAQUE = /\bbg-(ink|err|ok|warn|run|queue|raise|surface|field|canvas|sunken|brand|\[#[0-9a-f]+\]|\[color-mix[^\]]*\])(?![/\w-])/;

function kindOf(tag: string): Kind | null {
  if (OPAQUE.test(tag) || /\$\{(SIDE_RAISED|base)\}|\{SIDE_BUTTON\}/.test(tag) || /style=\{\{[^}]*background:/.test(tag)) return "solid";
  if (/role="(radio|tab|checkbox|switch|combobox|option|menuitem)"/.test(tag)) return "control";
  if (/[\s"`]underline[\s"`]/.test(tag)) return "text-link";
  if (/aria-expanded=/.test(tag)) return "disclosure";
  if (/aria-current=|setDrill\(|modal\.open\(|onSelect\?\.\(|open\(c\)|pick\(/.test(tag)) return "list-row";
  if (/className=\{offLook\}|[\s"`]hover:bg-hover[\s"`]/.test(tag)) return "kit";
  return null;
}

describe("raw buttons in shell-owned files", () => {
  it("each is solid or a listed pattern", () => {
    const offenders: string[] = [];
    const kinds: Record<string, number> = {};
    for (const f of SHELL_FILES) {
      for (const { line, tag } of openingTags(readFileSync(join(ROOT, f), "utf8"))) {
        const k = kindOf(tag);
        if (!k) offenders.push(`${f}:${line}`);
        else kinds[k] = (kinds[k] ?? 0) + 1;
      }
    }
    expect(offenders).toEqual([]);
    expect(kinds.solid).toBeGreaterThan(20);
  });

  it("the sidebar's Collapse and rail person buttons are opaque (W-shell-64)", () => {
    const src = readFileSync(join(ROOT, "components/shell/app-shell.tsx"), "utf8");
    expect(src).toMatch(/const SIDE_RAISED = "bg-\[color-mix\(in_srgb,white_8%,var\(--t-side\)\)\]/);
    const tags = openingTags(src).map((t) => t.tag);
    expect(tags.filter((t) => t.includes("${SIDE_RAISED}"))).toHaveLength(2);
  });

  it("the window picker's chosen segment is solid", () => {
    const src = readFileSync(join(ROOT, "components/window-pick.tsx"), "utf8");
    expect(src).toContain('value === w.id ? (inherited ? "bg-raise text-fg" : "bg-ink text-on-ink")');
  });
});
