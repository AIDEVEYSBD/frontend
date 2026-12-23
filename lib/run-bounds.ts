import { fmtUsd } from "@/lib/run-tree";
import { tooSmallUsd } from "@/lib/api/security-ui";

/**
 * Every bound that applies to a run, as `GET /api/runs/{id}/limits` answers it (the service's governance/bounds.py), and the
 * words the run page says them in. A figure the service does not know is said to be unknown, never drawn as 0.
 */

export type BoundState = "within" | "near" | "reached" | "unknown";

export interface Bound {
  key: string;
  /** limits, tool_budget, policy, guardian or deployment. */
  source: string;
  scopeKind: string;
  scopeRef: string;
  metric: string;
  tool: string;
  amount: number;
  window: string;
  used: number | null;
  raisedTo: number | null;
  action: string;
  state: BoundState;
  /** Why `used` is not known, or what it counts. */
  counts: string;
}

export interface RunBounds {
  run: string;
  asOf: string;
  ended: string;
  bounds: Bound[];
  policyChanged: boolean;
  /** When the guardian last watched; null when no bound here is the guardian's to apply, or the run has ended. */
  guardian: { at: string; recent: boolean } | null;
  acted: { at: string; limit: string; action: string; outcome: string; why: string }[];
}

type Rec = Record<string, unknown>;
const obj = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Read the answer. One without its list of bounds is an answer the console cannot read, never "no limit". */
export function runBoundsOf(body: unknown): RunBounds {
  const b = obj(body);
  if (!Array.isArray(b.bounds)) throw new Error("the run's limits were answered without their list");
  const guardian = b.guardian ? obj(b.guardian) : null;
  return {
    run: str(b.run),
    asOf: str(b.as_of),
    ended: str(b.ended),
    policyChanged: b.policy_changed === true,
    guardian: guardian && { at: str(guardian.at), recent: guardian.recent === true },
    acted: (Array.isArray(b.acted) ? b.acted : []).map(obj).map((a) => ({ at: str(a.at), limit: str(a.limit), action: str(a.action), outcome: str(a.outcome), why: str(a.why) })),
    bounds: b.bounds.map(obj).flatMap((x) => {
      const amount = num(x.amount);
      if (amount === null) return [];
      const state = ["within", "near", "reached"].includes(str(x.state)) ? (x.state as BoundState) : "unknown";
      return [{ key: str(x.key), source: str(x.source), scopeKind: str(x.scope_kind), scopeRef: str(x.scope_ref), metric: str(x.metric), tool: str(x.tool), amount, window: str(x.window), used: num(x.used), raisedTo: num(x.raised_to), action: str(x.action), state, counts: str(x.counts) }];
    }),
  };
}

const METRIC: Record<string, string> = {
  cost_usd: "Cost",
  tokens: "Tokens",
  requests: "Model calls",
  refusals: "Refused calls",
  tool_calls: "Tool calls",
  tool_cost_usd: "Tool cost",
  duration_s: "Run time",
  call_seconds: "Time of one tool call",
  steps: "Steps",
  retries: "Retries",
  runs: "Runs at once",
  sub_runs: "Sub-runs at once",
  depth: "Sub-run depth",
  starts: "Runs started",
  tree_runs: "Runs in this tree",
  silence_s: "Silence from the agent",
};

const USD = new Set(["cost_usd", "tool_cost_usd"]);
const SECONDS = new Set(["duration_s", "call_seconds", "silence_s"]);

export function boundTitle(b: Bound): string {
  const name = b.metric === "duration_s" && b.tool ? "Tool time" : b.metric === "tool_calls" && b.window === "now" ? "Tool calls at once" : (METRIC[b.metric] ?? b.metric);
  return b.tool && b.tool !== "*" ? `${name} · ${b.tool}` : name;
}

/** An amount in the metric's own unit. */
export function boundAmount(metric: string, x: number): string {
  if (USD.has(metric)) return tooSmallUsd(x) ?? fmtUsd(x);
  if (SECONDS.has(metric)) return x < 120 ? `${Number(x.toFixed(1))} s` : x < 7200 ? `${Number((x / 60).toFixed(1))} min` : `${Number((x / 3600).toFixed(1))} h`;
  return x.toLocaleString("en-GB");
}

const EVERY: Record<string, string> = { minute: " a minute", hour: " an hour", day: " a day", week: " a week", month: " a month" };

