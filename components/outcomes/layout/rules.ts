import type { ResultRow, RunRecord, Shape, ShapeField } from "@/lib/api/results-view";
import { FINDING_STATUS_META } from "@/components/finding-marks";
import { DEVICE } from "../short-forms";
import { PLACE, SEVERITY_ORDER, lastWord, severityOf, wordsOf } from "./words";

/**
 * How the page fits itself to what a tool sent. Nothing here knows a tool: every decision is read from the facts of
 * each field (contract part 3a: kind, how many findings have it, how many different values, their counts) and from
 * the plain words of its label.
 *
 *  1. Only what was sent. A field that isn't in the shape has no column, filter, count or chart, severity included.
 *  2. A field that is the same in every finding, an id (hash, reference, version, vector) and a second copy of the severity
 *     never get a place by themselves; they are in the column list and in the finding.
 *  3. Columns, six at most: the title, the severity, words people judge by (verdict, status, proof), the place
 *     (file, host, source, destination), what kind of thing it is, then other short values. A column needs a value in
 *     60% of the findings. Under All runs: four of the tool's own, then in how many runs and when last seen.
 *     A field whose value the title repeats has no column of its own (inTitle).
 *  4. Long text, code and records are only in the finding. The column list holds everything short.
 *  5. Filters: fields with two or more listed values where values repeat; five in the row, the others behind More.
 *     Numbers and dates that differ filter by from and to.
 *  6. Counts on top: how many findings, then one tile per value of the severity; without one, of the first word
 *     people judge by. A value nobody has is not a tile. Beside them, what the tool said of its own run.
 *  7. The bar under the tiles only where every finding has the field and two values have findings.
 *  8. Charts, two at most, from different groups while there are any: judged words, kind, place, other. Bars, because a list counts twice.
 *  9. No chart: fewer than 6 findings, one value, a value for every other finding or more, or sent in under 60%.
 * 10. Known words (severity, status) keep the console's colours and order; all others stay neutral and as they came.
 *
 * Rows, distinct and values are of the whole run, so the layout stands still while filters change; only `n` moves.
 */

export const COLUMNS_MOST = 6;
export const COLUMNS_CHOSEN_MOST = 9;
export const FILTERS_IN_ROW = 5;
export const CHART_ROWS_LEAST = 6;
const SHARE_LEAST = 0.6;

const JUDGED = ["severity", "priority", "risk", "criticality", "rating", "urgency", "verdict", "proof", "proven", "status", "state", "outcome", "result", "decision", "disposition", "verification", "allowed", "compliant", "exploitable", "reachable", "impact", "likelihood"];
const KIND = ["weakness", "category", "type", "class", "check", "technique", "tactic", "control", "family", "kind", "issue", "cwe", "owasp"];
const ID = new Set(["id", "uid", "uuid", "guid", "hash", "sha", "fingerprint", "digest", "checksum", "ref", "commit", "version", "vector", "token"]);

/** Sentences: in the finding, and in the column list for who wants them. */
const PROSE = new Set(["summary", "recommendation"]);

export type Group = "title" | "severity" | "judged" | "place" | "kind" | "word" | "number" | "date" | "text";
const at = (list: string[], label: string) => list.indexOf(lastWord(label));

