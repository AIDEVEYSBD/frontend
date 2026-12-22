/**
 * The run list as `GET /api/runs` serves it: what a reader asked for, the address that asks it, and the totals the service
 * counted. Every filter is the service's, so a filter reads the whole record and never only the rows this page holds.
 *
 * A further filter (a scope value, a subagent, a person) is one more member of `RunFilters` and one more line of
 * `runListPath`; a further count is one more member of `RunTotals`.
 */

import { nameOf } from "@/lib/names";

export interface RunFilters {
  /** Text the run's id, agent, workload, owner or the person it was opened for holds. */
  q: string;
  /** One agent's runs, by its id. */
  agent: string;
  /** One state (contract `RunState.state`). */
  state: string;
  scope: "" | "mine" | "team" | "all";
  /** Leave out a canary's shadow runs. */
  hideShadows: boolean;
}

export const NO_FILTERS: RunFilters = { q: "", agent: "", state: "", scope: "", hideShadows: false };

/** Every state the list can be filtered by, in the order a run passes through them. */
export const LIST_STATES = ["running", "suspended", "done", "failed", "killed", "closed"] as const;

/** Whether anything narrows the list, whose runs it shows included. */
export const narrowed = (f: RunFilters): boolean => Boolean(f.q.trim() || f.agent || f.state || f.scope === "mine" || f.hideShadows);

/** The address of one page: the first asks for the totals, a later one only for its rows. */
export function runListPath(f: RunFilters, cursor = ""): string {
  const p = new URLSearchParams();
  if (f.scope) p.set("scope", f.scope);
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.agent) p.set("agent", f.agent);
  if (f.state) p.set("state", f.state);
  if (f.hideShadows) p.set("shadows", "without");
  if (cursor) p.set("cursor", cursor);
  else p.set("totals", "true");
  return `/api/runs?${p}`;
}

export interface RunTotals {
  /** Runs under every filter. */
  runs: number;
  /** Per state, under every filter but the state. */
  states: Record<string, number>;
  /** Shadow runs under every filter, counted whether or not they are shown. */
  shadows: number;
  /** The agents with a run under every filter but the agent, most runs first. */
  agents: { id: string; name: string; runs: number }[];
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The totals of an answer; null when it carries none, and then no total is shown. */
export function runTotalsOf(body: unknown): RunTotals | null {
  const t = (body as { totals?: unknown } | null)?.totals as Partial<RunTotals> | null | undefined;
  if (!t || typeof t !== "object" || !num(t.runs)) return null;
  const agents = Array.isArray(t.agents) ? t.agents.filter((a) => a && typeof a.id === "string" && a.id && num(a.runs)) : [];
  return {
    runs: t.runs,
    states: Object.fromEntries(Object.entries(t.states ?? {}).filter(([, n]) => num(n))),
    shadows: num(t.shadows) ? t.shadows : 0,
    agents: agents.map((a) => ({ id: a.id, name: a.name || a.id, runs: a.runs })),
  };
}

/** The next page after the rows held: a run that is already held is not listed twice. */
export function withPage<T extends { id: string }>(held: T[], page: T[]): T[] {
  const ids = new Set(held.map((r) => r.id));
  return [...held, ...page.filter((r) => !ids.has(r.id))];
}

const n = (x: number) => x.toLocaleString("en-GB");

/** How many runs there are, and how many of them are on the page. With no total from the service, only what is loaded is claimed. */
export function countLine(loaded: number, totals: RunTotals | null, more: boolean): string {
  if (!totals) return more ? `${n(loaded)} runs loaded, more on record` : `${n(loaded)} run${loaded === 1 ? "" : "s"}`;
  const all = `${n(totals.runs)} run${totals.runs === 1 ? "" : "s"}`;
  return loaded < totals.runs ? `${all} · ${n(loaded)} shown` : all;
}

/** The agent picker's options: every agent with a run in view, and the picked one when nothing of it is left under the other filters. */
export function agentOptions(totals: RunTotals | null, picked: string): { value: string; label: string }[] {
  const known = totals?.agents ?? [];
  const names = new Map<string, number>();
  for (const a of known) names.set(a.name, (names.get(a.name) ?? 0) + 1);
  return [
    { value: "", label: "Every agent" },
    // Two agents of one name are told apart by their ids.
    ...known.map((a) => ({ value: a.id, label: `${(names.get(a.name) ?? 0) > 1 ? `${a.name} · ${nameOf(a.id)}` : a.name} (${n(a.runs)})` })),
    ...(picked && !known.some((a) => a.id === picked) ? [{ value: picked, label: `${nameOf(picked)} (0)` }] : []),
  ];
}
