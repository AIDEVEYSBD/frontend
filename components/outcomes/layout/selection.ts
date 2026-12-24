import { whereOf, whereText, type Filters } from "@/lib/api/results-view";

/** The filters of one field, read from and written to the page's `Filters`. Never changes what it is given. */

export const chosenOf = (f: Filters, key: string): string[] => f.where.flatMap((w) => { const x = whereOf(w); return x?.key === key && x.op === "is" ? [x.value] : []; });

export function choose(f: Filters, key: string, values: string[]): Filters {
  const rest = f.where.filter((w) => { const x = whereOf(w); return !(x?.key === key && x.op === "is"); });
  return { ...f, where: [...rest, ...values.map((value) => whereText({ key, op: "is", value }))] };
}

export function toggle(f: Filters, key: string, value: string): Filters {
  const now = chosenOf(f, key);
  return choose(f, key, now.includes(value) ? now.filter((v) => v !== value) : [...now, value]);
}

export interface Range {
  from: string;
  to: string;
}
export const rangeOf = (f: Filters, key: string): Range => {
  const of = (op: "from" | "to") => f.where.map(whereOf).find((x) => x?.key === key && x.op === op)?.value ?? "";
  return { from: of("from"), to: of("to") };
};
export function setRange(f: Filters, key: string, r: Range): Filters {
  const rest = f.where.filter((w) => { const x = whereOf(w); return !(x?.key === key && (x.op === "from" || x.op === "to")); });
  return { ...f, where: [...rest, ...(["from", "to"] as const).flatMap((op) => (r[op] ? [whereText({ key, op, value: r[op] })] : []))] };
}

/** Every filter on a field, taken off. */
export const without = (f: Filters, key: string): Filters => ({ ...f, where: f.where.filter((w) => whereOf(w)?.key !== key) });
export const filterCount = (f: Filters): number => new Set(f.where.map((w) => whereOf(w)?.key ?? w)).size + (f.q ? 1 : 0) + (f.from || f.to ? 1 : 0);

const two = (n: number) => String(n).padStart(2, "0");
/** A moment as the reader's own day (yyyy-mm-dd), and a day's first or last moment there. */
export function dayOf(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` : "";
}
export function momentOf(day: string, end: boolean): string {
  const d = new Date(`${day}T${end ? "23:59:59.999" : "00:00:00.000"}`);
  return day && Number.isFinite(d.getTime()) ? d.toISOString() : "";
}
