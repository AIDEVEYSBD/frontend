/**
 * The agents inside an external agent, over one run, as `GET /api/runs/{id}/subagents` answers them (the service's
 * governance/subflow.py), and the picture of them: which stand side by side, and which line joins which.
 *
 * Nothing is drawn that was not reported or declared: an agent with no parent has no line, a declared parent's line is
 * dashed, and a state is shown only when the agent reported one.
 */

export interface InsideAgent {
  /** Null for the calls that named no agent. */
  name: string | null;
  title: string;
  purpose: string;
  declared: boolean;
  declaredParent: string | null;
  /** A name, "." for the run itself, or null. */
  parent: string | null;
  parentBasis: "reported" | "declared" | "not_reported";
  visits: number;
  /** [from, to] in ms from the run's start. */
  spans: [number, number][];
  spansTruncated: boolean;
  state: "started" | "finished" | "failed" | null;
  lastOutcome: string | null;
  modelCalls: number;
  toolCalls: number;
  refusals: number;
  failures: number;
  tokens: number;
  costUsd: number | null;
  unpricedCalls: number;
  findings: number;
  screening: { checked: number; flagged: number; withheld: number; blocked: number; notScreened: number };
}

export interface InsideRun {
  run: string;
  ended: string;
  declares: boolean;
  agents: InsideAgent[];
  idle: { name: string; title: string; purpose: string }[];
  unknownParents: string[];
  loops: string[];
  totals: { modelCalls: number; toolCalls: number; tokens: number; costUsd: number | null; refusals: number; findings: number };
}

type Rec = Record<string, unknown>;
const obj = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const money = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function insideRunOf(body: unknown): InsideRun {
  const b = obj(body);
  if (!Array.isArray(b.agents)) throw new Error("the run's subagents were answered without their list");
  const t = obj(b.totals);
  return {
    run: str(b.run),
    ended: str(b.ended),
    declares: b.declares === true,
    idle: list(b.idle).map(obj).map((i) => ({ name: str(i.name), title: str(i.title), purpose: str(i.purpose) })),
    unknownParents: list(b.unknown_parents).filter((x): x is string => typeof x === "string"),
    loops: list(b.loops).filter((x): x is string => typeof x === "string"),
    totals: { modelCalls: num(t.model_calls), toolCalls: num(t.tool_calls), tokens: num(t.tokens), costUsd: money(t.cost_usd), refusals: num(t.refusals), findings: num(t.findings) },
    agents: b.agents.map(obj).map((a) => {
      const s = obj(a.screening);
      return {
        name: typeof a.name === "string" ? a.name : null,
        title: str(a.title),
        purpose: str(a.purpose),
        declared: a.declared === true,
        declaredParent: str(a.declared_parent) || null,
        parent: str(a.parent) || null,
        parentBasis: a.parent_basis === "reported" || a.parent_basis === "declared" ? a.parent_basis : "not_reported",
        visits: num(a.visits),
        spans: list(a.spans).flatMap((x) => (Array.isArray(x) && typeof x[0] === "number" && typeof x[1] === "number" ? [[x[0], x[1]] as [number, number]] : [])),
        spansTruncated: a.spans_truncated === true,
        state: ["started", "finished", "failed"].includes(str(a.state)) ? (a.state as InsideAgent["state"]) : null,
        lastOutcome: str(a.last_outcome) || null,
        modelCalls: num(a.model_calls),
        toolCalls: num(a.tool_calls),
        refusals: num(a.refusals),
        failures: num(a.failures),
        tokens: num(a.tokens),
        costUsd: money(a.cost_usd),
        unpricedCalls: num(a.unpriced_calls),
        findings: num(a.findings),
        screening: { checked: num(s.checked), flagged: num(s.flagged), withheld: num(s.withheld), blocked: num(s.blocked), notScreened: num(s.not_screened) },
      };
    }),
  };
}

export const agentKey = (a: Pick<InsideAgent, "name" | "parent" | "parentBasis">) => `${a.name ?? ""}\n${a.parentBasis === "reported" ? a.parent : ""}`;
/** How many agents a run names: one that worked under two parents has two tiles, and is one agent. */
export const agentsNamed = (run: Pick<InsideRun, "agents">): number => new Set(run.agents.flatMap((a) => (a.name === null ? [] : [a.name]))).size;

/**
 * Whether a journal entry is of this agent, by the service's own rule (governance/subflow.py): an entry with no parent is counted
 * under the one parent its agent reported, and when the service could not be certain it answered those entries as a row of their own.
 */
