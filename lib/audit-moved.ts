import type { AuditEvent } from "@/lib/api/access-ui";
import { valueWords } from "@/lib/waiting";

/** What an audit event changed, one line for each field that moved: the old value and the new one. Pure. */

export interface Moved {
  path: string;
  label: string;
  from: string;
  to: string;
}

const LABEL: Record<string, string> = {
  value: "New number", amount: "New number", act: "At the limit", starting: "At its starting value", cost_per_day_usd: "Dollars a day", day_limit_usd: "Dollars a day", tokens_per_day: "Tokens a day",
  requests_per_minute: "Requests a minute", rate_per_minute: "Requests a minute", amount_usd: "Dollars", max_minutes: "Longest sign-in (minutes)", idle_minutes: "Signed out when idle (minutes)",
};
const plain = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const words = (v: unknown): string => (typeof v === "number" ? v.toLocaleString("en-GB", { maximumFractionDigits: 6 }) : valueWords(v));

export function movedIn(e: Pick<AuditEvent, "before" | "after">): Moved[] {
  const out: Moved[] = [];
  const walk = (was: unknown, now: unknown, path: string[]) => {
    if (JSON.stringify(was) === JSON.stringify(now)) return;
    if ((plain(was) || plain(now)) && (plain(was) || was === undefined || was === null) && (plain(now) || now === undefined || now === null) && !(path.length && (was === null || now === null))) {
      const [a, b] = [plain(was) ? was : {}, plain(now) ? now : {}];
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[k], b[k], [...path, k]);
      return;
    }
    const last = path[path.length - 1];
    const name = LABEL[last] ?? path.join(" ").replace(/_/g, " ");
    out.push({ path: path.join("."), label: name[0].toUpperCase() + name.slice(1), from: words(was), to: words(now) });
  };
  if (e.before || e.after) walk(e.before ?? {}, e.after ?? {}, []);
  return out;
}
