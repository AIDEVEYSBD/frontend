/**
 * The Results page's types and calls (`/outcomes`), after night/pm/RESULTS-CONTRACT.md v1.3 (part numbers below are its).
 *
 * What a tool sends is described as data (`Shape.fields`), never per tool, so a new kind of result needs no page of its
 * own. null = not sent, 0 = really zero, and hidden is said (`runs_hidden`), never counted as 0.
 */
import type { StartedByValue } from "@/components/started-by";
import { ApiError, getBlob, getJson, type Download } from "./http";

/* ── tools and runs (parts 0, 1, 2, 4) ── */

export type RunState = "finished" | "failed" | "stopped" | "going";

export interface ResultRun {
  id: string;
  /** Asked for; runs are ordered by it. */
  at: string;
  started: string | null;
  ended: string | null;
  seconds: number | null;
  state: RunState;
  /** Going, and waiting for a person. */
  waiting?: boolean;
  saros_state?: string;
  started_by: StartedByValue | null;
  /** Different findings it sent; null when it sent none. */
  findings: number | null;
  documents: number | null;
  /** Part 0a: whether it sent findings at all. `said`: the count the tool itself gave at the end. */
  findings_sent?: { state: "sent" | "zero" | "none" | "said_only" | "in_finish" | "hidden"; said: number | null };
  /** What the tool called the run, and the ids it gave it; null when this person may not read it. */
  labels?: { kind: string | null; ids: Record<string, string> } | null;
  /** Part 0b: what it looked at, as the tool said it; null when it didn't say, or when that is hidden (`labels` null too). */
  about?: { key: string; label: string; value: string } | null;
  /** On `partial` and `cap`, what is missing may still exist. */
  checked?: { state: "partial" | "cap" | "whole" | "not_said" | "hidden"; cap: number | null };
}

export type RunRef = Pick<ResultRun, "id" | "at" | "state">;

export interface ResultTool {
  id: string;
  name: string;
  kind: string;
  use_cases: { id: string; name: string }[];
  test_app: boolean;
  retired: string | null;
  /** Null: there are runs and none this person may see. */
  runs: number | null;
  runs_hidden?: boolean;
  findings: number | null;
  documents: number | null;
  latest_run: RunRef | null;
  latest_finished: RunRef | null;
  /** Its newest run with findings or documents. */
  latest_with_results?: RunRef | null;
  last_result: string | null;
}

export interface ToolList {
  tools: ResultTool[];
  test_apps?: { shown: boolean; count: number; ids?: string[] };
  runs_hidden?: boolean;
}

export type ToolRef = Pick<ResultTool, "id" | "name" | "test_app">;

export interface RunPage {
  tool: ToolRef;
  runs: ResultRun[];
  total: number;
  next: string | null;
  latest_finished: string | null;
  outside_runs: { findings: number | null; documents: number | null } | null;
  runs_hidden?: boolean;
  /** Only when a search looked through the newest runs and the tool has more. */
  searched?: number;
}

/** How a field's values are drawn; one this console doesn't know is drawn as text. */
export type FieldKind = "word" | "number" | "date" | "text" | "place" | "link" | "yesno" | "list" | "data";

export interface RunDocument {
  id: string;
  title: string;
  kind: string;
  file: string;
  content_type: string;
  bytes: number | null;
  at: string;
  state: string;
  download: string | null;
}

/** What a run was given, or gave back when it ended. */
export interface RunFacts {
  state: "sent" | "none" | "hidden";
  fields?: {
    key: string;
    label: string;
    kind: FieldKind;
    long?: boolean;
    /** A whole number the tool counted itself: never added to, or drawn among, the findings on record. */
    count?: boolean;
    /** A list of findings that came only with the end of the run. */
    like_findings?: boolean;
    value: unknown;
  }[];
}

/** One run whole. For `run=none` (sent outside any run) `run` is null. */
export interface RunRecord {
  tool: ToolRef;
  run: ResultRun | null;
  previous: string | null;
  next: string | null;
  numbers: RunFacts;
  input?: RunFacts;
  error: { state: "sent" | "none" | "hidden"; text?: string };
  documents: RunDocument[];
  /** Other runs that share an id with this one (a code scan and its live test); null when hidden. */
  together?: (RunRef & { kind: string | null; by: string })[] | null;
  runs_hidden?: boolean;
}