export const fieldOf = (shape: Pick<Shape, "fields">, key: string): ShapeField | undefined => shape.fields.find((f) => f.key === key);
/** How many different values; more than any limit where the service doesn't say. */
const differ = (f: ShapeField): number => (f.distinct as number | null) ?? Infinity;
const ours = (f: ShapeField) => f.by === "saros";
const short = (f: ShapeField) => !f.long && f.kind !== "data" && !(f.kind === "list" && f.of === "records");
const HEX = /^([a-z0-9]+:)?[0-9a-f]{16,}$/i;
/** An id, or a value only a machine reads. */
export const opaque = (f: ShapeField): boolean => {
  const w = wordsOf(f.label);
  return ID.has(w.at(-1) ?? "") || (f.kind !== "number" && w.includes("cvss")) || Boolean(f.values?.length && f.values.every((v) => HEX.test(v.value)));
};
/** `severity_band`, `severity_score` beside the severity itself. */
const repeatsSeverity = (f: ShapeField, shape: Shape) => f.key !== "severity" && wordsOf(f.label).includes("severity") && Boolean(fieldOf(shape, "severity"));
const same = (f: ShapeField, shape: Shape) => shape.total > 1 && differ(f) <= 1 && f.rows >= shape.total;
const share = (f: ShapeField, shape: Shape) => (shape.total ? f.rows / shape.total : 0);
/** The keys that hold another field's line number: they stand with that field. */
const lineKeys = (shape: Shape) => new Set(shape.fields.map((f) => f.line).filter(Boolean) as string[]);
const listed = (f: ShapeField) => (f.kind === "word" || f.kind === "yesno" || f.kind === "list" || f.kind === "place" || f.kind === "text" || f.kind === "link") && Boolean(f.values?.length);

export function groupOf(f: ShapeField): Group {
  if (f.key === "title") return "title";
  if (f.key === "severity") return "severity";
  if ((f.kind === "word" || f.kind === "yesno") && at(JUDGED, f.label) >= 0) return "judged";
  if (f.kind === "number") return "number";
  if (f.kind === "date") return "date";
  if (f.kind === "place" || at(PLACE, f.label) >= 0) return "place";
  if (f.kind === "link") return "text";
  if (at(KIND, f.label) >= 0) return "kind";
  return f.kind === "text" ? "text" : "word";
}

const RANK: Partial<Record<Group, string[]>> = { judged: JUDGED, place: PLACE, kind: KIND };
/** What a try of the finding showed ("Runtime result", "Proof"). When a tool sends one it always has its column, filter and count, also when it's the same in every finding: "not tried" everywhere is news. */
const TRIED = new Set(["proof", "proven", "result", "outcome"]);
const tried = (f: ShapeField): boolean => !ours(f) && !f.key.includes("severity") && TRIED.has(lastWord(f.label)) && (f.kind === "word" || f.kind === "yesno") && Boolean(f.values?.length);
const depth = (f: ShapeField) => f.key.split(".").length;
/** Fields of one group in the order they're worth a place: nearest the top of what was sent, then by their name's place in the list above. */
function inGroup(fields: ShapeField[], g: Group): ShapeField[] {
  const list = RANK[g] ?? [];
  const r = (f: ShapeField) => (at(list, f.label) < 0 ? (g === "place" && f.kind === "place" ? 0 : list.length) : at(list, f.label));
  return fields.map((f, i) => ({ f, i })).filter(({ f }) => groupOf(f) === g).sort((a, b) => depth(a.f) - depth(b.f) || r(a.f) - r(b.f) || a.i - b.i).map(({ f }) => f);
}

/* ── columns ── */

/** The column list: every short field, the tool's title left out (it always stands first). */
export const choosable = (shape: Shape): ShapeField[] => {
  const lines = lineKeys(shape);
  return shape.fields.filter((f) => f.key !== "title" && short(f) && !lines.has(f.key));
};

/**
 * The fields whose value already stands in the title ("Weak hash in app/login.py:4" beside File and Weakness), by the rows in
 * hand: they say nothing twice, so they get no column by themselves. `plain`: the title is made of what kind of thing it is, so
 * many findings share it and the summary has to stand under it.
 */
export function inTitle(rows: readonly ResultRow[], fields: readonly ShapeField[]): { keys: ReadonlySet<string>; plain: boolean } {
  const found = fields.filter((f) => {
    const g = groupOf(f);
    if (f.key === "title" || ours(f) || tried(f) || !["place", "kind", "word", "text"].includes(g)) return false;
    const both = rows.filter((r) => typeof r.fields.title === "string" && typeof r.fields[f.key] === "string" && String(r.fields[f.key]).trim().length > 2);
    return both.length > 0 && both.length >= rows.length * SHARE_LEAST && both.filter((r) => String(r.fields.title).toLowerCase().includes(String(r.fields[f.key]).trim().toLowerCase())).length >= both.length * 0.8;
  });
  return { keys: new Set(found.map((f) => f.key)), plain: found.some((f) => groupOf(f) === "kind") };
}

