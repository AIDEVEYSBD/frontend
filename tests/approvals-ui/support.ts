/**
 * Shared helpers for the approvals-ui render tests (node environment, `renderToStaticMarkup`). The drill modal
 * portals into the page after mount, which static rendering never reaches, so the tests stand it in with a plain
 * `role="dialog"` box that renders its title, subtitle and children in place (`vi.mock("@/components/drill", ...)`).
 */
import { createElement, type ReactElement, type ReactNode } from "react";
import { keepsNoteOf } from "./i2-inbox";
import { renderToStaticMarkup } from "react-dom/server";
import { serviceItems, type InboxItem } from "@/components/inbox/model";

/** The drill modal stand-in: a dialog box with its title, subtitle, "Go to page" link, body and footer. */
export function DrillModal({ title, subtitle, href, children, foot }: { title: ReactNode; subtitle?: ReactNode; href?: string; children?: ReactNode; foot?: ReactNode }) {
  return createElement("div", { role: "dialog", "aria-modal": "true", "data-href": href ?? "" }, createElement("h2", null, title), subtitle ? createElement("p", null, subtitle) : null, children, foot);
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

/** Decode the entities `renderToStaticMarkup` writes into attribute values. */
const unescape = (v: string): string => v.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

/**
 * Whether the button with this label is off for a reason (W3-approvals-ui-02): `disabled`, or shell's Button way for a
 * missing permission (W-shell-39), `aria-disabled="true"` with the reason as its `title` or `aria-describedby` text. With
 * `reason`, that reason must be the one given. False for an enabled button; throws when there is no such button, so a
 * control that vanished never reads as "off".
 */
export function offWithReason(markup: string, label: string, reason?: string): boolean {
  // The reason's own text sits inside the button as a screen-reader span; the label is the rest.
  const labelOf = (inner: string) => textOf(inner.replace(/<span[^>]*class="sr-only"[^>]*>[\s\S]*?<\/span>/g, ""));
  const m = [...markup.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].find((x) => labelOf(x[2]) === label);
  if (!m) throw new Error(`no button labelled "${label}"`);
  const attrs = m[1];
  const native = /\sdisabled(=""|\s|>|$)/.test(attrs + " ");
  const aria = /\saria-disabled="true"/.test(attrs);
  if (!native && !aria) return false;
  const title = unescape(/\stitle="([^"]*)"/.exec(attrs)?.[1] ?? "");
  const describedBy = /\saria-describedby="([^"]*)"/.exec(attrs)?.[1];
  const described = describedBy ? textOf(new RegExp(`id="${describedBy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>([\\s\\S]*?)<\/`).exec(markup)?.[1] ?? "") : "";
  if (aria && !title && !described) return false;
  return reason === undefined || title.includes(reason) || described.includes(reason);
}

/** A waiting item as the service's `GET /api/inbox` sends it. */
export function served(kind: string, id: string, extra: Record<string, unknown> = {}): InboxItem {
  // `keeps_note` as the I2 service serves it for the kind (approvals/inbox.py `_NOTE_KEPT`), unless the test gives its own.
  return serviceItems([{ kind, id, title: `${kind} ${id}`, subject: { type: "workload", id: "claims-bot", name: "Claims bot" }, can_answer: true, keeps_note: keepsNoteOf(kind), ...extra }])[0];
}

/** The handlers every answer dialog takes, doing nothing. */
export const noop = { onClose() {}, onAnswered() {}, onReload() {} };