/** The most it allows: "$5.00 a day", "40 a minute". A raise in force is said, since it is what counts then. */
export function boundMost(b: Bound): string {
  const most = `${boundAmount(b.metric, b.amount)}${EVERY[b.window] ?? ""}`;
  return b.raisedTo !== null && b.raisedTo > b.amount ? `${most}, raised to ${boundAmount(b.metric, b.raisedTo)}` : most;
}

/** Whose usage it counts. A shared bound counts more than this run, and says so; one per run counts the run's whole tree. */
export function boundScope(b: Bound, run: string): string {
  if (b.scopeKind === "run") return b.source !== "limits" ? "This run" : b.scopeRef === run ? "This run and its sub-runs" : `Run ${b.scopeRef} and its sub-runs`;
  if (b.window === "run" || b.scopeKind === "tree") return "This run's whole tree";
  if (b.window === "call") return "Each call";
  if (b.scopeKind === "deployment") return "Everything on Saros";
  if (b.scopeKind === "use_case") return `Use case ${b.scopeRef}`;
  if (b.scopeKind === "person") return `Calls for ${b.scopeRef}`;
  return "All runs of this agent";
}

const THEN: Record<string, string> = {
  refuse: "then refused",
  hold: "then waits for a person",
  stop: "then the run is stopped",
  raise: "then raised to a person",
  close: "then the run is closed",
  cut: "then the call is cut short",
  flag: "flagged only",
  alert: "alert only",
  warn: "then marked, and it goes on",
};
const SET_IN: Record<string, string> = { limits: "Limits", tool_budget: "Tool budget", policy: "Agent's policy", guardian: "Guardian", deployment: "Deployment setting" };

export const boundThen = (b: Bound): string => [THEN[b.action] ?? b.action, SET_IN[b.source] ?? b.source].filter(Boolean).join(" · ");

/** What is counted against it now. */
export function boundUsed(b: Bound): string {
  if (b.used !== null) return boundAmount(b.metric, b.used);
  return b.window === "call" ? "" : `not known${b.counts ? `: ${b.counts}` : ""}`;
}

/** The state of the read: not asked for (null), being read, failed with why, or read. */
export type BoundsRead = { state: "reading" } | { state: "failed"; why: string } | { state: "read"; bounds: RunBounds };

const covers = (b: Bound, metric: string) => b.metric === metric && b.window !== "now" && (!b.tool || b.tool === "*");

/** The tightest bound on this run alone for a metric; a shared one is not a ceiling the run's own figure can be drawn against. */
export function ownBound(r: RunBounds, metric: string): Bound | null {
  const own = r.bounds.filter((b) => covers(b, metric) && b.window === "run").sort((a, b) => a.amount - b.amount);
  return own[0] ?? null;
}

/** Limits on this metric for some tools only: not a ceiling on the run's calls, and not nothing either. */
const onTools = (r: RunBounds, metric: string) => r.bounds.filter((b) => b.metric === metric && b.window !== "now" && b.tool && b.tool !== "*").length;

/** What to say where a run has no ceiling of its own: never "none" while one that is shared applies, or while it is not known. */
export function noOwnBound(read: BoundsRead, metric: string): string {
  if (read.state === "reading") return "reading its limits…";
  if (read.state === "failed") return "limits not read";
  const shared = read.bounds.bounds.filter((b) => covers(b, metric)).length;
  const tools = onTools(read.bounds, metric);
  return [shared ? `${shared} shared limit${shared === 1 ? "" : "s"} appl${shared === 1 ? "ies" : "y"}` : "", tools ? `${tools} limit${tools === 1 ? "" : "s"} on single tools` : ""].filter(Boolean).join(", ") || "no limit set";
}

/** The one line that says what the figures are as of, and what is not watched. */
export function boundsNotes(r: RunBounds): { tone: "faint" | "warn"; text: string }[] {
  const out: { tone: "faint" | "warn"; text: string }[] = [];
  if (r.ended) out.push({ tone: "faint", text: "This run has ended. Shared limits show today's figures." });
  if (r.policyChanged) out.push({ tone: "warn", text: "The agent's policy changed after this run opened. These are today's limits." });
  if (r.guardian && !r.guardian.recent) out.push({ tone: "warn", text: "The guardian is not watching now, so its limits are not acted on." });
  return out;
}

export const reachedCount = (r: RunBounds): number => r.bounds.filter((b) => b.state === "reached").length;
