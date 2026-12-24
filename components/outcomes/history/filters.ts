import { whereOf, whereText, type Filters, type Shape, type ShapeField, type Where } from "@/lib/api/results-view";

/** The filters a tool's own findings give, as plain data; filter-bar.tsx draws them. */

/** A person's decision in Saros, never the tool's word. */
export const DECIDED: Record<string, string> = { open: "Open", confirmed: "Confirmed", false_positive: "False positive", accepted: "Risk accepted", remediated: "Marked fixed in Saros" };

const upper = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function valueText(field: Pick<ShapeField, "key" | "kind"> | undefined, value: string): string {
  if (field?.key === "saros.status") return DECIDED[value] ?? value;
  if (field?.kind === "yesno") return value === "true" ? "Yes" : value === "false" ? "No" : value;
  return field?.key === "severity" ? upper(value) : value;
}

/** A field that can be filtered by: few enough values to list, and more than one, or one that is chosen now. */
export function pickable(shape: Shape | null, filters: Filters): ShapeField[] {
  const on = new Set(filters.where.map((w) => whereOf(w)?.key));
  return (shape?.fields ?? []).filter((f) => f.values && f.values.length > 0 && (f.values.length > 1 || f.by === "saros" || on.has(f.key)));
}

/** How many of them stand as buttons in the row; the rest are behind More filters. */
export const IN_ROW = 3;

/** Severity, then a person's decision, then a kind or category, then what most findings carry. */
export function inRow(fields: readonly ShapeField[]): ShapeField[] {
  const rank = (f: ShapeField) => (f.key === "severity" ? 0 : f.ranked ? 1 : f.values!.length <= 20 && f.kind !== "number" ? 2 : 3);
  return fields.map((f, i) => ({ f, i })).sort((a, b) => rank(a.f) - rank(b.f) || b.f.rows - a.f.rows || a.i - b.i).slice(0, IN_ROW).map((x) => x.f);
}

const parsed = (f: Filters): Where[] => f.where.map(whereOf).filter((w): w is Where => w !== null);

/** The one value a field is held to by "is"; null when it has none, or more than one filter. */
export function heldTo(filters: Filters, key: string): string | null {
  const own = parsed(filters).filter((w) => w.key === key);
  return own.length === 1 && own[0].op === "is" ? own[0].value : null;
}

export function hold(filters: Filters, key: string, value: string | null): Filters {
  const rest = filters.where.filter((w) => whereOf(w)?.key !== key);
  return { ...filters, where: value === null ? rest : [...rest, whereText({ key, op: "is", value })] };
}

export function toggle(filters: Filters, key: string, value: string): Filters {
  const own = whereText({ key, op: "is", value });
  return { ...filters, where: filters.where.includes(own) ? filters.where.filter((w) => w !== own) : [...filters.where, own] };
}

const OP: Record<Where["op"], string> = { is: ":", not: "is not", has: "contains", from: "from", to: "up to", set: "is there", unset: "is missing" };

/** A filter as a person reads it: "CWE: 89", "File contains app/". */
export function filterText(text: string, fields: readonly ShapeField[]): string {
  const w = whereOf(text);
  if (!w) return text;
  const field = fields.find((f) => f.key === w.key);
  const label = field?.label ?? labelOf(w.key);
  if (w.op === "is") return `${label}: ${valueText(field, w.value)}`;
  return [label, OP[w.op], w.op === "set" || w.op === "unset" ? "" : valueText(field, w.value)].filter(Boolean).join(" ");
}

/** Filters no button in the row shows, so that each can still be seen and taken off. */
export const chips = (filters: Filters, row: readonly ShapeField[]): string[] => filters.where.filter((w) => !row.some((f) => f.key === whereOf(w)?.key && heldTo(filters, f.key) !== null));

/** A key as words, for a field the shape didn't name: "detail.line_start" is "Line start". */
export function labelOf(key: string): string {
  const plain = key.replace(/^(detail|saros)\./, "").replace(/%2E/g, ".").replace(/%3A/g, ":").replace(/%25/g, "%").replace(/[._]+/g, " ").trim();
  return upper(plain) || key;
}

/** Whether the filters cut findings (not only runs, as the dates do). */
export const cutsFindings = (f: Filters): boolean => f.where.length > 0 || f.q !== "";

const two = (n: number) => String(n).padStart(2, "0");
/** The reader's day an address holds as a day or as a full time. */
export function dayOf(at: string): string {
  if (!at || /^\d{4}-\d\d-\d\d$/.test(at)) return at;
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
/** A picked day's first and last moment in the reader's zone: a bare day would mean a UTC day to the service. */
export function dayEdge(day: string, edge: "from" | "to"): string {
  const d = new Date(`${day}T${edge === "from" ? "00:00:00" : "23:59:59.999"}`);
  return day && !Number.isNaN(d.getTime()) ? d.toISOString() : "";
}
