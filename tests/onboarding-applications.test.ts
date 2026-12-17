import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Operator", email: "operator@example.com", sub: "sso:operator", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});

import { RegisterBar, RowActions } from "@/components/applications";
import type { Application } from "@/lib/api/l4";

/**
 * W-onboarding-O-01, as the design system draws buttons (components/ui.tsx, components/kit): the applications register
 * asks for no quiet or outlined variant. Two checks, because they prove different things. The render (below) proves
 * what a person sees: the neutral actions are the secondary button (a visible edge, never a bare label), Block is the
 * danger fill, Unblock the primary. The source check proves this page asks for no quiet or outlined variant.
 */

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);

/** Every `<button>` and `<a>` in the markup, with its class list and text. */
function controls(markup: string): { tag: string; cls: string; text: string }[] {
  return [...markup.matchAll(/<(button|a)\b([^>]*)>([\s\S]*?)<\/\1>/g)].map((m) => ({ tag: m[1], cls: /class="([^"]*)"/.exec(m[2])?.[1] ?? "", text: m[3].replace(/<[^>]+>/g, "").trim() }));
}

/** The design system's secondary button: transparent, with an edge that clears 3:1 (components/ui.tsx LOOK). */
const SECONDARY = /(^|\s)border-ghost(\s|$)/;
const DANGER = /(^|\s)bg-err(\s|$)/;
const PRIMARY = /(^|\s)bg-accent(\s|$)/;

const app = (over: Partial<Application> = {}): Application =>
  ({ id: "policy-desk", name: "Policy desk", class: "chatbot", source: "application", blocked: false, owner: "", autonomy: "", key_prefix: "", policy: { models: [], knowledge_stores: [] }, ...over }) as unknown as Application;

describe("the applications register draws the design system's buttons (W-onboarding-O-01)", () => {
  it("renders 'Every class' as a secondary button while a class filter is on, and nothing in its place without one", () => {
    const on = controls(html(createElement(RegisterBar, { off: false, shown: 1, total: 3, q: "", onQ: () => {}, filtered: true, onEveryClass: () => {} })));
    const every = on.find((c) => c.text === "Every class");
    expect(every?.tag).toBe("button");
    expect(every?.cls).toMatch(SECONDARY);
    expect(every?.cls).not.toMatch(DANGER);
    const off = controls(html(createElement(RegisterBar, { off: false, shown: 3, total: 3, q: "", onQ: () => {}, filtered: false, onEveryClass: () => {} })));
    expect(off.find((c) => c.text === "Every class")).toBeUndefined();
  });

  it("renders a row's Open and Agent as secondary, Block as danger and Unblock as primary", () => {
    const rows = [
      html(createElement(RowActions, { a: app(), busy: false, onOpen: () => {}, onToggle: () => {} })),
      html(createElement(RowActions, { a: app({ blocked: true }), busy: false, onOpen: () => {}, onToggle: () => {} })),
      html(createElement(RowActions, { a: app({ id: "sast", source: "workflow" }), busy: false, onOpen: () => {}, onToggle: () => {} })),
    ].flatMap(controls);
    expect(rows.map((c) => c.text)).toEqual(["Open", "Block", "Open", "Unblock", "Agent"]);
    for (const c of rows.filter((r) => r.text === "Open" || r.text === "Agent")) expect(c.cls, c.text).toMatch(SECONDARY);
    expect(rows.find((c) => c.text === "Block")?.cls).toMatch(DANGER);
    expect(rows.find((c) => c.text === "Unblock")?.cls).toMatch(PRIMARY);
  });

  it("asks the shell for no quiet or outlined variant anywhere in components/applications.tsx (source check)", () => {
    const src = readFileSync(join(process.cwd(), "components/applications.tsx"), "utf8");
    expect(src).not.toMatch(/variant="(quiet|outline)"/);
    expect(src).not.toMatch(/bg-transparent/);
  });
});