/** For findings about the rules of a device: which rule, and on which device. Nobody finds the rule without them, so they stand by themselves, beside the six. */
function ruleOf(shape: Shape): ShapeField[] {
  const own = choosable(shape).filter((f) => !ours(f) && f.rows > 0).sort((a, b) => depth(a) - depth(b));
  const rule = own.find((f) => /^rule (number|no|nr)$/.test(wordsOf(f.label).join(" ")));
  const device = rule && DEVICE.flatMap((d) => own.filter((f) => [d, `${d} name`].includes(wordsOf(f.label).join(" "))))[0];
  return [rule, device].filter((f): f is ShapeField => Boolean(f));
}

export function columnsOf(shape: Shape, said: ReadonlySet<string> = new Set()): ShapeField[] {
  const all = shape.selection === "all";
  const most = all ? COLUMNS_MOST - 2 : COLUMNS_MOST;
  const may = choosable(shape).filter((f) => !said.has(f.key) && !ours(f) && !PROSE.has(f.key) && !opaque(f) && !same(f, shape) && !repeatsSeverity(f, shape) && share(f, shape) >= SHARE_LEAST);
  const of = (g: Group) => inGroup(may, g);
  const [judged, place, kind] = [of("judged"), of("place"), of("kind")];
  const severity = fieldOf(shape, "severity");
  const got: ShapeField[] = [];
  const take = (...fs: (ShapeField | undefined)[]) => fs.forEach((f) => f && !got.includes(f) && got.length < most && got.push(f));
  take(fieldOf(shape, "title"), severity, ...inGroup(shape.fields.filter(tried), "judged").slice(0, 1));
  // One of each first, so that no group fills the table; then the rest of each in turn.
  take(judged[0], kind[0], ...place.slice(0, 3), judged[1], ...kind, ...of("word"), ...of("number"), ...of("date"), ...place, ...judged, ...of("text"));
  const order: Group[] = ["title", "severity", "judged", "place", "kind", "word", "number", "date", "text"];
  const rule = ruleOf(shape);
  const mine = order.flatMap((g) => [...got.filter((f) => groupOf(f) === g && !rule.includes(f)), ...(g === "severity" ? rule : [])]);
  return all ? [...mine, ...["saros.runs", "saros.last_seen"].flatMap((k) => fieldOf(shape, k) ?? [])] : mine;
}

/* ── filters ── */

export interface FilterPlan {
  field: ShapeField;
  by: "values" | "range";
}