/* ── results (part 3) ── */

export interface ShapeField {
  /** Opaque; print `label`. */
  key: string;
  label: string;
  kind: FieldKind;
  /** "saros": worked out or decided here, not sent by the tool. */
  by: "tool" | "saros";
  /** How many of `total`, and of `matching`, have it. */
  rows: number;
  matching: number;
  /** 1001 means more than 1,000. */
  distinct: number;
  /** Counted under every filter but this field's own. Null when there are too many to list. */
  values: { value: string; n: number }[] | null;
  /** `values` go from worst to least. */
  ranked?: boolean;
  min?: number | string;
  max?: number | string;
  long?: boolean;
  mixed?: boolean;
  /** On a place: the key of its line number. */
  line?: string;
  /** On a list. */
  of?: "words" | "records";
}

interface Answered {
  tool: ToolRef;
  run: ResultRun | null;
  selection: "run" | "all" | "none";
  /** Without the filters, and with them. */
  total: number;
  matching: number;
  sent: boolean;
  sent_ever: boolean;
  runs_hidden?: boolean;
}

export interface Shape extends Answered {
  fields: ShapeField[];
  fields_more: number;
}

export type FindingStanding = "confirmed" | "false_positive" | "accepted" | "remediated" | "open";

export interface ResultRow {
  id: string;
  run: string | null;
  at: string;
  fields: Record<string, unknown>;
  /** Keys shortened here; `readOne` has them whole. */
  cut: string[];
  seen: { runs: number; filings: number; first: string; last: string; again: boolean };
  /** A person's decision in Saros; null until there is one. */
  status: FindingStanding | null;
  /** The newest earlier run that proved it at runtime; only when the newest runtime result says something else. */
  proven_on?: { run: string; at: string } | null;
}

export interface RowPage extends Answered {
  rows: ResultRow[];
  page: number;
  pages: number;
  limit: number;
  sort: string;
}

/* ── history (part 5) ── */

export interface Against {
  id: string;
  at: string;
  /** It says itself that it wasn't whole: "new" can also mean "left out last time". */
  partial?: boolean;
}

export interface Changes {
  against: Against;
  new: number;
  still: number;
  not_seen: number;
  /** Parts of `new`: sent before `against` too; sent by a run in between that didn't finish. */
  back?: number;
  seen_between?: number;
  /** Counted apart from `new` and `still`; null when the tool says nothing about it. */
  said_fixed: number | null;
  /** How many sub-runs are counted with it. */
  parts?: number;
  others_may_lie_between?: boolean;
}

export interface HistoryRun extends ResultRun {
  by_severity: Record<string, number> | null;
  changes: Changes | null;
  no_changes?: "first" | "not_finished" | "nothing_sent" | "other_target" | "part_not_finished" | "partial";
  /** Beside `changes: null` for a run that isn't whole: what is missing there was not checked, never "not seen". */
  so_far?: Omit<Changes, "not_seen" | "said_fixed"> & { not_checked: number; said_fixed?: number | null };
  target?: "sent" | "not_sent";
  part_of_run?: string;
}

export interface HistoryPage {
  tool: ToolRef;
  runs: HistoryRun[];
  total: number;
  next: string | null;
  findings: number | null;
  first: string | null;
  last: string | null;
  outside_runs?: number | null;
  runs_hidden?: boolean;
}

export type Change = "new" | "still" | "not_seen" | "said_fixed" | "not_checked";

export interface ChangePage extends RowPage {
  rows: (ResultRow & { change: Change })[];
  against: ResultRun | null;
  against_partial?: boolean;
  counts: Partial<Record<Change, number>> | null;
  no_changes?: HistoryRun["no_changes"] | "against_not_finished";
}

export interface FindingHistory {
  finding: ResultRow;
  first: string;
  last: string;
  runs_seen: number;
  runs: { id: string; at: string; state: RunState; filing: string; severity: string | null }[];
  outside_runs: number;
  not_seen_in: { id: string; at: string }[];
  not_seen_more?: number;
  not_checked_in?: { id: string; at: string }[];
  not_checked_more?: number;
}

