import {
  readChanges,
  readFindingHistory,
  type Filters,
  type FindingHistory,
  type HistoryRun,
  type ResultRow,
  type ResultRun,
  type RowPage,
} from "@/lib/api/results-view";

import { getBlob, getJson, type Download } from "@/lib/api/http";

/**
 * What the history reads beyond lib/api/results-view.ts: part 5e of night/pm/RESULTS-CONTRACT.md. Every field of it is
 * optional, so an answer without it is read the same way.
 */
export type ChangeKind = "new" | "still" | "not_seen" | "not_checked" | "said_fixed";
/** The order they are always shown in. */
export const CHANGES: readonly ChangeKind[] = ["new", "still", "not_seen", "not_checked", "said_fixed"];

export type Counts = Partial<Record<ChangeKind, number | null>>;

export interface Compared extends Counts {
  /** `first`: that run looked at everything and sent only so many. */
  against: { id: string; at: string; partial?: boolean; first?: number };
  /** Both runs looked at the same commit. */
  same_commit?: boolean;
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
  /** What the runs looked at and how many runs each has; missing when nobody said it, or when it is hidden. */
  abouts?: { key: string; label: string; value: string; runs: number }[];
  outside_runs?: { findings: number | null } | number | null;
}

export type ChangedRow = ResultRow & { change?: ChangeKind };
export interface ChangedRows extends Omit<RowPage, "rows"> {
  rows: ChangedRow[];
  against: ResultRun | null;
  counts: Counts | null;
  against_partial?: boolean;
  same_commit?: boolean;
  no_changes?: string;
}

type At = { id: string; at: string };
export interface Sightings extends Omit<FindingHistory, "not_seen_in" | "not_checked_in"> {
  /** `first`: that run looked at everything and sent only so many. */
  not_checked_in?: (At & { first?: number })[];
  /** `sure: false`: that run wasn't checked to the end. */
  not_seen_in: (At & { sure?: boolean })[];
}

type Opts = { signal?: AbortSignal };
/** Which past runs. `state` may hold several, with a comma between them; `about` keeps the runs that looked at one thing. */
export interface PastAsk {
  tool: string;
  tests: boolean;
  state: string;
  about: string;
  filters: Filters;
}
export function pastPath(a: PastAsk, more: { cursor?: string | null; limit?: number; format?: string }, door = "/api/results/history"): string {
  const q = new URLSearchParams({ tool: a.tool });
  const one = { state: a.state, about: a.about, tests: a.tests ? "true" : "", q: a.filters.q, from: a.filters.from, to: a.filters.to, ...more };
  for (const [k, v] of Object.entries(one)) if (v) q.set(k, String(v));
  for (const w of a.filters.where) q.append("where", w);
  return `${door}?${q}`;
}
export const readPast = (a: PastAsk, page: { cursor: string | null; limit: number }, o?: Opts) => getJson<PastRuns>(pastPath(a, page), o);
export const exportPast = (a: PastAsk, format: "csv" | "json"): Promise<Download> => getBlob(pastPath(a, { format }, "/api/results/history/export"));
export const readChanged = (a: { tool: string; run: string; tests: boolean; change: ChangeKind; page: number; limit: number; filters: Filters }, o?: Opts) =>
  readChanges(a, o) as unknown as Promise<ChangedRows>;
export const readSightings = (tool: string, id: string, tests: boolean, o?: Opts) => readFindingHistory(tool, id, tests, o) as Promise<Sightings>;

export const outsideOf = (p: Pick<PastRuns, "outside_runs">): number => (typeof p.outside_runs === "number" ? p.outside_runs : (p.outside_runs?.findings ?? 0));