export function filtersOf(shape: Shape): { row: FilterPlan[]; more: FilterPlan[] } {
  const lines = lineKeys(shape);
  const may = shape.fields.filter((f) => f.key !== "title" && differ(f) > 1 && !opaque(f) && !repeatsSeverity(f, shape) && !lines.has(f.key));
  const always = new Set<Group>(["severity", "judged"]);
  const values = may.filter((f) => listed(f) && (f.values?.length ?? 0) > 1 && (always.has(groupOf(f)) || f.key === "saros.status" || f.kind === "yesno" || differ(f) <= f.rows * 0.7));
  const ranges = may.filter((f) => (f.kind === "number" || f.kind === "date") && !f.mixed && f.min !== undefined && f.max !== undefined && f.min !== f.max && !f.key.startsWith("saros."));
  // Saros's own status is there only when a person decided on something: it stands though few findings have it.
  const decided = may.filter((f) => f.key === "saros.status" && f.values?.length);
  const status = decided.length ? decided : shape.fields.filter((f) => f.key === "saros.status" && f.values?.length);
  const common = values.filter((f) => !ours(f) && share(f, shape) >= SHARE_LEAST);
  const of = (g: Group) => inGroup(common, g);
  const [judged, kind, place] = [of("judged"), of("kind"), of("place")];
  const first = [...of("severity"), ...judged.slice(0, 1), ...kind.slice(0, 1), ...status, ...place.slice(0, 1), ...of("word"), ...kind, ...place, ...judged];
  const row = [...new Set([...of("severity"), ...inGroup(shape.fields.filter(tried), "judged").slice(0, 1), ...first])].slice(0, FILTERS_IN_ROW).map((field): FilterPlan => ({ field, by: "values" }));
  const date = ranges.find((f) => f.kind === "date" && share(f, shape) >= SHARE_LEAST);
  if (date && row.length < FILTERS_IN_ROW) row.push({ field: date, by: "range" });
  const has = new Set(row.map((p) => p.field.key));
  const more = shape.fields.flatMap((f): FilterPlan[] => (has.has(f.key) ? [] : values.includes(f) || status.includes(f) ? [{ field: f, by: "values" }] : ranges.includes(f) ? [{ field: f, by: "range" }] : []));
  return { row, more };
}

/* ── counts and charts ── */

export interface Mark {
  value: string;
  n: number;
}

const TRIED_ORDER = ["proven", "not proven", "not tried"];
/** Values in the order people know, when every one of them is a known word; a severity of the tool's own words stands after the known ones. All else as the service gave it. */
export function ordered(f: ShapeField): Mark[] {
  const vs = f.values ?? [];
  const status = Object.keys(FINDING_STATUS_META);
  const order: readonly string[] | null = vs.every((v) => severityOf(v.value)) ? SEVERITY_ORDER : vs.every((v) => status.includes(v.value)) ? status : vs.every((v) => TRIED_ORDER.includes(v.value.trim().toLowerCase())) ? TRIED_ORDER : null;
  if (!order && f.key === "severity") {
    const place = (m: Mark) => { const s = severityOf(m.value); return s ? SEVERITY_ORDER.indexOf(s) : SEVERITY_ORDER.length; };
    return [...vs].sort((a, b) => place(a) - place(b));
  }
  if (!order || f.ranked) return vs;
  return [...vs].sort((a, b) => order.indexOf(a.value.trim().toLowerCase()) - order.indexOf(b.value.trim().toLowerCase()));
}
const held = (f: ShapeField): Mark[] => ordered(f).filter((v) => v.n > 0);

export interface Lead {
  field: ShapeField;
  marks: Mark[];
  /** The marks are shares of all findings that fit: they may be drawn as one bar. */
  whole: boolean;
}

/** The word the tiles count by. */
export function leadOf(shape: Shape): Lead | null {
  const severity = fieldOf(shape, "severity");
  const judged = inGroup(shape.fields.filter((f) => !ours(f) && !opaque(f) && !same(f, shape)), "judged");
  const field = severity?.values?.length ? severity : judged.find((f) => (f.values?.length ?? 0) > 1 && (f.values?.length ?? 0) <= 6);
  if (!field) return null;
  const marks = held(field);
  return marks.length && marks.length <= 6 ? { field, marks, whole: field.rows >= shape.total && shape.total >= CHART_ROWS_LEAST && marks.length > 1 && field.kind !== "list" } : null;
}

export interface Chart {
  field: ShapeField;
  marks: Mark[];
}

