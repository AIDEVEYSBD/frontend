"use client";

import { useEffect, useRef } from "react";
import { nobodyReason, serviceItems, type Kind } from "@/components/inbox/model";
import { useResource, type Resource } from "@/components/shell/resource";

/**
 * Whether the signed-in person may approve something that waits, on any page that draws Approve. The answer is the service's own
 * (`can_answer`, `why_not` of `GET /api/inbox?kind=`), the one the Approvals inbox shows: it follows the deployment's
 * second-person setting, the person's roles and who proposed it. The console never works it out from names.
 */

const sentence = (s: string): string => {
  const t = s.trim().replace(/\.$/, "");
  return t ? `${t[0].toUpperCase()}${t.slice(1)}.` : "";
};

/** The service's reason as shown. Most of its sentences name who approves instead; one that does not is completed. */
const withWho = (why: string, act: "approve" | "admit"): string => {
  const said = sentence(why || `You may not ${act} it`);
  return /\b(another|someone|somebody|second)\b/i.test(said) ? said : `${said} Another platform admin can ${act} it.`;
};

/**
 * Why this person may not admit a connector's rule, or "" when they may: the row's own `can_answer` and `why_not` (a connector has no
 * inbox item). A service that does not send them yet refuses the rule's author whatever its settings, so that is what is said then.
 */
export function whyNotAdmit(c: { can_answer?: boolean | null; why_not?: string | null; rule: { by: { sub: string } | null } }, sub: string | undefined): string {
  if (typeof c.can_answer === "boolean") return c.can_answer ? "" : withWho(c.why_not ?? "", "admit");
  return sub && c.rule.by?.sub === sub ? "You wrote this rule, so another platform admin must admit it." : "";
}

/** Said of an item the inbox does not hold: it is answered elsewhere, or no longer waits. */
export const NOT_LISTED = "The approvals inbox does not list it as waiting for you.";

/** Why Approve is off for one item, or "" when this person may approve it. */
export function whyNotApprove(inbox: Pick<Resource<unknown>, "data" | "error">, kind: Kind, id: string): string {
  if (inbox.data === undefined) return inbox.error ? `Whether you may approve it could not be read: ${inbox.error.text}` : "Checking whether you may approve it.";
  const list = (inbox.data as { items?: unknown } | null)?.items;
  const item = serviceItems(Array.isArray(list) ? list : []).find((i) => (i.kind === kind || (kind === "workload" && i.kind === "attachment")) && i.id === id);
  if (!item) return NOT_LISTED;
  if (item.nobody_can_answer === true) {
    // The service lists each reason after how many people were asked; this person's own is already said once.
    const [own, all] = [item.why_not ?? "", nobodyReason(item.nobody_why)];
    const rest = own && all.endsWith(`: ${own}`) ? all.slice(0, -own.length - 2) : all;
    return `${sentence(own)} Nobody can approve it now${rest ? `: ${sentence(rest)}` : "."}`.trim();
  }
  if (item.can_answer !== false) return "";
  return withWho(item.why_not ?? "", "approve");
}

/** The inbox's answer for the waiting items of one kind, asked only while `waiting`, and again when `version` (what the page last read) moves. */
export function useMayApprove(kind: Kind, waiting: boolean, version: unknown = null): (id: string) => string {
  const inbox = useResource<unknown>(waiting ? `/api/inbox?kind=${kind}` : null);
  const { reload } = inbox;
  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    if (waiting) reload();
  }, [version, waiting, reload]);
  return (id) => whyNotApprove(inbox, kind, id);
}
