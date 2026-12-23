"use client";

import { useMemo, useState } from "react";
import { getJson } from "@/lib/api/shell";
import { appName } from "@/lib/names";
import { readersZone } from "@/lib/when";
import { attentionListOf, inboxOf, type AttentionItem, type AttentionKind, type Gate } from "@/lib/api/l5";
import { useResource } from "@/components/shell/resource";
import { NO_FILTERS, runListPath, runTotalsOf } from "@/lib/run-list";
import { sameCut, type TestApps } from "@/lib/test-apps";
import type { RunRow } from "@/lib/api/client";
import type { AgentTarget } from "@/lib/agent-link";
import { ATTENTION_LABEL, orderAttention } from "@/lib/gates";
import type { Tone } from "./ui";
import type { Win } from "./window-pick";

/**
 * What the Overview and the Dashboards read.
 *
 * Every figure is the platform's own count (`GET /api/estate?window=`,
 * agentfactory/estate/figures.py): runs by state, spend with the calls that
 * had no price counted apart, latency over the ended runs, the failure
 * trend, refusals and control firings, and the rankings of agents, people,
 * tools and models. The two screens read the same answer, so a figure is the
 * same number on both. What waits on a person is read from the attention
 * queue (`GET /api/attention`) and the approvals inbox (`GET /api/approvals`).
 */

/* ═══════════════════ shapes (mirror GET /api/estate) ═══════════════════ */

export interface Spend {
  calls: number;
  priced_calls: number;
  /** Calls on a model with no price set: never counted as $0. */
  unpriced_calls: number;
  unpriced_models: string[];
  /** The priced calls' sum: 0 with no call, null when there were calls and none was priced. */
  cost_usd: number | null;
  tokens_in: number;
  tokens_out: number;
}

export interface LockdownNow {
  on: boolean;
  reason: string;
  by: string;
  at: string | null;
}

export interface EstateNow {
  running: number;
  at_gate: number;
  /**
   * Everything waiting on a person: the approvals inbox's total, which the service counts with the same rule as
   * `GET /api/inbox/counts` `total` (W-observability-64; for a caller who sees part of the estate, its workloads'
   * share), so the figure equals what /approvals lists. Null when the service does not say (an older backend): unknown,
   * never 0.
   */
  waiting: number | null;
  oldest_gate_since: string | null;
  last_run_at: string | null;
  paused_at_budget: number;
  in_flight: number;
  agents_held: { paused: number; draining: number };
  lockdown: LockdownNow;
}

export interface EstateFigures {
  /** There when the reader is held to their own runs and apps (lib/own-only.ts reads it). */
  own_only?: unknown;
  window: Win;
  since: string | null;
  until: string;
  runs: { total: number; by_state: Record<string, number> };
  spend: Spend;
  latency: { p50: number; p95: number; p99: number; max: number; runs: number } | null;
  trend: { unit: "hour" | "day" | "week" | "30 days"; size_s: number; from: string; /** When each span begins, on the reader's clock. */ starts?: string[]; failed: number[]; cost_usd: number[]; unpriced_calls: number[] };
  refusals: { total: number; runs: number; by_control: { control: string; count: number }[]; by_agent: { agent: string; count: number }[] };
  firings: { total: number; by_control: { control: string; count: number }[] };
  gates: { opened: number; answered: number };
  rank: {
    agents: { id: string; name: string; runs: number; cost_usd: number | null; unpriced_calls: number }[];
    people: { key: string; name: string; email: string; kind: string; runs: number; cost_usd: number | null; unpriced_calls: number }[];
    tools: { tool: string; calls: number; ms: number; ran: number; refused: number; failed: number; open: number }[];
    models: { model: string; calls: number; tokens: number; cost_usd: number | null; unpriced_calls: number }[];
  };
  now: EstateNow;
  basis: string;
  not_included: { what: string; why: string }[];
  /** Test apps: left out of every figure but the budget and what waits on a person, unless asked for. */
  test_apps?: TestApps;
}

/* ═══════════════════ formatting ═══════════════════ */

/** In place of a figure the answer left out: never 0, never blank. */
const NOT_READ = "could not be read";

export const fmtCount = (n: number) => (typeof n === "number" ? n.toLocaleString("en-GB") : NOT_READ);

export const fmtMoney = (c: number) =>
  typeof c !== "number" ? NOT_READ : c === 0 ? "$0.00" : c < 0.005 ? "<$0.01" : c < 100 ? `$${c.toFixed(2)}` : `$${Math.round(c).toLocaleString("en-GB")}`;

