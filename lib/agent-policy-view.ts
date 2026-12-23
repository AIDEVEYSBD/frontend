import type { AgentLimits, AttachedAgent } from "@/lib/attached";

/**
 * What an attached agent's policy editor and its read view share: the gate's words, the models and tiers on offer as
 * picker options, the routing rule the service checks (attachment register `_policy`: with an allow-list, the default
 * model and every fallback must be on it), and the limits with an explicit "Saros's default".
 */

export type Gate = AttachedAgent["gate_at"];

export const GATE_OPTIONS: { value: Gate; label: string }[] = [
  { value: "", label: "Never" },
  { value: "read", label: "Read and above" },
  { value: "write", label: "Write and above" },
  { value: "risky", label: "Risky and above" },
  { value: "destructive", label: "Destructive only" },
];

export const gateWords = (g: Gate | string): string => GATE_OPTIONS.find((o) => o.value === g)?.label ?? g;

/** The gate as a read view says it. */
export function gateLine(g: Gate | string): string {
  switch (g) {
    case "":
      return "Never: no call waits for a person";
    case "read":
      return "Every tool call waits for a person";
    case "write":
      return "Write, risky and destructive calls wait for a person";
    case "risky":
      return "Risky and destructive calls wait for a person";
    case "destructive":
      return "Destructive calls wait for a person";
    default:
      return g;
  }
}

/** The deployment's offered chat models and its tiers (GET /api/config `models`, `class_defaults`). */
export type Catalogue = { models: string[]; tiers: Record<string, string> };

/** A model or tier in words: "large tier (gemini-2.5-pro)", a model as its id, a name the deployment no longer offers marked so. */
export function modelWords(name: string, c: Catalogue | null): string {
  if (!name) return "The deployment's default";
  if (!c) return name;
  const tier = c.tiers[name];
  if (tier) return `${name} tier (${tier})`;
  return c.models.includes(name) ? name : `${name} (not offered now)`;
}

/** The models and tiers as options, tiers first; a stored name no longer offered stays, marked, so a save never drops it unseen. */
export function modelOptions(c: Catalogue, keep: readonly string[] = []): { value: string; label: string }[] {
  const out = [
    ...Object.entries(c.tiers)
      .filter(([, m]) => m)
      .map(([t]) => ({ value: t, label: modelWords(t, c) })),
    ...c.models.filter((m) => !c.tiers[m]).map((m) => ({ value: m, label: m })),
  ];
  for (const k of keep) if (k && !out.some((o) => o.value === k)) out.push({ value: k, label: modelWords(k, c) });
  return out;
}

/** The service's routing rule, said before it refuses: with an allow-list, the default and every fallback must be on it. */
export function routingProblem(d: { model: string; models: string[]; fallbacks: string[] }): string {
  if (!d.models.length) return "";
  const outside = [d.model, ...d.fallbacks].find((m) => m && !d.models.includes(m));
  return outside ? `${outside} is not among the allowed models: allow it, or pick another.` : "";
}

export const LIMITS: { name: keyof AgentLimits; label: string; whole: boolean }[] = [
  { name: "requests_per_minute", label: "Requests a minute", whole: true },
  { name: "tokens_per_day", label: "Tokens a day", whole: true },
  { name: "cost_per_day_usd", label: "Dollars a day", whole: false },
];

/** Why a typed limit cannot be saved, or "" (the service takes a whole number above 0 for requests and tokens, any above 0 for dollars). */
export function limitProblem(text: string, whole: boolean): string {
  const t = text.trim();
  if (!t) return "Enter a number, or choose Saros's default.";
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return "A number above 0, or Saros's default.";
  if (whole && !Number.isInteger(n)) return "A whole number above 0, or Saros's default.";
  return "";
}

/** A limit in words: "Saros's default", "can't be read" (stored damaged), "60", "200,000", "$5.00". */
export function limitWords(name: keyof AgentLimits, v: number | undefined): string {
  if (v === undefined || v === null) return "Saros's default";
  if (typeof v !== "number" || !(v > 0)) return "can't be read";
  return name === "cost_per_day_usd" ? `$${v.toFixed(2)}` : v.toLocaleString("en-GB");
}
