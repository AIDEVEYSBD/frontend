/**
 * The Results page's types and calls (`/outcomes`). PROVISIONAL until night/pm/RESULTS-CONTRACT.md is in: the addresses
 * and the shape on the wire may change, the types below are what the screens are built on, and only the readers at the
 * end of this file turn the one into the other.
 *
 * What a tool sends is described as data (columns, facets, counts, charts), never per tool, so a new kind of result
 * needs no page of its own. Something the tool did not send is absent, never "", 0 or null.
 */
import { ApiError, getBlob, getJson, type Download } from "./http";

/* ── who and which run ── */

/** A tool the reader may see something of. */
export interface ResultTool {
  id: string;
  name: string;
  /** What kind of tool it is, in one short line. */
  line?: string;
  test_app?: boolean;
  /** When it was retired. */
  retired?: string;
  /** Runs the reader may see; absent when not said. */
  runs?: number;
  /** There are runs of this tool the reader may not see. */
  runs_hidden?: boolean;
  /** Its newest finished run the reader may see. */
  latest_finished?: string;
  /** When its newest run started. */
  last_at?: string;
}

export type RunEnding = "finished" | "failed" | "going";

export interface ResultRun {
  id: string;
  started_at: string;
  ended_at?: string;
  ending: RunEnding;
  /** The service's own word where it says more than `ending`: "stopped", "waiting for approval". */
  state?: string;
  /** Who or what started it, ready to show. */
  started_by?: { name: string; kind?: "person" | "app" | "schedule" };
  /** Findings it reported. 0 only when the run reported nothing; absent when not known or not the reader's to see. */
  findings?: number;
  /** The findings are there and the reader may not see them (all of them). */
  findings_hidden?: boolean;
  /** Why it failed, in one line. */
  reason?: string;
}

export interface RunPage {
  runs: ResultRun[];
  /** How many match the search in all. */
  total: number;
  next?: string;
  /** There are runs the reader may not see. */
  runs_hidden?: boolean;
}

/* ── one run's results (or all runs') ── */

/** How a value is drawn. An unknown kind is drawn as text. */
export type FieldKind = "severity" | "status" | "text" | "long" | "code" | "path" | "url" | "number" | "percent" | "date" | "bool" | "list" | "object";

/** A field at least one finding carries. In order of use: the first is the finding's title. */
export interface ResultField {
  id: string;
  label: string;
  kind: FieldKind;
  /** Drawn as a column; the others are in the finding's own modal. */
  column?: boolean;
}

export interface FacetValue {
  value: string;
  label: string;
  n: number;
}

/** A field with few enough values to filter by; the counts are under every filter but its own. */
export interface ResultFacet {
  id: string;
  label: string;
  kind: FieldKind;
  values: FacetValue[];
}

export interface ResultCount {
  id: string;
  label: string;
  value: number;
  kind?: "number" | "percent" | "money" | "seconds";
}

export interface ResultChart {
  id: string;
  title: string;
  /** "parts": shares of one whole. "bars": amounts side by side. "time": amounts over time. */
  form: "parts" | "bars" | "time";
  /** The facet a click on a mark filters by. */
  facet?: string;
  points: { key: string; label: string; n: number }[];
}

export interface ResultRow {
  id: string;
  values: Record<string, unknown>;
  /** Only under "All runs": in how many runs it was seen, first and last. */
  seen?: { runs: number; first: string; last: string };
}

/** `some`: there are results. `none`: the run sent nothing. `hidden`: there are results and the reader may see none. `waiting`: still going, nothing sent yet. */
export type Sent = "some" | "none" | "hidden" | "waiting";

export interface ResultView {
  sent: Sent;
  /** Some of the results are the reader's to see and some are not. */
  partly_hidden?: boolean;
  fields: ResultField[];
  facets: ResultFacet[];
  counts: ResultCount[];
  charts: ResultChart[];
  rows: ResultRow[];
  /** How many match the filters; `of`: how many there are without them. */
  total: number;
  of: number;
  next?: string;
}

/* ── the history of a tool ── */

export interface HistoryRun extends ResultRun {
  /** Findings no earlier run had, had before and again, and in the run before but not in this one. Absent when there is nothing to compare with. */
  change?: { new: number; still: number; not_seen: number };
}

export interface HistoryPage {
  runs: HistoryRun[];
  total: number;
  next?: string;
  runs_hidden?: boolean;
  facets: ResultFacet[];
}

/* ── what the parts of the page hand to each other ── */

/** The chosen values by facet id, and three of the page's own: `q` (search words), `from` and `to` (yyyy-mm-dd, the reader's days). */
export type Filters = Record<string, string[]>;
export const ALL_RUNS = "all";

/** `components/outcomes/layout/index.tsx`, `export function ResultsLayout(props: ResultsLayoutProps)`. */
export interface ResultsLayoutProps {
  tool: ResultTool;
  /** A run's id, or ALL_RUNS. Already settled: never empty. */
  run: string;
  /** The chosen run; null for ALL_RUNS. */
  about: ResultRun | null;
  filters: Filters;
  onFilters: (next: Filters) => void;
  tests: boolean;
  /** Goes up when the results should be read again; keep what is on screen meanwhile. */
  refresh: number;
  /** In the history's modal: no outer page margins. */
  inModal?: boolean;
}

