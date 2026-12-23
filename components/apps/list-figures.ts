/**
 * The totals over the Apps and agents list (row 29): Blocked, Controls fired and Spend over 30 days, summed over every
 * row the registers answered, never over the filtered rows. Controls fired is each registered chatbot's or RAG app's own
 * 30 days (the `activity` its row on GET /api/applications carries); Spend is the service's one figure over every call. A figure some rows could not give is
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

/** Which policy registers were not read (GET /api/applications, GET /api/attached): rows only they hold are then missing. */
export interface Unread {
  apps: boolean;
  attached: boolean;
}

const NONE_UNREAD: Unread = { apps: false, attached: false };

/** Its block is unknown: not blocked as far as was read, and its policy (where a block is held) was not read. */
export const blockUnknown = (r: AppRow): boolean => !isBlocked(r) && r.halves.policy === "unread" && (r.kind === "agent" || r.kind === "chatbot" || r.kind === "rag");

/** What every model call this person may read cost in 30 days: the Costs page's and the Overview's own figure (GET /api/applications `spend`). */
export interface Spend30 {
  calls: number;
  /** Null when there were calls and none had a price. */
  cost_usd: number | null;
  unpriced_calls: number;
  /** Of them, the calls the model gave no token count for: one stopped halfway has no cost to know, whatever its model's price. */
  tokens_unknown_calls: number;
}

function spendOf(s: Spend30 | null, testApps: number, hidden: boolean): Figure {
  if (!s) return { value: "not read", partial: true, note: "not read" };
  if (hidden && !s.calls) return { value: "Not shown", partial: true, note: "only for runs you can see" };
  const count = (n: number) => `${n.toLocaleString("en-GB")} call${n === 1 ? "" : "s"}`;
  const uncounted = Math.min(s.tokens_unknown_calls, s.unpriced_calls);
  const noPrice = s.unpriced_calls - uncounted;
  const said = noPrice ? `${count(noPrice)} with no price set` : uncounted ? `${count(uncounted)} stopped or without a token count` : `${s.calls.toLocaleString("en-GB")} model call${s.calls === 1 ? "" : "s"}${hidden ? " you can see" : ""}`;
  return {
    value: s.cost_usd !== null ? money(s.cost_usd) : noPrice ? "no price set" : "not known",
    partial: noPrice > 0 || hidden,
    note: `${said}${testApps ? ", test apps left out" : ""}`,
  };
}

/** Whether the register says the reader does not see this app's runs. */
export const runsHidden = (r: AppRow): boolean => Boolean(r.application?.runsHidden || r.register?.runsHidden || r.entry?.register?.runsHidden);

export function totalsOf(rows: readonly AppRow[], read: Unread = NONE_UNREAD, spend: Spend30 | null = null): { blocked: Figure; fired: Figure; spend: Figure } {
  const blocked = rows.filter(isBlocked).length;
  const blockUnread = rows.filter(blockUnknown).length;
  const policiesUnread = read.apps || read.attached;
  let unread = 0;
  let hidden = 0;
  const acts: NonNullable<NonNullable<AppRow["application"]>["activity"]>[] = [];
  for (const r of rows) {
    if (r.kind !== "chatbot" && r.kind !== "rag") continue;
    if (r.application?.source === "application") {
      if (r.application.activity) acts.push(r.application.activity);
      else if (r.application.runsHidden) hidden += 1;
      else unread += 1;
    } else if (r.halves.policy === "unread") unread += 1;
  }
  const fired = acts.reduce((s, a) => s + a.controls_fired, 0);
  // Apps whose runs the reader cannot see: left out of the sum, and said.
  const unseen = hidden ? `without ${hidden} whose runs you can't see` : "";
  const notRead = unread ? `${unread} not read` : read.apps ? "chatbots not read" : "";
  const appsUnknown = unread > 0 || read.apps;
  return {
    blocked: {
      value: (blockUnread || policiesUnread) && !blocked ? "not read" : String(blocked),
      partial: blockUnread > 0 || policiesUnread,
      note: blockUnread ? `${blockUnread} not read` : policiesUnread ? "policies not read" : "every call refused",
    },
    fired: {
      value: hidden && !acts.length ? "Not shown" : appsUnknown && !acts.length ? "not read" : fired.toLocaleString("en-GB"),
      partial: appsUnknown || hidden > 0,
      note: [notRead, unseen].filter(Boolean).join(", ") || "chatbots: refusals and screening hits",
    },
    // Any app whose runs the reader cannot see may have spent: the sum is then only of what they see.
    spend: spendOf(spend, rows.filter((r) => r.register?.test_app).length, rows.some(runsHidden)),
  };
}

/**
 * What the Blocked and Paused filters say about what they could not check (row 1), or null: Paused when the fleet could
 * not be read is the failure, not an empty list; Blocked names the rows whose policy, where a block is held, was not read.
 */
export function filterNote(filter: string, rows: readonly AppRow[] | null, heldError: string, read: Unread = NONE_UNREAD): { text: string; tone: "err" | "warn" } | null {
  if (filter === "paused" && heldError) return { text: `Paused agents could not be read: ${heldError}`, tone: "err" };
  if (filter !== "blocked") return null;
  const unknown = rows ? rows.filter(blockUnknown).length : 0;
  if (unknown) return { text: `${unknown} could not be checked: their policies were not read.`, tone: "warn" };
  if (read.apps || read.attached) return { text: "Some may be missing: the policies where a block is held were not read.", tone: "warn" };
  return null;
}

/** The count a filter shows beside its name, or null when part of what it counts was not read (never a "(0)" for unknown). */
export function filterCount(filter: string, rows: readonly AppRow[] | null, shown: number, held: unknown, read: Unread = NONE_UNREAD): number | null {
  if (!rows || filter === "retired") return null;
  if (filter === "paused" && held === null) return null;
  if (filter === "blocked" && (read.apps || read.attached || rows.some(blockUnknown))) return null;
  return shown;
}