export function entryIsOf(a: InsideAgent, run: Pick<InsideRun, "agents">, label: string | null, parent: string | null): boolean {
  if (label !== a.name) return false;
  if (a.name === null) return true;
  if (a.parentBasis !== "reported") return parent === null;
  return parent === a.parent || (parent === null && !run.agents.some((b) => b.name === a.name && b.parentBasis !== "reported"));
}
/** What a run whose app named no agent says, wherever its agents would stand. An answer that could not be read says its error instead. */
export const NO_SUBAGENTS = "No subagents reported by the app";
/** A run's page, opened on its Agents view. */
export const runAgentsHref = (run: string) => `/runs?id=${encodeURIComponent(run)}&view=agents`;
export const agentLabel = (a: Pick<InsideAgent, "name" | "title">) => (a.name === null ? "Not labelled" : a.title || a.name);

/** The state in words, by report only. Without one: what became of its last call, and never "finished". */
export function stateWords(a: Pick<InsideAgent, "state" | "lastOutcome">, ended: boolean): { text: string; tone: "ok" | "err" | "run" | "neutral" } {
  if (a.state === "finished") return { text: "Finished", tone: "ok" };
  if (a.state === "failed") return { text: "Failed", tone: "err" };
  if (a.state === "started") return ended ? { text: "Started, end not reported", tone: "neutral" } : { text: "Started", tone: "run" };
  const last: Record<string, string> = { answered: "Last call answered", refused: "Last call refused", failed: "Last call failed", held: "Last call held for a person", stopped: "Last call stopped", open: "Last call has no outcome" };
  return { text: last[a.lastOutcome ?? ""] ?? "State not reported", tone: "neutral" };
}

/** Whose word its parent is. */
export function parentWords(a: InsideAgent, unknown: readonly string[]): string {
  if (a.name === null) return "";
  if (!a.parent) return "Parent not reported";
  const who = a.parent === "." ? "the run" : a.parent;
  const notes = [a.parentBasis === "declared" ? "declared" : "", a.parent !== "." && unknown.includes(a.parent) ? "not seen in this run" : "", a.parentBasis === "reported" && a.declaredParent && a.declaredParent !== a.parent ? `declared under ${a.declaredParent}` : ""].filter(Boolean);
  return `Started by ${who}${notes.length ? ` (${notes.join("; ")})` : ""}`;
}

/** Each row once, under the agent that started it and one step in; the calls that named none come last. A loop has no top: its agents stand unindented. */
export function nested(run: Pick<InsideRun, "agents">): { agent: InsideAgent; depth: number }[] {
  const out: { agent: InsideAgent; depth: number }[] = [];
  const seen = new Set<InsideAgent>();
  const names = new Set(run.agents.flatMap((a) => (a.name === null ? [] : [a.name])));
  const put = (agent: InsideAgent, depth: number) => {
    if (seen.has(agent)) return;
    seen.add(agent);
    out.push({ agent, depth });
    if (agent.name !== null) for (const child of run.agents) if (child.name !== null && child.parent === agent.name) put(child, depth + 1);
  };
  for (const a of run.agents) if (a.name !== null && (!a.parent || !names.has(a.parent))) put(a, 0);
  for (const a of run.agents) if (a.name !== null) put(a, 0);
  for (const a of run.agents) put(a, 0);
  return out;
}

/* ═══════════════════ the picture ═══════════════════ */

export interface Tile {
  key: string;
  agent: InsideAgent;
  /** Left to right in time; agents in one column were at work at the same time. */
  column: number;
  row: number;
}

export interface Line {
  from: string;
  to: string;
  /** Dashed when the parent is only declared. */
  dashed: boolean;
}

const overlap = (a: [number, number][], b: [number, number][]): boolean => {
  let [i, j] = [0, 0];
  while (i < a.length && j < b.length) {
    if (a[i][0] < b[j][1] && b[j][0] < a[i][1]) return true;
    if (a[i][1] <= b[j][1]) i += 1;
    else j += 1;
  }
  return false;
};

/** Tiles in the order the agents first worked: one that overlapped another of the last column stands in it, else a new column begins. */
export function flowOf(run: Pick<InsideRun, "agents" | "loops">): { tiles: Tile[]; lines: Line[]; columns: number } {
  const order = [...run.agents].sort((a, b) => (a.spans[0]?.[0] ?? Infinity) - (b.spans[0]?.[0] ?? Infinity));
  const tiles: Tile[] = [];
  let column = -1;
  let held: InsideAgent[] = [];
  for (const agent of order) {
    if (column < 0 || !held.some((h) => overlap(h.spans, agent.spans))) {
      column += 1;
      held = [];
    }
    tiles.push({ key: agentKey(agent), agent, column, row: held.length });
    held.push(agent);
  }
  const lines: Line[] = [];
  for (const t of tiles) {
    const { name, parent, parentBasis } = t.agent;
    // A loop has no top to draw from; its agents stand alone and the page says so.
    if (name === null || !parent || parent === "." || run.loops.includes(name)) continue;
    const above = tiles.find((x) => x.agent.name === parent && x.key !== t.key);
    if (above) lines.push({ from: above.key, to: t.key, dashed: parentBasis === "declared" });
  }
  return { tiles, lines, columns: column + 1 };
}

/** More tiles than this read better as a table. */
export const TILES_MOST = 30;
