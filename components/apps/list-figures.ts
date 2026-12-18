/**
 * The totals over the Apps and agents list (row 29): Blocked, Controls fired and Spend over 30 days, summed over every
 * row the registers answered, never over the filtered rows. Controls fired and Spend are each registered chatbot's or RAG
 * app's own 30 days (the `activity` its row on GET /api/applications carries). A figure some rows could not give is
 * marked partial and says how many; a total with nothing known is "not read" (or "no price set"), never 0. Pure.
 */
import { money } from "../applications-parts";
import { isBlocked, type AppRow } from "./rows";

export interface Figure {
  value: string;
  /** Some rows' figure is unknown (not read, or calls with no price set): the value is what the others add up to. */
  partial: boolean;
  /** One short line: what is counted, or what is missing. */
  note: string;
}

/** Its block is unknown: not blocked as far as was read, and its policy (where a block is held) was not read. */
export const blockUnknown = (r: AppRow): boolean => !isBlocked(r) && r.halves.policy === "unread" && (r.kind === "agent" || r.kind === "chatbot" || r.kind === "rag");

export function totalsOf(rows: readonly AppRow[]): { blocked: Figure; fired: Figure; spend: Figure } {
  const blocked = rows.filter(isBlocked).length;
  const blockUnread = rows.filter(blockUnknown).length;
  let unread = 0;
  const acts: NonNullable<NonNullable<AppRow["application"]>["activity"]>[] = [];
  for (const r of rows) {
    if (r.kind !== "chatbot" && r.kind !== "rag") continue;
    if (r.application?.source === "application") {
      if (r.application.activity) acts.push(r.application.activity);
      else unread += 1;
    } else if (r.halves.policy === "unread") unread += 1;
  }
  const fired = acts.reduce((s, a) => s + a.controls_fired, 0);
  const priced = acts.filter((a) => a.cost !== null);
  const unpricedApps = acts.filter((a) => a.cost === null);
  const unpricedCalls = unpricedApps.reduce((s, a) => s + a.unpriced, 0);
  const notRead = unread ? `${unread} not read` : "";
  return {
    blocked: {
      value: blockUnread && !blocked ? "not read" : String(blocked),
      partial: blockUnread > 0,
      note: blockUnread ? `${blockUnread} not read` : "every call refused",
    },
    fired: {
      value: unread && !acts.length ? "not read" : fired.toLocaleString("en-GB"),
      partial: unread > 0,
      note: notRead || "chatbots: refusals and screening hits",
    },
    spend: {
      value: !priced.length && (unread || unpricedApps.length) ? (unpricedApps.length ? "no price set" : "not read") : money(priced.reduce((s, a) => s + (a.cost ?? 0), 0)),
      partial: unread > 0 || unpricedApps.length > 0,
      note: [unpricedCalls ? `${unpricedCalls.toLocaleString("en-GB")} call${unpricedCalls === 1 ? "" : "s"} with no price set` : "", notRead].filter(Boolean).join(" · ") || "chatbots, through the gateway",
    },
  };
}

/**
 * What the Blocked and Paused filters say about what they could not check (row 1), or null: Paused when the fleet could
 * not be read is the failure, not an empty list; Blocked names the rows whose policy, where a block is held, was not read.
 */
export function filterNote(filter: string, rows: readonly AppRow[] | null, heldError: string): { text: string; tone: "err" | "warn" } | null {
  if (filter === "paused" && heldError) return { text: `Paused agents could not be read: ${heldError}`, tone: "err" };
  const unknown = filter === "blocked" && rows ? rows.filter(blockUnknown).length : 0;
  if (unknown) return { text: `${unknown} could not be checked: their policies were not read.`, tone: "warn" };
  return null;
}

/** The count a filter shows beside its name, or null when part of what it counts was not read (never a "(0)" for unknown). */
export function filterCount(filter: string, rows: readonly AppRow[] | null, shown: number, held: unknown): number | null {
  if (!rows) return null;
  if (filter === "paused" && held === null) return null;
  if (filter === "blocked" && rows.some(blockUnknown)) return null;
  return shown;
}