/** `components/outcomes/history/index.tsx`, `export function ResultsHistory(props: ResultsHistoryProps)`. */
export interface ResultsHistoryProps {
  tool: ResultTool;
  filters: Filters;
  onFilters: (next: Filters) => void;
  tests: boolean;
  refresh: number;
  /** The past run open in the modal, or null; the address keeps it (`past=`). */
  open: string | null;
  onOpen: (run: string | null) => void;
}

/* ── the address ── */

/** What the address holds. `run` is "" until the page has settled on one. */
export interface ResultsPlace {
  tool: string;
  run: string;
  history: boolean;
  past: string | null;
  tests: boolean;
  filters: Filters;
}

const FILTER = "f.";

export function placeOf(search: string | URLSearchParams): ResultsPlace {
  const q = new URLSearchParams(search);
  const filters: Filters = {};
  for (const [k, v] of q) if (k.startsWith(FILTER) && k.length > FILTER.length && v && !filters[k.slice(FILTER.length)]?.includes(v)) (filters[k.slice(FILTER.length)] ??= []).push(v);
  return { tool: q.get("tool") ?? "", run: q.get("run") ?? "", history: q.get("view") === "history", past: q.get("past") || null, tests: q.get("tests") === "true", filters };
}

/** The address of a place, without the "?"; "" for the bare page. */
export function searchOf(p: ResultsPlace): string {
  const q = new URLSearchParams();
  if (p.tool) q.set("tool", p.tool);
  if (p.history) {
    q.set("view", "history");
    if (p.past) q.set("past", p.past);
  } else if (p.run) q.set("run", p.run);
  if (p.tests) q.set("tests", "true");
  for (const [k, vs] of Object.entries(p.filters)) for (const v of vs) q.append(`${FILTER}${k}`, v);
  return q.toString();
}

/* ── the calls ── */

const BASE = "/api/results";
const at = (path: string, query: Record<string, string | number | undefined> = {}, filters: Filters = {}): string => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") q.set(k, String(v));
  for (const [k, vs] of Object.entries(filters)) for (const v of vs) q.append(`${FILTER}${k}`, v);
  return `${BASE}${path}${q.size ? `?${q}` : ""}`;
};
const id = encodeURIComponent;
const tst = (tests: boolean) => (tests ? "true" : undefined);

type Opts = { signal?: AbortSignal };

export const readTools = (tests: boolean, o?: Opts) =>
  getJson<{ tools: ResultTool[]; test_apps?: { shown: boolean; count: number; ids?: string[] } }>(at("/tools", { tests: tst(tests) }), o);

export const readRuns = (tool: string, a: { q?: string; cursor?: string; limit?: number; tests: boolean }, o?: Opts) =>
  getJson<RunPage>(at(`/tools/${id(tool)}/runs`, { q: a.q, cursor: a.cursor, limit: a.limit, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, tests: tst(a.tests) }), o);

/** 404: gone, never there, or not the reader's to know of. 403: there, and not theirs. */
export const readRun = (tool: string, run: string, o?: Opts) => getJson<ResultRun>(at(`/tools/${id(tool)}/runs/${id(run)}`), o);

export interface ViewQuery {
  tool: string;
  run: string;
  filters: Filters;
  tests: boolean;
  sort?: string;
  cursor?: string;
  limit?: number;
}
export const readView = (a: ViewQuery, o?: Opts) =>
  getJson<ResultView>(at(`/tools/${id(a.tool)}/view`, { run: a.run, sort: a.sort, cursor: a.cursor, limit: a.limit, tests: tst(a.tests) }, a.filters), o);

/** The same rows as `readView`, every one of them, as a file. */
export const exportView = (a: ViewQuery, format: "csv" | "json", o?: Opts): Promise<Download> =>
  getBlob(at(`/tools/${id(a.tool)}/export`, { run: a.run, sort: a.sort, format, tests: tst(a.tests) }, a.filters), o);

export const readHistory = (a: { tool: string; filters: Filters; tests: boolean; cursor?: string; limit?: number }, o?: Opts) =>
  getJson<HistoryPage>(at(`/tools/${id(a.tool)}/history`, { cursor: a.cursor, limit: a.limit, tests: tst(a.tests) }, a.filters), o);

export const exportHistory = (a: { tool: string; filters: Filters; tests: boolean }, format: "csv" | "json", o?: Opts): Promise<Download> =>
  getBlob(at(`/tools/${id(a.tool)}/history/export`, { format, tests: tst(a.tests) }, a.filters), o);

/** What a failed read means to the reader. */
export function refusalOf(e: unknown): "not_allowed" | "gone" | "failed" {
  const status = e instanceof ApiError ? e.status : 0;
  return status === 403 ? "not_allowed" : status === 404 || status === 410 ? "gone" : "failed";
}