export function chartsOf(shape: Shape, lead: Lead | null): Chart[] {
  const outcome = inGroup(shape.fields.filter((f) => tried(f) && f !== lead?.field && (f.values?.length ?? 0) <= 6), "judged").slice(0, 1).map((field) => ({ field, marks: held(field) })).filter((c) => c.marks.length);
  if (shape.total < CHART_ROWS_LEAST) return outcome;
  const may = shape.fields.filter((f) => listed(f) && !ours(f) && f !== lead?.field && f.key !== "severity" && f.key !== "title" && !opaque(f) && !repeatsSeverity(f, shape) && differ(f) > 1 && differ(f) <= f.rows / 2 && share(f, shape) >= SHARE_LEAST);
  const groups = (["judged", "kind", "place", "word"] as Group[]).map((g) => inGroup(may, g));
  const picked = [...new Set([...groups.flatMap((g) => g.slice(0, 1)), ...groups.flat()])];
  return [...outcome, ...picked.filter((f) => f !== outcome[0]?.field).map((field) => ({ field, marks: held(field) })).filter((c) => c.marks.length > 1)].slice(0, 2);
}

/* ── what the tool said of its own run ── */

export type RunNumber = NonNullable<RunRecord["numbers"]["fields"]>[number];

const OF_FINDINGS = new Set(["finding", "issue", "vulnerability", "filed", "sent", "recorded", "submitted", "reported", "count", "total", "number", "of"]);
/** The tool's own count of its findings, all of them or those of one severity. Saros holds that number itself, and the two may differ. */
const countsFindings = (f: RunNumber): boolean => {
  const w = wordsOf(f.label);
  const rest = w.filter((x) => !severityOf(x));
  return f.kind === "number" && rest.every((x) => OF_FINDINGS.has(x)) && (rest.length < w.length || rest.some((x) => x === "finding" || x === "issue" || x === "vulnerability"));
};

/** The few of the run's own numbers worth a place: what it counted, other numbers, then yes or no. Its own counts of the findings it sent are left to the list: the counts below are of what arrived. */
export function runTiles(record: RunRecord | null): RunNumber[] {
  const own = (record?.numbers.state === "sent" ? record.numbers.fields : undefined)?.filter((f) => !f.key.includes(".") && !countsFindings(f) && !ID.has(lastWord(f.label))) ?? [];
  const counted = (f: RunNumber) => (f as { count?: boolean }).count === true;
  return [...own.filter((f) => f.kind === "number" && counted(f)), ...own.filter((f) => f.kind === "number" && !counted(f)), ...own.filter((f) => f.kind === "yesno" && !/^(partial|incomplete|truncated)$/.test(f.key))].slice(0, 5);
}

/** Findings that came only as a list at the end of the run: shown as they came, in no count, filter or export. */
export const lateFindings = (record: RunRecord | null): RunNumber[] => (record?.numbers.state === "sent" ? (record.numbers.fields ?? []) : []).filter((f) => f.like_findings && Array.isArray(f.value) && f.value.length > 0);

const findings = (n: number) => `${n.toLocaleString("en-US")} finding${n === 1 ? "" : "s"}`;

/** What stands where the results would, when there are none to list; null when there are. A run that gave no count is never "0 findings". */
export function nothingText(shape: Pick<Shape, "sent" | "matching" | "runs_hidden" | "selection" | "run">, record: RunRecord | null): string | null {
  if (shape.sent) return shape.matching ? null : "No finding fits the filters";
  if (shape.runs_hidden) return "No findings you can see. Some may be hidden from you";
  const run = record?.run ?? shape.run;
  if (run?.state === "going") return "Nothing sent yet";
  if (shape.selection === "all") return "No run of this tool sent results";
  if (shape.selection === "none") return "Nothing was sent outside a run";
  const said = run?.findings_sent;
  if (said?.state === "zero") return "0 findings, as the tool counted them";
  if (said?.state === "said_only") return `The tool reported ${findings(said.said ?? 0)} and sent none of them`;
  if (said?.state === "in_finish") return `${findings(said.said ?? 0)} came only with the end of the run`;
  if (said?.state === "hidden") return "This run sent no findings. You can't see whether it gave a count";
  // One half of a run in two parts: the tool said it isn't the whole, and another run shares its id.
  if (said?.state === "none" && run?.checked?.state === "partial" && record?.together?.length) return "This run is one part and sent no results itself. The rest is in the related run above";
  return "This run sent no results";
}
