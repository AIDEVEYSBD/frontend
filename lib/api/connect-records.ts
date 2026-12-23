/**
 * What one app did, for its team and its owner (GET /api/connect/apps/{ref}/runs, findings, deliverables, costs). Reading only: the
 * service lets its reader in to this app alone, on every request.
 */
import { getBlob, getJson } from "./http";
import type { Finding } from "./pending";
import { treeOf, type RunTree } from "./l7";
import { readersZone } from "@/lib/when";
import { insideRunOf, type InsideRun } from "@/lib/subagent-flow";
import type { LimitEntry } from "@/components/run-limits";
import { silenceOf, type Silence } from "@/lib/silent-run";

const e = encodeURIComponent;
const query = (q: Record<string, string>) => {
  const s = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  return s ? `?${s}` : "";
};

export interface AppRun {
  id: string;
  system: string;
  state: string;
  at: string;
  ms: number | null;
  cost?: number | null;
  started_by?: unknown;
  source?: string;
  subagents_count?: number;
  parent_run?: string | null;
}
export interface AppRuns {
  runs: AppRun[];
  next: string | null;
  /** `runs` holds the `shadows` too. */
  totals?: { runs: number; shadows: number } | null;
  /** There when the reader sees only the runs they started (`ownOnlyOf`). */
  own_only?: unknown;
}
export interface AppFile {
  id: string;
  title: string;
  format: string;
  bytes: number;
  state: string;
  at: string;
  run: string | null;
  download: string;
}
export interface AppRunRecord {
  id: string;
  state: string;
  startedAt: string | null;
  finishedAt: string | null;
  ms: number | null;
  model: string;
  cost: number | null;
  tokens: number;
  toolCalls: number;
  startedBy: unknown;
  waitingOn: string;
  /** The agent has gone quiet while the run stays open; null while it reports. */
  silent: Silence | null;
  /** Whether this reader may see what the run was given and said. */
  contentShown: boolean;
  result: string;
  error: string;
  entries: LimitEntry[];
  tree: RunTree | null;
  /** Under each run of the tree, how many sub-runs belong to another app. */
  otherApps: number;
  inside: InsideRun | null;
  findings: { id: string; title: string; severity: string; status: string }[];
  files: { id: string; title: string; download: string }[];
}
export interface Spent {
  calls: number;
  tokens_in: number;
  tokens_out: number;
  /** Null when no call could be priced. */
  cost_usd: number | null;
  unpriced_calls: number;
  unpriced_models?: string[];
}
export interface AppCosts {
  window: CostWindow;
  totals: Spent & { runs: number };
  by_model: (Spent & { model: string; label: string })[];
  by_person: (Spent & { sub: string; name: string; email: string })[];
  series: { bucket: "hour" | "day"; points: (Spent & { at: string })[] };
  /** Only the reader's own runs are counted: they can't see the others'. */
  runs_hidden?: boolean;
}
export const COST_WINDOWS = ["24h", "7d", "30d", "90d", "all"] as const;
export type CostWindow = (typeof COST_WINDOWS)[number];

type Rec = Record<string, unknown>;
const obj = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** A value as text; "" for one that is absent or withheld. */
const text = (v: unknown): string => (v === null || v === undefined || "withheld" in obj(v) ? "" : typeof v === "string" ? v : JSON.stringify(v, null, 2));

/** Read one run's answer. An answer without its journal is one the console cannot read. */
export function runRecordOf(body: unknown): AppRunRecord {
  const b = obj(body);
  const journal = obj(b.journal);
  if (!str(b.id) || !Array.isArray(journal.entries)) throw new Error("the run was answered without its record");
  const spent = obj(b.spent);
  return {
    id: str(b.id),
    state: str(b.state),
    startedAt: str(b.started_at) || null,
    finishedAt: str(b.finished_at) || null,
    ms: num(journal.duration_ms),
    model: str(b.model),
    cost: num(spent.cost_usd),
    tokens: num(spent.tokens) ?? 0,
    toolCalls: num(b.toolCalls) ?? 0,
    startedBy: b.started_by,
    waitingOn: str(b.waiting_on),
    silent: silenceOf(b),
    contentShown: b.content_shown === true,
    result: text(b.result),
    error: text(b.error),
    entries: list(journal.entries).map((e) => ({ id: str(e.id), t: num(e.t) ?? 0, kind: str(e.kind), node: str(e.node), title: str(e.title), detail: text(e.detail), data: obj(e.data) })),
    tree: b.tree ? treeOf(b.tree) : null,
    otherApps: list(obj(b.tree).other_apps).reduce((n, o) => n + (num(o.runs) ?? 0), 0),
    inside: b.subagents ? insideRunOf(b.subagents) : null,
    findings: list(b.findings).map((f) => ({ id: str(f.id), title: str(f.title), severity: str(f.severity), status: str(f.status) })),
    files: list(b.artifacts).map((a) => ({ id: str(a.id), title: str(a.title) || str(a.id), download: str(a.download) })),
  };
}

export const readAppRuns = (ref: string, q: { state: string; q: string; cursor: string }) =>
  getJson<AppRuns>(`/api/connect/apps/${e(ref)}/runs${query({ ...q, limit: "25", totals: q.cursor ? "" : "true" })}`);
export const readAppRun = (ref: string, id: string) => getJson(`/api/connect/apps/${e(ref)}/runs/${e(id)}`, { read: runRecordOf });
/** Every finding of the app under these filters: page after page, at most FINDING_PAGES of them (the list says so when there are more). */
const FINDING_PAGES = 10;
export async function readAppFindings(ref: string, q: { severity: string; status: string }): Promise<{ findings: Finding[]; total: number; runs_hidden?: boolean }> {
  type Page = { findings: Finding[]; total: number; next?: string | null; runs_hidden?: boolean };
  const page = (cursor: string) => getJson<Page>(`/api/connect/apps/${e(ref)}/findings${query({ ...q, limit: "1000", cursor })}`);
  const first = await page("");
  const found = [...first.findings];
  let { next } = first;
  for (let read = 1; next && read < FINDING_PAGES; read++) {
    const more = await page(next);
    found.push(...more.findings);
    next = more.next;
  }
  return { findings: found, total: first.total, ...(first.runs_hidden ? { runs_hidden: true } : {}) };
}
export const readAppFinding = (ref: string, id: string) => getJson<Finding>(`/api/connect/apps/${e(ref)}/findings/${e(id)}?filings=2000`);
export const readAppFiles = (ref: string) => getJson<{ deliverables: AppFile[]; count: number; runs_hidden?: boolean }>(`/api/connect/apps/${e(ref)}/deliverables?limit=200`);
export const readAppCosts = (ref: string, window: CostWindow) => getJson<AppCosts>(`/api/connect/apps/${e(ref)}/costs?window=${window}&tz=${encodeURIComponent(readersZone())}`);

/** Save one file as the browser saves any download. */
export async function saveFile(path: string): Promise<void> {
  const got = await getBlob(path);
  const url = URL.createObjectURL(got.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = got.filename ?? "file";
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