export const fmtMs = (ms: number) =>
  typeof ms !== "number" ? NOT_READ : ms < 1000 ? `${Math.round(ms)}ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : ms < 3_600_000 ? `${(ms / 60_000).toFixed(1)}m` : `${(ms / 3_600_000).toFixed(1)}h`;

/** An age in one unit: `40s`, `12m`, `3h`, `5d`. */
export function fmtAge(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 60) return `${Math.max(1, Math.round(s))}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86_400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86_400)}d`;
}

const WINDOW_WORDS: Record<Win, string> = { "24h": "the last 24 hours", "7d": "the last 7 days", "30d": "the last 30 days", "90d": "the last 90 days", all: "any period" };
export const windowWords = (w: Win) => WINDOW_WORDS[w];

export const plural = (n: number, one: string, many = `${one}s`) => `${fmtCount(n)} ${n === 1 ? one : many}`;

/** "2 calls with no price set (free-x)", or "" when every call was priced. */
export function unpricedWords(s: Spend): string {
  if (!s.unpriced_calls) return "";
  return `${plural(s.unpriced_calls, "call")} with no price set${s.unpriced_models.length ? ` (${s.unpriced_models.join(", ")})` : ""}`;
}

/** A spend figure as a tile shows it: the priced sum, or "Not priced" when no call of the window was priced. */
export const spendText = (s: Spend) => (s.cost_usd === null ? "Not priced" : fmtMoney(s.cost_usd));

/* ═══════════════════ the figures, read ═══════════════════ */

/** `GET /api/estate?window=` read defensively: an answer without its run figures is no answer. */
export function figuresOf(body: unknown): EstateFigures {
  const b = body as (EstateFigures & { error?: string }) | null;
  if (!b || typeof b !== "object" || typeof b.runs !== "object" || b.runs === null) throw new Error("GET /api/estate answered without the estate's figures");
  // Every panel is a sum over these; without one, the figures say what was missing and the rest of the page stays.
  const lists = { "rank.agents": b.rank?.agents, "rank.people": b.rank?.people, "rank.tools": b.rank?.tools, "trend.failed": b.trend?.failed };
  const gone = [
    ...Object.entries(lists).filter(([, v]) => !Array.isArray(v)).map(([k]) => k),
    ...Object.entries({ "runs.total": b.runs.total }).filter(([, v]) => typeof v !== "number").map(([k]) => k),
    ...Object.entries({ "runs.by_state": b.runs.by_state, spend: b.spend, now: b.now }).filter(([, v]) => !v || typeof v !== "object").map(([k]) => k),
  ];
  if (gone.length) throw new Error(`GET /api/estate answered without ${gone.join(", ")}`);
  const now = (b.now ?? {}) as Partial<EstateNow>;
  return { ...b, now: { ...b.now, waiting: typeof now.waiting === "number" && Number.isFinite(now.waiting) ? now.waiting : null } };
}

/** Which of these parts of the figures ("refusals.total", "trend.cost_usd") the answer left out, in words, or "". */
export function figuresLack(f: EstateFigures, parts: readonly string[]): string {
  const gone = parts.filter((at) => at.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), f) == null);
  return gone.length ? `GET /api/estate answered without ${gone.join(", ")}` : "";
}

export interface Figures {
  data: EstateFigures | null;
  error: string;
  /** When the platform last answered (ms), 0 before it ever has; a later failure keeps the last answer and its time. */
  at: number;
}

/**
 * The estate's figures for one window, read again every `everyMs` while the tab is visible (useResource: no request
 * while the tab is hidden, QJ-P2). A changed window is read at once and never shows the older window's figures.
 */
export function useFigures(win: Win, everyMs = 15_000, tests = false): Figures {
  // Each answer is stamped with the moment it was read, so a later failure can say "shown as of" that time.
  const res = useResource(`/api/estate?window=${win}&tz=${encodeURIComponent(readersZone())}${tests ? "&tests=true" : ""}`, (b) => ({ figures: figuresOf(b), at: Date.now() }), { pollMs: everyMs });
  return { data: res.data?.figures ?? null, error: res.error?.text ?? "", at: res.data?.at ?? 0 };
}

/**
 * What waits on a person, read again every `everyMs` while the tab is visible: the approvals inbox, and the attention
 * queue unless the caller draws none of it (`attention: false`, the dashboards). A failed re-ask keeps the last rows.
 */
export function useWaiting(everyMs = 15_000, want: { attention?: boolean } = {}): { gates: Gate[] | null; gatesError: string; attention: AttentionItem[] | null; attentionError: string } {
  const inbox = useResource("/api/approvals", inboxOf, { pollMs: everyMs });
  const queue = useResource(want.attention === false ? null : "/api/attention", attentionListOf, { pollMs: everyMs });
  const attention = useMemo(() => (queue.data ? orderAttention(queue.data.items) : null), [queue.data]);
  return { gates: inbox.data?.pending ?? null, gatesError: inbox.error?.text ?? "", attention, attentionError: queue.error?.text ?? "" };
}

/* ═══════════════════ the run ledger, for a drill-down ═══════════════════ */

/** Which runs a figure counts: production's (no canary shadow), started in the window, of one app or one state where the figure says so. */
export interface RunCut {
  win: Win;
  tests?: boolean;
  app?: string;
  state?: string;
}

/** The Runs page cut as the figure is. */
export function runsHref(c: RunCut): string {
  const q = new URLSearchParams();
  if (c.app) q.set("app", c.app);
  if (c.state) q.set("state", c.state);
  q.set("shadows", "without");
  return sameCut(`/runs?${q}`, c);
}

const nextOf = (body: unknown): string | null => {
  const next = (body as { next?: unknown } | null)?.next;
  return typeof next === "string" && next ? next : null;
};

/** The runs behind a figure: `GET /api/runs` under the figure's own cut, `limit` at a time, newest first, and how many there are in all. */
export function useRuns(c: RunCut, limit: number) {
  const path = `${runListPath({ ...NO_FILTERS, agent: c.app ?? "", state: c.state ?? "", window: c.win, tests: Boolean(c.tests), hideShadows: true })}&limit=${limit}`;
  const r = useResource(path, (body) => {
    const runs = (body as { runs?: unknown } | null)?.runs;
    const totals = runTotalsOf(body);
    if (!Array.isArray(runs) || !totals) throw new Error("GET /api/runs answered without its runs or how many there are");
    return { runs: runs as RunRow[], total: totals.runs, next: nextOf(body) };
  });
  const first = r.data?.runs ?? null;
  // Every page read once a second one is loaded, for this cut alone: the first is kept as it was, so a newer run opens no gap between pages.
  const [held, setHeld] = useState<{ path: string; runs: RunRow[]; next: string | null; busy: boolean; error: string } | null>(null);
  const more = held?.path === path ? held : null;
  const next = more ? more.next : (r.data?.next ?? null);
  const loadMore = async () => {
    if (!first || !next || more?.busy) return;
    const at = { path, runs: more?.runs ?? first, next, busy: true, error: "" };
    setHeld(at);
    let then: NonNullable<typeof held> = { ...at, busy: false };
    try {
      const page = await getJson<{ runs?: unknown }>(`${path}&cursor=${encodeURIComponent(next)}`);
      if (!Array.isArray(page.runs)) throw new Error("the service answered without them");
      then = { ...then, runs: [...at.runs, ...(page.runs as RunRow[])], next: nextOf(page) };
    } catch (e) {
      then.error = e instanceof Error ? e.message : String(e);
    }
    setHeld((h) => (h?.path === path ? then : h));
  };
  return { runs: more?.runs ?? first, total: r.data?.total ?? 0, error: r.error?.text ?? "", next, busy: more?.busy ?? false, moreError: more?.error ?? "", loadMore };
}

/* ═══════════════════ rankings ═══════════════════ */

export interface RankRow {
  key: string;
  label: string;
  value: number;
  /** Where the row's name leads, when the thing has a page of its own. */
  href?: string;
  /** An identifier (a tool's name) rather than a title: set in the mono face. */
  code?: boolean;
}

/** The leaders by `value`, largest first; rows with nothing to show are left out. Ties fall back to the name so the order is stable between reads. */
export function leaders(rows: readonly RankRow[], limit = 5): { top: RankRow[]; of: number } {
  const ranked = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  return { top: ranked.slice(0, limit), of: ranked.length };
}

export type RunMeasure = "runs" | "spend";

/** Agents by runs, or by what their priced calls cost (a cost of null, every call unpriced, ranks nowhere). */
export function rankAgents(f: EstateFigures, measure: RunMeasure, link?: (id: string) => AgentTarget): RankRow[] {
  return f.rank.agents.map((a) => ({ key: a.id, label: a.id ? appName(a.id, a.name) : "name could not be read", value: measure === "runs" ? a.runs : a.cost_usd ?? 0, href: link?.(a.id).href ?? undefined }));
}

const KIND_WORD: Record<string, string> = { key: "key", service: "service" };

/** People, keys and services by the runs they started, or by what their calls cost. Runs that name nobody are one row, "no person". What the apps started themselves is no person's: `byApps` has it. */
export function rankPeople(f: EstateFigures, measure: RunMeasure): RankRow[] {
  return f.rank.people.filter((p) => p.kind !== "app").map((p) => ({
    key: p.key || "no-person",
    label: KIND_WORD[p.kind] ? `${p.name ?? "name could not be read"} (${KIND_WORD[p.kind]})` : (p.name ?? "name could not be read"),
    value: measure === "runs" ? p.runs : p.cost_usd ?? 0,
  }));
}

/** The runs the apps started themselves in the window, for nobody. */
export const byApps = (f: EstateFigures): number => f.rank.people.reduce((n, p) => n + (p.kind === "app" ? p.runs : 0), 0);

export type ToolMeasure = "calls" | "ms";

export function rankTools(f: EstateFigures, measure: ToolMeasure): RankRow[] {
  return f.rank.tools.map((t) => ({ key: t.tool, label: t.tool ?? "name could not be read", value: measure === "calls" ? t.calls : t.ms, code: true }));
}

/** Calls with no price among the rows a spend ranking leaves out. */
export const unpricedIn = (rows: readonly { unpriced_calls: number }[]) => rows.reduce((s, r) => s + r.unpriced_calls, 0);

/* ═══════════════════ what needs a person ═══════════════════ */

export interface Need {
  id: string;
  /** The kind, as its mark reads. */
  kind: string;
  tone: Tone;
  title: string;
  agent: string;
  /** How long it has been open, milliseconds; null when the platform gave no time it opened. */
  age: number | null;
  /** Where it is cleared. */
  href: string;
  /** The attention queue's row it was read from; absent for a gate only the approvals inbox listed. */
  item?: AttentionItem;
  /** The run it stands in front of; "" when it names none. */
  run: string;
}

/** By attention kind (lib/api/l5.ts AttentionKind): every kind has its tone, an unknown one included. */
const NEED_TONE: Record<AttentionKind, Tone> = {
  gate: "warn",
  run: "err",
  fleet: "warn",
  lockdown: "err",
  refusal: "err",
  budget: "err",
  dead_letter: "queue",
  health: "err",
  drift: "warn",
  guardian: "err",
  side_channel: "warn",
  breaker: "err",
  override: "warn",
  rollback: "warn",
  policy_rollback: "err",
  attestation: "warn",
  retrieval: "warn",
  alert: "err",
  review: "warn",
  approval_request: "warn",
  delivery: "err",
  unknown: "warn",
};

const sentence = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * The open items, in the attention queue's own order, then any pending gate
 * the queue does not already list (the queue folds gates in; the inbox is
 * read as well so a gate shows even where the queue cannot be read). A gate
 * is cleared on the approvals page, everything else on Control.
 */
/**
 * What the Needs attention card may say, from its two reads (the attention queue and the approvals inbox). It says
 * "nothing is waiting" only once both have answered: while one is still being read, an empty other one proves nothing
 * (W3-shell-V1-09). `failed`: neither answered and one failed; `failed-empty`: nothing listed and a read failed.
 */
export function needsPhase(r: { attention: readonly unknown[] | null; attentionError: string; gates: readonly unknown[] | null; gatesError: string }, listed: number): "failed" | "reading" | "failed-empty" | "none" | "list" {
  if (r.attention === null && r.gates === null && Boolean(r.attentionError || r.gatesError)) return "failed";
  if ((r.attention === null && !r.attentionError) || (r.gates === null && !r.gatesError)) return "reading";
  if (listed === 0) return r.attentionError || r.gatesError ? "failed-empty" : "none";
  return "list";
}

export function needsOf(attention: readonly AttentionItem[] | null, gates: readonly Gate[] | null, now: number): Need[] {
  const out: Need[] = (attention ?? []).map((a) => ({
    id: a.id,
    kind: sentence(ATTENTION_LABEL[a.kind] ?? a.kind),
    tone: NEED_TONE[a.kind],
    title: a.title || a.detail || "An open item",
    agent: a.agent,
    age: a.since ? a.age_s * 1000 : null,
    href: a.kind === "gate" ? "/approvals" : "/control",
    item: a,
    run: a.run ?? "",
  }));
  const listed = new Set((attention ?? []).filter((a) => a.kind === "gate" && a.run).map((a) => a.run));
  const waiting = (g: Gate) => (g.waiting_since ? Date.parse(g.waiting_since) : NaN);
  const rest = (gates ?? []).filter((g) => !listed.has(g.run)).sort((a, b) => (waiting(a) || 0) - (waiting(b) || 0));
  for (const g of rest) {
    out.push({
      id: `gate:${g.run}`,
      kind: "Gate",
      tone: "warn",
      title: g.asks || `${g.node || "A step"} is waiting for an answer`,
      agent: g.agent,
      age: !now || Number.isNaN(waiting(g)) ? null : now - waiting(g),
      href: "/approvals",
      run: g.run,
    });
  }
  return out;
}
