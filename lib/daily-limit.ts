/** A workload's daily spending limit as the service states it (`daily_limit`), and whether it was filled in by default. Pure. */

export interface DailyLimit {
  amount_usd: number;
  per: "day" | "week" | "month";
  /** Filled in by the service because the registration brought no spending limit. */
  default: boolean;
  /** Whether its approver may change it as they approve it. */
  editable: boolean;
  /** Its models with no price: a default cannot count calls to them. */
  no_price: string[];
  /** Where it is changed: in the policy, or as a limit of its own under Run limits (`limit_id`). */
  set_in?: "policy" | "run_limits";
  limit_id?: string | null;
}

/** An approved one whose limit stands under Run limits: its policy takes no second one (409 `daily_limit_elsewhere`). */
export const setElsewhere = (l: DailyLimit | null): l is DailyLimit => l?.set_in === "run_limits" && !l.editable;

export function dailyLimitOf(v: unknown): DailyLimit | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  if (typeof o.amount_usd !== "number" || !(o.amount_usd > 0)) return null;
  return { amount_usd: o.amount_usd, per: o.per === "week" || o.per === "month" ? o.per : "day", default: o.default === true, editable: o.editable === true, no_price: Array.isArray(o.no_price) ? o.no_price.filter((m): m is string => typeof m === "string") : [], ...(o.set_in === "policy" || o.set_in === "run_limits" ? { set_in: o.set_in, limit_id: typeof o.limit_id === "string" ? o.limit_id : null } : {}) };
}

/** "$100 a day, filled in by default". */
export function dailyLimitWords(l: DailyLimit): string {
  return `$${l.amount_usd.toLocaleString("en-GB", { maximumFractionDigits: 6 })} a ${l.per}${l.default ? ", filled in by default" : ""}`;
}

/** What an approver reads when it uses a model with no price, or "". */
export function noPriceLine(l: DailyLimit): string {
  return l.no_price.length ? `This limit can't see calls to ${l.no_price.join(", ")}: no price is set.` : "";
}

/** Why a typed amount cannot be sent, or "". */
export const dailyLimitProblem = (typed: string): string => (Number(typed.trim()) > 0 && Number(typed.trim()) <= 100_000 ? "" : "A number above 0, at most 100,000.");

/** What an approval sends for it: the amount the approver read (another one now is refused), and the one they typed. */
export function dailyLimitSent(l: DailyLimit | null, typed: string | null): { daily_limit_read?: number; cost_per_day_usd?: number } {
  if (!l) return {};
  const read = { daily_limit_read: l.amount_usd };
  return !l.editable || typed === null || dailyLimitProblem(typed) ? read : { ...read, cost_per_day_usd: Number(typed.trim()) };
}