/* ── what the parts of the page hand to each other ── */

export const ALL_RUNS = "all";
/** Results sent outside any run. */
export const NO_RUN = "none";

/** The filters, by the service's own names. `where`: "<key>:<op>:<value>"; `from`, `to`: full times or days. */
export interface Filters {
  where: string[];
  q: string;
  from: string;
  to: string;
}
export const NO_FILTERS: Filters = { where: [], q: "", from: "", to: "" };
export const filtered = (f: Filters): boolean => Boolean(f.where.length || f.q || f.from || f.to);

export type WhereOp = "is" | "not" | "has" | "from" | "to" | "set" | "unset";
export interface Where {
  key: string;
  op: WhereOp;
  value: string;
}
export const whereText = (w: Where): string => `${w.key}:${w.op}:${w.value}`;
/** Null for one that isn't "<key>:<op>:<value>". Everything after the second colon is the value. */
export function whereOf(text: string): Where | null {
  const m = /^([^:]+):(is|not|has|from|to|set|unset):([\s\S]*)$/.exec(text);
  return m ? { key: m[1], op: m[2] as WhereOp, value: m[3] } : null;
}

/** `components/outcomes/layout/index.tsx`, `export function ResultsLayout(props: ResultsLayoutProps)`. */
export interface ResultsLayoutProps {
  tool: ToolRef;
  /** A run's id, ALL_RUNS or NO_RUN. Already settled: never empty, never "latest". */
  run: string;
  /** The run whole, for its `numbers`; null for ALL_RUNS. */
  record: RunRecord | null;
  filters: Filters;
  onFilters: (next: Filters) => void;
  tests: boolean;
  /** Goes up when the results should be read again; keep what is on screen meanwhile. */
  refresh: number;
  /** In the history's modal: no outer page margins. */
  inModal?: boolean;
  /** Opens a run a finding names, over what is on screen. */
  onRun?: (run: string) => void;
}

/** `components/outcomes/history/index.tsx`, `export function ResultsHistory(props: ResultsHistoryProps)`. */
export interface ResultsHistoryProps {
  tool: ToolRef;
  filters: Filters;
  onFilters: (next: Filters) => void;
  tests: boolean;
  refresh: number;
  /** The past run open in the modal, or null; the address keeps it (`past=`). */
  open: string | null;
  onOpen: (run: string | null) => void;
}

/* ── the address: the service's own field names ── */

/** One run's results, the tool's history, or the summary of every tool. */
export type PageView = "results" | "history" | "tools";

/** What the address holds. `run` is "" until the page has settled on one. */
export interface ResultsPlace {
  tool: string;
  run: string;
  view: PageView;
  past: string | null;
  tests: boolean;
  filters: Filters;
}

export function placeOf(search: string | URLSearchParams): ResultsPlace {
  const q = new URLSearchParams(search);
  const of = (k: string) => q.get(k) ?? "";
  const view = of("view");
  return {
    tool: of("tool"),
    run: of("run"),
    view: view === "history" || view === "tools" ? view : "results",
    past: of("past") || null,
    tests: of("tests") === "true",
    filters: { where: [...new Set(q.getAll("where"))].filter((w) => whereOf(w)), q: of("q"), from: of("from"), to: of("to") },
  };
}

function put(q: URLSearchParams, f: Filters): void {
  for (const w of f.where) q.append("where", w);
  for (const k of ["q", "from", "to"] as const) if (f[k]) q.set(k, f[k]);
}

/** The address of a place, without the "?"; "" for the bare page. */
export function searchOf(p: ResultsPlace): string {
  const q = new URLSearchParams();
  if (p.view === "tools") q.set("view", "tools");
  else {
    if (p.tool) q.set("tool", p.tool);
    if (p.view === "history") {
      q.set("view", "history");
      if (p.past) q.set("past", p.past);
    } else if (p.run) q.set("run", p.run);
    put(q, p.filters);
  }
  if (p.tests) q.set("tests", "true");
  return q.toString();
}

