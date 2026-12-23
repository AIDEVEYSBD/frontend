import { exactUsd } from "@/lib/api/security-ui";
import { RUNS_HIDDEN, seesSome } from "@/lib/runs-hidden";

/**
 * An app's own limits and what it used of each (`GET /api/workloads/{id}/spending`, budgets/own.py), and the restart of
 * the count its money limits keep (`POST .../spending/restart`). A use the service does not know is null here and "Not
 * known" on the page, never 0. Pure.
 */

export interface OwnLimit {
  key: string;
  /** What is counted: `cost_usd`, `tokens`, `requests`, `tool_calls`, ... */
  metric: string;
  amount: number;
  /** The window: `day` (any 24 hours), `week`, `month`, `run`, ... */
  per: string;
  used: number | null;
  /** What it used is not told, because the reader sees none of the app's runs (`runs_hidden`). */
  hidden?: boolean;
  left: number | null;
  reached: boolean;
  /** When enough old use has left the window; null while not reached, or when it cannot be said. */
  room_at: string | null;
  /** An approver's raise that is in force now. */
  raised_to: number | null;
  /** Calls the limit cannot count, because no price is set: how many, or true when only that is known. */
  uncounted: number | boolean;
  set_in: string;
  limit_id: string | null;
  lowest: boolean;
  closest: boolean;
  /** Its count starts again with "Start counting again from now" (money limits). */
  restartable: boolean;
}

export interface Spending {
  workload_id: string;
  name: string;
  as_of: string;
  limits: OwnLimit[];
  /** What is stored as its limits can't be read: its calls are refused until they are set again. */
  unread: boolean;
  counting_since: string;
  restarted_by: string;
  /** What the service counted when the count started again (at the approval). */
  restarted_used_usd: number | null;
  may_restart: boolean;
  /** Who can raise a limit, by name. */
  raisers: string[];
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export const spendingPath = (id: string): string => `/api/workloads/${encodeURIComponent(id)}/spending`;

/** The answer read, or a thrown sentence: one without its limits is a failed read, never "no limit". */
export function spendingOf(body: unknown): Spending {
  const o = obj(body);
  if (!Array.isArray(o.limits)) throw new Error("the service answered without the list of limits.");
  const limits = o.limits.map(obj).map((l): OwnLimit => {
    const amount = num(l.amount);
    if (amount === null || !text(l.metric)) throw new Error("the service listed a limit without its figure.");
    return {
      key: text(l.key) || `${text(l.metric)}:${text(l.per)}:${text(l.limit_id)}`,
      metric: text(l.metric),
      amount,
      per: text(l.per),
      used: num(l.used),
      hidden: seesSome(l),
      left: num(l.left),
      reached: l.reached === true,
      room_at: text(l.room_at) || null,
      raised_to: num(l.raised_to),
      uncounted: l.uncounted === true ? true : (num(l.uncounted) ?? false),
      set_in: text(l.set_in),
      limit_id: text(l.limit_id) || null,
      lowest: l.lowest === true,
      closest: l.closest === true,
      restartable: l.restartable === true,
    };
  });
  return {
    workload_id: text(o.workload_id),
    name: text(o.name),
    as_of: text(o.as_of),
    limits,
    unread: o.unread === true,
    counting_since: text(o.counting_since),
    restarted_by: text(o.restarted_by),
    restarted_used_usd: num(o.restarted_used_usd),
    may_restart: o.may_restart === true,
    raisers: Array.isArray(o.raisers) ? o.raisers.filter((r): r is string => typeof r === "string" && r !== "") : [],
  };
}

const isMoney = (metric: string): boolean => metric.endsWith("usd");

/** An amount of what a limit counts: dollars to the cent, below a dollar as far as they are recorded; "Not known" for null. */
export function amountWords(metric: string, v: number | null): string {
  if (v === null) return "Not known";
  if (!isMoney(metric)) return v.toLocaleString("en-GB", { maximumFractionDigits: 2 });
  if (Math.abs(v) < 1) return exactUsd(v);
  return v.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
}

const COUNTED: Record<string, string> = { cost_usd: "Dollars", tokens: "Tokens", requests: "Requests", tool_calls: "Tool calls", tool_cost_usd: "Dollars on tools", searches: "Knowledge searches", run_starts: "Runs started", sub_runs: "Sub-runs started", open_runs: "Runs open at once", open_sub_runs: "Sub-runs open at once in", open_tool_calls: "Tool calls at once in", steps: "Steps", duration_s: "Seconds", retries: "Retries", refusals: "Refusals" };

/** "Dollars a day", as Edit policy calls it. */
export function limitName(l: Pick<OwnLimit, "metric" | "per">): string {
  const what = COUNTED[l.metric] ?? (l.metric[0]?.toUpperCase() ?? "") + l.metric.slice(1).replace(/_/g, " ");
  return l.per ? `${what} ${l.per === "hour" ? "an" : "a"} ${l.per}` : what;
}

/** The figure in force: an approver's raise while it lasts, else the limit's own. */
export const inForce = (l: Pick<OwnLimit, "amount" | "raised_to">): number => l.raised_to ?? l.amount;

/** What is left, or by how much it is over. */
export function leftWords(l: Pick<OwnLimit, "metric" | "used" | "left" | "amount" | "raised_to" | "hidden">): string {
  if (l.hidden) return RUNS_HIDDEN;
  if (l.used === null) return "What is left is not known";
  const left = l.left ?? inForce(l) - l.used;
  return left < 0 || l.used > inForce(l) ? `${amountWords(l.metric, Math.max(-left, l.used - inForce(l)))} over` : `${amountWords(l.metric, left)} left`;
}

/** "Ada, Grace and 2 more". */
export function raisersWords(names: string[]): string {
  if (!names.length) return "A platform admin can raise it.";
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  const list = more ? `${shown.join(", ")} and ${more} more` : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} or ${shown[shown.length - 1]}` : shown[0];
  return `${list} can raise it.`;
}
