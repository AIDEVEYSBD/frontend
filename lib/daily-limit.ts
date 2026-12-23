/** A workload's daily spending limit as the service states it (`daily_limit`), and whether it was filled in by default. Pure. */

export interface DailyLimit {
  amount_usd: number;
  per: "day" | "week" | "month";
  /** Filled in by the service because the registration brought no spending limit. */
  default: boolean;
  /** Whether its approver may change it as they approve it. */
  editable: boolean;
}

export function dailyLimitOf(v: unknown): DailyLimit | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  if (typeof o.amount_usd !== "number" || !(o.amount_usd > 0)) return null;
  return { amount_usd: o.amount_usd, per: o.per === "week" || o.per === "month" ? o.per : "day", default: o.default === true, editable: o.editable === true };
}

/** "$100 a day, filled in by default". */
export function dailyLimitWords(l: DailyLimit): string {
  return `$${l.amount_usd.toLocaleString("en-GB", { maximumFractionDigits: 6 })} a ${l.per}${l.default ? ", filled in by default" : ""}`;
}

/** Why a typed amount cannot be sent, or "". */
export const dailyLimitProblem = (typed: string): string => (Number(typed.trim()) > 0 && Number.isFinite(Number(typed.trim())) ? "" : "A number above 0.");

/** What an approval sends for it: the approver's amount when they changed a default one, else nothing. */
export function dailyLimitSent(l: DailyLimit | null, typed: string | null): { cost_per_day_usd?: number } {
  if (!l?.editable || typed === null || dailyLimitProblem(typed)) return {};
  const n = Number(typed.trim());
  return n === l.amount_usd ? {} : { cost_per_day_usd: n };
}