/* ── the calls ── */

type Opts = { signal?: AbortSignal };
type Query = Record<string, string | number | undefined | null | false>;

function at(path: string, query: Query, filters: Filters = NO_FILTERS): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== false && v !== "") q.set(k, String(v));
  put(q, filters);
  return q.size ? `${path}?${q}` : path;
}

/** Which findings: the same for shape, rows and export. */
export interface Selection {
  tool: string;
  run: string;
  tests: boolean;
  filters: Filters;
}
const sel = (s: Selection): Query => ({ tool: s.tool, run: s.run, tests: s.tests && "true" });

export const toolsPath = (tests: boolean): string => at("/api/results/tools", { tests: tests && "true" });

export const readRuns = (a: { tool: string; tests: boolean; state?: RunState | ""; from?: string; to?: string; /** Every word must be in what the list shows of a run. */ q?: string; cursor?: string | null; limit?: number }, o?: Opts) =>
  getJson<RunPage>(at("/api/results/runs", { tool: a.tool, state: a.state, from: a.from, to: a.to, q: a.q, cursor: a.cursor, limit: a.limit, tests: a.tests && "true" }), o);

/** One run whole; 404 when there is none, or it isn't this person's to see. */
export const runPath = (tool: string, run: string, tests: boolean): string => at("/api/results/run", { tool, run, tests: tests && "true" });
export const readRunRecord = (tool: string, run: string, tests: boolean, o?: Opts) => getJson<RunRecord>(runPath(tool, run, tests), o);

/** When the tool, run or filters change; not when paging or sorting. */
export const readShape = (s: Selection, o?: Opts) => getJson<Shape>(at("/api/results/shape", sel(s), s.filters), o);
export const readRows = (s: Selection, a: { sort?: string; page?: number; limit?: number }, o?: Opts) =>
  getJson<RowPage>(at("/api/results/rows", { ...sel(s), sort: a.sort, page: a.page, limit: a.limit }, s.filters), o);
/** One finding, nothing cut. */
export const readOne = (tool: string, id: string, tests: boolean, o?: Opts) => getJson<unknown>(at("/api/results/finding", { tool, id, tests: tests && "true" }), o);
/** Every row of the selection, as a file. */
export const exportResults = (s: Selection, a: { sort?: string; format: "csv" | "json" }, o?: Opts): Promise<Download> =>
  getBlob(at("/api/results/export", { ...sel(s), sort: a.sort, format: a.format }, s.filters), o);

type HistoryAsk = { tool: string; tests: boolean; state?: RunState | ""; filters: Filters };
const hist = (a: HistoryAsk): Query => ({ tool: a.tool, state: a.state, tests: a.tests && "true" });
export const readHistory = (a: HistoryAsk & { cursor?: string | null; limit?: number }, o?: Opts) =>
  getJson<HistoryPage>(at("/api/results/history", { ...hist(a), cursor: a.cursor, limit: a.limit }, a.filters), o);
export const exportHistory = (a: HistoryAsk, format: "csv" | "json", o?: Opts): Promise<Download> => getBlob(at("/api/results/history/export", { ...hist(a), format }, a.filters), o);
export const readChanges = (a: { tool: string; run: string; tests: boolean; against?: string; change?: Change; sort?: string; page?: number; limit?: number; filters: Filters }, o?: Opts) =>
  getJson<ChangePage>(at("/api/results/history/changes", { tool: a.tool, run: a.run, against: a.against, change: a.change, sort: a.sort, page: a.page, limit: a.limit, tests: a.tests && "true" }, a.filters), o);
export const readFindingHistory = (tool: string, id: string, tests: boolean, o?: Opts) => getJson<FindingHistory>(at("/api/results/history/finding", { tool, id, tests: tests && "true" }), o);

/** What a failed read means to the reader: no right to results at all; no such tool or run, or not theirs; anything else. */
export function refusalOf(e: unknown): "not_allowed" | "gone" | "failed" {
  if (!(e instanceof ApiError) || e.unavailable || e.intermediary) return "failed";
  return e.status === 403 ? "not_allowed" : e.status === 404 || e.status === 410 ? "gone" : "failed";
}
