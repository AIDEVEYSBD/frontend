/**
 * The run list as `GET /api/runs` serves it: what a reader asked for, the address that asks it, and the totals the service
 * counted. Every filter is the service's, so a filter reads the whole record and never only the rows this page holds.
 *
 * A further filter (a scope value, a subagent, a person) is one more member of `RunFilters` and one more line of
 * `runListPath`; a further count is one more member of `RunTotals`.
 */

import { nameOf } from "@/lib/names";
import type { Win } from "@/components/window-pick";

export interface RunFilters {
  /** Text the run's id, agent, workload, owner or the person it was opened for holds. */
  q: string;
  /** One agent's runs, by its id. */
  agent: string;
  /** One state (contract `RunState.state`). */
  state: string;
  scope: "" | "mine" | "team" | "all";
  /** Leave out a canary's shadow runs, as every count of runs does. The list opens so; they are shown when asked for. */
  hideShadows: boolean;
  /** Reported scope values, `type:value`: one type widens, different types narrow; a value takes in those beneath it. */
  scopes: string[];
  /** One result of the scope check. */
  scopeCheck: string;
  /** Runs started in this window; "all" is every run. */
  window: Win;
  /** Test apps' runs too. */
  tests: boolean;
}

/** The longest text the service searches for; it refuses a longer one rather than search for a part of it. */
export const SEARCH_MOST = 200;

export const NO_FILTERS: RunFilters = { q: "", agent: "", state: "", scope: "", hideShadows: true, scopes: [], scopeCheck: "", window: "all", tests: false };

/** Every state the list can be filtered by, in the order a run passes through them. */
export const LIST_STATES = ["running", "suspended", "done", "failed", "killed", "closed"] as const;

/** Whether anything narrows the list, whose runs it shows included. */
export const narrowed = (f: RunFilters): boolean => Boolean(f.q.trim() || f.agent || f.state || f.scope === "mine" || !f.hideShadows || f.scopes.length || f.scopeCheck || f.window !== "all");

function asked(f: RunFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.scope) p.set("scope", f.scope);
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.agent) p.set("agent", f.agent);
  if (f.state) p.set("state", f.state);
  if (f.hideShadows) p.set("shadows", "without");
  for (const s of f.scopes) p.append("scope_value", s);
  if (f.scopeCheck) p.set("scope_check", f.scopeCheck);
  if (f.window !== "all") p.set("window", f.window);
  if (f.tests) p.set("tests", "true");
  return p;
}

const WINS: readonly string[] = ["24h", "7d", "30d", "90d", "all"];

/** What a link to the Runs page asks for (`?app=&state=&window=&shadows=with&tests=true`; `of` is another word for `app`); anything else is every run. */
export function filtersIn(q: { get(name: string): string | null }): RunFilters {
  const win = q.get("window") ?? "";
  const state = q.get("state") ?? "";
  return {
    ...NO_FILTERS,
    agent: q.get("app") ?? q.get("of") ?? "",
    state: (LIST_STATES as readonly string[]).includes(state) ? state : "",
    hideShadows: q.get("shadows") !== "with",
    window: WINS.includes(win) ? (win as Win) : "all",
    tests: q.get("tests") === "true",
  };
}

/** The address of one page: the first asks for the totals, a later one only for its rows. */
export function runListPath(f: RunFilters, cursor = ""): string {
  const p = asked(f);
  if (cursor) p.set("cursor", cursor);
  else p.set("totals", "true");
  return `/api/runs?${p}`;
}

/** The address of the counts per value of one scope type, under every filter but that type's own: picking a value never empties the others. */
export function scopeGroupsPath(f: RunFilters, type: string): string {
  if (!type) return "/api/runs/scope-groups";
  const p = asked({ ...f, scopes: f.scopes.filter((s) => !s.startsWith(`${type}:`)) });
  p.set("type", type);
  return `/api/runs/scope-groups?${p}`;
}

export interface ScopeGroups {
  type: string;
  types: string[];
  groups: { value: string; label: string; runs: number }[];
  unknown: number;
  notReported: number;
  /** A run can count under more than one value. */
  overlapping: boolean;
}

export function scopeGroupsOf(body: unknown): ScopeGroups {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (!Array.isArray(b.groups) || !Array.isArray(b.types)) throw new Error("the scope counts were answered without their list");
  const groups = (b.groups as Record<string, unknown>[]).flatMap((g) => (typeof g?.value === "string" && num(g.runs) ? [{ value: g.value, label: typeof g.label === "string" ? g.label : "", runs: g.runs }] : []));
  return { type: typeof b.type === "string" ? b.type : "", types: b.types.filter((t): t is string => typeof t === "string"), groups, unknown: num(b.unknown) ? b.unknown : 0, notReported: num(b.not_reported) ? b.not_reported : 0, overlapping: b.overlapping === true };
}

export interface RunTotals {
  /** Runs under every filter. */
  runs: number;
  /** Per state, under every filter but the state. */
  states: Record<string, number>;
  /** Shadow runs under every filter, counted whether or not they are shown. */
  shadows: number;
  /** Per result of the scope check, under every filter but that one; "" is a run that reported no scope. */
  scopeChecks: Record<string, number>;
  /** The agents with a run under every filter but the agent, most runs first. */
  agents: { id: string; name: string; runs: number }[];
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The totals of an answer; null when it carries none, and then no total is shown. */
export function runTotalsOf(body: unknown): RunTotals | null {
  const t = (body as { totals?: unknown } | null)?.totals as Partial<RunTotals> | null | undefined;
  if (!t || typeof t !== "object" || !num(t.runs)) return null;
  const counts = (v: unknown) => Object.fromEntries(Object.entries((v ?? {}) as Record<string, unknown>).filter((x): x is [string, number] => num(x[1])));
  const agents = Array.isArray(t.agents) ? t.agents.filter((a) => a && typeof a.id === "string" && a.id && num(a.runs)) : [];
  return {
    runs: t.runs,
    states: counts(t.states),
    scopeChecks: counts((t as { scope_checks?: unknown }).scope_checks),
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
