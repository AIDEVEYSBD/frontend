import { FINDING_STATUS_META } from "@/components/finding-marks";
import type { ShapeField } from "@/lib/api/results-view";
import { stamp } from "@/lib/when";
import { SHORT } from "../short-forms";
import { isSev, type ChipTone } from "../../kit/primitives";

/** How a value is written. Pure: the same words stand in the table, the filters, the charts and the finding. */

export const SEVERITY_ORDER = ["critical", "high", "medium", "low", "info"] as const;

/** The words of a field's label, lower case, without a plural s: "Source zones" is ["source", "zone"]. What the service adds in brackets to tell two labels apart is left out. */
export const wordsOf = (label: string): string[] =>
  label
    .replace(/\s*\([^()]*\)$/, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") ? (w.endsWith("ies") ? `${w.slice(0, -3)}y` : w.slice(0, -1)) : w));
export const lastWord = (label: string): string => wordsOf(label).at(-1) ?? "";

/** A name for a key the shape didn't describe (`fields_more`): its own last parts. */
export const labelOfKey = (key: string): string => {
  const own = key.replace(/^detail\./, "").split(".").map((p) => p.replace(/%2E/gi, ".").replace(/%3A/gi, ":").replace(/%25/g, "%")).join(" ");
  return sentence(own.replace(/_+/g, " ").trim()) || key;
};
const sentence = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

export const count = (n: number): string => n.toLocaleString("en-US");
export const plural = (n: number, one: string): string => `${count(n)} ${one}${n === 1 ? "" : "s"}`;

/** Tones the console already gives these words. Any other word is neutral. */
const TONES: Record<string, ChipTone> = {
  ...Object.fromEntries(Object.entries(FINDING_STATUS_META).map(([k, m]) => [k, m.tone === "err" || m.tone === "warn" || m.tone === "ok" ? m.tone : "neutral"])),
  verified: "ok", inferred: "warn", unverified: "err", passed: "ok", failed: "err", pending: "warn",
  // What a try showed: proven is as bad as confirmed.
  proven: "err",
};
const plain = (v: string): string => v.trim().toLowerCase().replace(/[\s-]+/g, "_");
export const toneOf = (v: string): ChipTone => (Object.hasOwn(TONES, plain(v)) ? TONES[plain(v)] : "neutral");
/** The severity a word names, or null: only its own five words count. */
export const severityOf = (v: unknown): (typeof SEVERITY_ORDER)[number] | null => {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return isSev(s) ? s : null;
};

/** Labels that name a place. */
export const PLACE = ["file", "path", "host", "hostname", "asset", "target", "url", "endpoint", "address", "device", "gateway", "repository", "repo", "source", "destination", "dest", "service", "zone", "resource", "bucket", "component", "package", "server", "account", "user", "region", "project"];
const AS_SENT = new Set([...PLACE, "protocol", "port", "method", "language", "command", "action", "branch", "tag", "group", "name", "owner"]);
/**
 * Plain lower case words ("unused", "admin_port_exposed") are written like the labels: "Unused", "Admin port exposed".
 * Anything that may be code stays as it was sent: a name of a place, a protocol, a short form, a digit, a dash, a capital.
 */
export function wordText(v: string, field?: Pick<ShapeField, "label">): string {
  if (field && AS_SENT.has(lastWord(field.label))) return v;
  if (/^[a-z]+([_ ][a-z]+)*$/.test(v)) return SHORT.test(v.split(/[_ ]/)[0]) ? v.replace(/_/g, " ") : sentence(v.replace(/_/g, " "));
  return v;
}

const COUNTED = /^(count|hit|total|byte|call|finding|rule|file|line|event|amount|record|request|package|host|run|download|session|user|install)$/;
const NAMED = /^(number|id|uid|port|year|by|start|end|code|version|ref)$/;
/** A number as sent; thousands are grouped only where the field counts something, never in a port, an id or a year. */
export function numberText(n: number, field?: Pick<ShapeField, "key" | "label" | "min" | "max">): string {
  if (field?.key === "confidence" && n >= 0 && n <= 1) return `${Math.round(n * 100)}%`;
  const all = field ? wordsOf(field.label) : [];
  const counts = all.some((w) => COUNTED.test(w)) && !all.some((w) => NAMED.test(w));
  return counts ? n.toLocaleString("en-US", { maximumFractionDigits: 20 }) : String(n);
}

export const yesNo = (v: unknown): string => (v === true || v === "true" ? "Yes" : "No");

/** One value of a field's `values`, for a filter, a tile or a bar. */
export function valueText(field: Pick<ShapeField, "key" | "label" | "kind" | "min" | "max" | "mixed">, value: string): string {
  if (field.key === "saros.status" && Object.hasOwn(FINDING_STATUS_META, value)) return FINDING_STATUS_META[value as keyof typeof FINDING_STATUS_META].label;
  if (field.kind === "yesno") return yesNo(value);
  if (field.kind === "number" && !field.mixed && value.trim() && Number.isFinite(Number(value))) return numberText(Number(value), field);
  if (field.kind === "date") return stamp(value) || value;
  const sev = severityOf(value);
  if (sev) return sentence(sev);
  // The items of a list stand as they were sent, in the table as well.
  return field.kind === "word" ? wordText(value, field) : value;
}

/** Text that is code, a request or a log: drawn as such, never run or rendered. */
const CODE = /^(snippet|code|request|response|payload|command|query|output|log|stack|trace|stacktrace|poc|exploit|config|diff|patch|curl)$/;
export const isCode = (label: string): boolean => CODE.test(lastWord(label));

export const cutText = (s: string, most: number): string => (s.length > most ? `${s.slice(0, most - 1).trimEnd()}…` : s);
