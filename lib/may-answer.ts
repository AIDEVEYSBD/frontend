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

/** Why Approve is off for one item, or "" when this person may approve it. */
export function whyNotApprove(inbox: Pick<Resource<unknown>, "data" | "error">, kind: Kind, id: string): string {
  if (inbox.data === undefined) return inbox.error ? `Whether you may approve it could not be read: ${inbox.error.text}` : "Checking whether you may approve it.";
  const list = (inbox.data as { items?: unknown } | null)?.items;
  const item = serviceItems(Array.isArray(list) ? list : []).find((i) => (i.kind === kind || (kind === "workload" && i.kind === "attachment")) && i.id === id);
  if (!item) return "The approvals inbox does not list it as waiting for you.";
  if (item.nobody_can_answer === true) return `${sentence(item.why_not ?? "")} Nobody can approve it now${item.nobody_why ? `: ${sentence(nobodyReason(item.nobody_why))}` : "."}`.trim();
  if (item.can_answer !== false) return "";
  const why = sentence(item.why_not || "You may not approve it");
  // Most of the service's sentences name who approves instead; one that does not is completed.
  return /\b(another|someone|second)\b/i.test(why) ? why : `${why} Another platform admin can approve it.`;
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
