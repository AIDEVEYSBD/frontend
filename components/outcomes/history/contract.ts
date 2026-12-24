import {
  readChanges,
  readFindingHistory,
  exportHistory,
  readHistory,
  type Filters,
  type FindingHistory,
  type HistoryRun,
  type ResultRow,
  type ResultRun,
  type RowPage,
  type RunState,
} from "@/lib/api/results-view";

/**
 * What the history reads beyond lib/api/results-view.ts: part 5e of night/pm/RESULTS-CONTRACT.md. Every field of it is
 * optional, so an answer without it is read the same way.
 */
export type ChangeKind = "new" | "still" | "not_seen" | "not_checked" | "said_fixed";
/** The order they are always shown in. */
export const CHANGES: readonly ChangeKind[] = ["new", "still", "not_seen", "not_checked", "said_fixed"];

export type Counts = Partial<Record<ChangeKind, number | null>>;

export interface Compared extends Counts {
  against: { id: string; at: string; partial?: boolean };
  /** Parts of `new`: sent before the run it is compared with, and by an unfinished run between the two. */
  back?: number;
  seen_between?: number;
  others_may_lie_between?: boolean;
  /** False when neither run says what it looked at. */
  about_told?: boolean;
  /** False when one of the two runs wasn't checked to the end. */
  not_seen_sure?: boolean;
  new_sure?: boolean;
}

export interface PastRun extends Omit<HistoryRun, "changes" | "no_changes" | "so_far"> {
  changes: Compared | null;
  /** What it looked at, as the tool said it; null when it didn't say, or when that is hidden. */
  about?: { key: string; label: string; value: string } | null;
  checked?: { state: "partial" | "cap" | "whole" | "not_said" | "hidden"; cap: number | null };
  /** A run that didn't finish or isn't whole: what it found until then. */
  so_far?: Compared;
  no_changes?: string;
}

export interface PastRuns {
  runs: PastRun[];
  total: number;
  next: string | null;
  findings: number | null;
  first: string | null;
  last: string | null;
  runs_hidden?: boolean;
  outside_runs?: { findings: number | null } | number | null;
}

export type ChangedRow = ResultRow & { change?: ChangeKind };
export interface ChangedRows extends Omit<RowPage, "rows"> {
  rows: ChangedRow[];
  against: ResultRun | null;
  counts: Counts | null;
  against_partial?: boolean;
  no_changes?: string;
}

type At = { id: string; at: string };
export interface Sightings extends Omit<FindingHistory, "not_seen_in"> {
  /** `sure: false`: that run wasn't checked to the end. */
  not_seen_in: (At & { sure?: boolean })[];
}

type Opts = { signal?: AbortSignal };
/** `state` may hold several, with a comma between them. */
export const readPast = (a: { tool: string; tests: boolean; state: string; filters: Filters; cursor: string | null; limit: number }, o?: Opts) => readHistory({ ...a, state: a.state as RunState }, o) as unknown as Promise<PastRuns>;
export const readChanged = (a: { tool: string; run: string; tests: boolean; change: ChangeKind; page: number; limit: number; filters: Filters }, o?: Opts) =>
  readChanges(a, o) as unknown as Promise<ChangedRows>;
export const readSightings = (tool: string, id: string, tests: boolean, o?: Opts) => readFindingHistory(tool, id, tests, o) as Promise<Sightings>;

export const outsideOf = (p: Pick<PastRuns, "outside_runs">): number => (typeof p.outside_runs === "number" ? p.outside_runs : (p.outside_runs?.findings ?? 0));
export const exportPast = (a: { tool: string; tests: boolean; state: string; filters: Filters }, format: "csv" | "json") => exportHistory({ ...a, state: a.state as RunState }, format);
