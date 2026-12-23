import { request } from "./shell";
import { errorText } from "./client";
import { DoorError } from "./l5";
import { ownOnlyOf, type OwnOnly } from "../own-only";

/**
 * The agents inside a workload: `GET /api/subagents?workload=<id>` (or
 * `?agent=<id>`), permission `view`, over the runs the person may see.
 *
 * An attached agent (SAST) is one identity with several agents inside it; it
 * labels each model call and tool call with the `X-Agentfactory-Subagent`
 * header, and each row here is one label (`source: "reported"`). Calls it did
 * not label are one row with `name: null`. A platform-built agent lists the
 * nodes of its definition (`source: "definition"`). The rows add up to
 * `totals`, the unlabelled row included. A workload with nothing connected
 * answers `agent: null` with `reason`.
 *
 * Read defensively, as lib/api/l7.ts reads its doors: unknown is kept as
 * null (a cost with no price set, the time of a row never seen), never as 0.
 */

export type SubagentSource = "reported" | "definition";

export interface SubagentFigures {
  runs: number;
  model_calls: number;
  models: string[];
  tokens_in: number;
  tokens_out: number;
  /** Priced as the ledger prices it; null when no call in it had a price set. */
  cost_usd: number | null;
  /** Model calls on a model with no price set: counted apart, never as $0. */
  unpriced_calls: number;
  tool_calls: number;
  tools: { name: string; calls: number }[];
  refusals: number;
  findings: number;
  last_seen: string | null;
}

export interface SubagentRow extends SubagentFigures {
  /** null: the calls the agent did not label. */
  name: string | null;
  source: SubagentSource;
  /** In the list the agent's approved policy declares; undefined where that is not a question (a platform-built agent, an older service). */
  declared?: boolean;
  title: string;
  purpose: string;
  /** Who started it: an agent's name or "." for the run itself, and whose word that is. */
  parents: { name: string; basis: "reported" | "declared" }[];
}

export interface SubagentsAnswer {
  agent: { id: string; kind: "attached" | "saved" | "application" } | null;
  /** Why the list is empty (no agent is connected to this workload, ...); null otherwise. */
  reason: string | null;
  agents: SubagentRow[];
  totals: SubagentFigures;
  /** The reader sees only the runs they started, so these figures leave out everybody else's; null for whoever sees them all. */
  ownOnly: OwnOnly | null;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

function figuresOf(v: unknown): SubagentFigures {
  const o = obj(v);
  return {
    runs: num(o.runs),
    model_calls: num(o.model_calls),
    models: Array.isArray(o.models) ? o.models.filter((m): m is string => typeof m === "string" && m !== "") : [],
    tokens_in: num(o.tokens_in),
    tokens_out: num(o.tokens_out),
    cost_usd: numOrNull(o.cost_usd),
    unpriced_calls: num(o.unpriced_calls),
    tool_calls: num(o.tool_calls),
    tools: (Array.isArray(o.tools) ? o.tools : [])
      .map((t) => obj(t))
      .filter((t) => typeof t.name === "string" && t.name)
      .map((t) => ({ name: t.name as string, calls: num(t.calls) })),
    refusals: num(o.refusals),
    findings: num(o.findings),
    last_seen: strOrNull(o.last_seen),
  };
}

export function subagentsOf(v: unknown): SubagentsAnswer {
  const o = obj(v);
  const a = obj(o.agent);
  const agent = typeof a.id === "string" && a.id ? { id: a.id, kind: a.kind === "saved" ? ("saved" as const) : a.kind === "application" ? ("application" as const) : ("attached" as const) } : null;
  return {
    agent,
    reason: strOrNull(o.reason),
    agents: (Array.isArray(o.agents) ? o.agents : []).map((r) => {
      const row = obj(r);
      return { ...figuresOf(row), name: strOrNull(row.name), source: row.source === "reported" ? "reported" : "definition", ...(typeof row.declared === "boolean" ? { declared: row.declared } : {}), title: strOrNull(row.title) ?? "", purpose: strOrNull(row.purpose) ?? "",
        parents: (Array.isArray(row.parents) ? row.parents : []).map(obj).flatMap((p) => (typeof p.name === "string" && p.name ? [{ name: p.name, basis: p.basis === "declared" ? ("declared" as const) : ("reported" as const) }] : [])) };
    }),
    totals: figuresOf(o.totals),
    ownOnly: ownOnlyOf(o.own_only),
  };
}

/** `GET /api/subagents?workload=<id>` or `?agent=<id>`. A refusal or a 501 throws a DoorError carrying the backend's own sentence. */
export async function getSubagents(of: { workload: string } | { agent: string }): Promise<SubagentsAnswer> {
  const q = "workload" in of ? `workload=${encodeURIComponent(of.workload)}` : `agent=${encodeURIComponent(of.agent)}`;
  const path = `/api/subagents?${q}`;
  const res = await request(path, { cache: "no-store", credentials: "include" });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const page = typeof json !== "object" || json === null;
    throw new DoorError(errorText(page ? (text.trimStart().startsWith("<") ? null : text) : json, res, "GET", path), res.status, obj(json));
  }
  if (typeof json !== "object" || json === null) throw new DoorError(`the backend answered GET ${path} with something that is not JSON`, res.status, {});
  return subagentsOf(json);
}

/** A cost as this modal says it: "No price set" when calls were unpriced and nothing was priced, "—" when there was nothing to price, a partial sum with the unpriced calls beside it. Never $0 for unknown. */
export function subagentCostText(f: Pick<SubagentFigures, "cost_usd" | "unpriced_calls" | "model_calls">): string {
  const money = (n: number) => (n > 0 && n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`);
  if (f.cost_usd === null) return f.unpriced_calls ? "No price set" : "—";
  if (!f.model_calls && f.cost_usd === 0) return "—";
  return f.unpriced_calls ? `${money(f.cost_usd)} + ${f.unpriced_calls} unpriced` : money(f.cost_usd);
}
