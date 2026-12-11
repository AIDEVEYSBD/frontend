/**
 * Shared helpers for the approvals-ui render tests (node environment, `renderToStaticMarkup`). The drill modal
 * portals into the page after mount, which static rendering never reaches, so the tests stand it in with a plain
 * `role="dialog"` box that renders its title, subtitle and children in place (`vi.mock("@/components/drill", ...)`).
 */
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { serviceItems, type InboxItem } from "@/components/inbox/model";

/** The drill modal stand-in: a dialog box with its title, subtitle, "Go to page" link and body. */
export function DrillModal({ title, subtitle, href, children }: { title: ReactNode; subtitle?: ReactNode; href?: string; children?: ReactNode }) {
  return createElement("div", { role: "dialog", "aria-modal": "true", "data-href": href ?? "" }, createElement("h2", null, title), subtitle ? createElement("p", null, subtitle) : null, children);
}

/** Static markup of an element. */
export const html = (el: ReactElement): string => renderToStaticMarkup(el);

/** The visible text of markup, entities decoded and whitespace folded. */
export function textOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/** Each `<button>` in markup: its label and whether it is disabled. */
export function buttons(markup: string): { label: string; disabled: boolean }[] {
  return [...markup.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({ label: textOf(m[2]), disabled: /\sdisabled(=""|\s|>|$)/.test(m[1] + " ") }));
}

/** The button with this label (first match), or undefined. */
export const button = (markup: string, label: string) => buttons(markup).find((b) => b.label === label);

/** A waiting item as the service's `GET /api/inbox` sends it. */
export function served(kind: string, id: string, extra: Record<string, unknown> = {}): InboxItem {
  return serviceItems([{ kind, id, title: `${kind} ${id}`, subject: { type: "workload", id: "claims-bot", name: "Claims bot" }, can_answer: true, ...extra }])[0];
}

/** The handlers every answer dialog takes, doing nothing. */
export const noop = { onClose() {}, onAnswered() {}, onReload() {} };
