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
  /** Whether a limit a person set would refuse those calls (the deployment's rule for models with no price). */
  set_refuses: boolean;
}

export function dailyLimitOf(v: unknown): DailyLimit | null {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  if (typeof o.amount_usd !== "number" || !(o.amount_usd > 0)) return null;
  return { amount_usd: o.amount_usd, per: o.per === "week" || o.per === "month" ? o.per : "day", default: o.default === true, editable: o.editable === true, no_price: Array.isArray(o.no_price) ? o.no_price.filter((m): m is string => typeof m === "string") : [], set_refuses: o.set_refuses === true };
}

/** "$100 a day, filled in by default". */
export function dailyLimitWords(l: DailyLimit): string {
  return `$${l.amount_usd.toLocaleString("en-GB", { maximumFractionDigits: 6 })} a ${l.per}${l.default ? ", filled in by default" : ""}`;
}

/** What an approver reads before setting an amount on something that uses a model with no price, or "". */
export function noPriceLine(l: DailyLimit): string {
  if (!l.default || l.no_price.length === 0) return "";
  const models = l.no_price.join(", ");
  return `This limit can't see calls to ${models}: no price is set.${l.editable && l.set_refuses ? " If you set the amount yourself, those calls are refused." : ""}`;
}

/** Why a typed amount cannot be sent, or "". */
export const dailyLimitProblem = (typed: string): string => (Number(typed.trim()) > 0 && Number.isFinite(Number(typed.trim())) ? "" : "A number above 0.");

/** What an approval sends for it: the amount the approver typed, the default's own too (they confirmed it), else nothing. */
export function dailyLimitSent(l: DailyLimit | null, typed: string | null): { cost_per_day_usd?: number } {
  if (!l?.editable || typed === null || dailyLimitProblem(typed)) return {};
  return { cost_per_day_usd: Number(typed.trim()) };
}
