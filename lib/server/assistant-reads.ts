import { internalHeaders } from "@/lib/server/auth";
import { READ_TOOLS } from "@/lib/server/console-tools";
import { CONTROLS } from "@/lib/guardrails";
import type { RowList } from "@/lib/server/assistant-blocks";

/**
 * The console assistant's reads, each answering its whole result.
 *
 * The same read-only tools as the platform's MCP server (console-tools.ts),
 * with the same names and descriptions, over the same APIs, called the same
 * way. The difference is what comes back: an object, not a clipped string,
 * so the assistant's board (assistant-blocks.ts) can keep the whole result
 * under a read id and fill blocks from it, while the model reads a
 * shortened copy. Each read declares the lists in its answer whose rows are
 * records, so a row links to its record's page, and the console page its
 * figures are shown on, which a tile filled from it opens.
 *
 * A read that fails (the API answers an error status, or no JSON) answers
 * `{error}`, never data that looks like an answer.
 *
 * `overview` is the reading taken before every turn, kept as read r0.
 */

export type ReadResult = { answer: unknown } | { error: string };
type Rec = Record<string, unknown>;

export interface ReadDef {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  lists: RowList[];
  /** The console page this read's figures are shown on. */
  page: (args: Rec) => string;
}

class ReadFailed extends Error {}

/** The journal control keys, as the register names them (the policy engine journals the key; people read the id and title). */
const CONTROL_OF_KEY: Record<string, string> = {
  capability: "AF-AC-01",
  scope: "AF-AC-02",
  "injection.action": "AF-DP-02",
  egress: "AF-AC-04",
  taint: "AF-DP-01",
  gate: "AF-HO-01",
  "injection.input": "AF-DP-04",
  "contract.breach": "AF-IN-01",
  depth: "AF-RS-02",
};
const controlOf = (key: unknown) => {
  const id = CONTROL_OF_KEY[String(key)] ?? null;
  return { control_id: id, control_title: id ? CONTROLS.find((c) => c.id === id)?.title ?? null : null };
};
function byControl(counts: unknown): Rec[] {
  const c = (counts && typeof counts === "object" ? counts : {}) as Record<string, number>;
  return Object.entries(c)
    .map(([key, firings]) => {
      const { control_id, control_title } = controlOf(key);
      return { control_id, title: control_id && control_title ? `${control_id} ${control_title}` : key, journal_key: key, firings: Number(firings) || 0 };
    })
    .sort((a, b) => b.firings - a.firings);
}

const arr = (v: unknown): Rec[] => (Array.isArray(v) ? (v as Rec[]) : []);

async function api(origin: string, path: string, init?: RequestInit, timeoutMs = 25_000): Promise<Rec> {
  let res: Response;
  try {
    res = await fetch(`${origin}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs), headers: { "content-type": "application/json", ...internalHeaders(), ...(init?.headers ?? {}) } });
  } catch (e) {
    throw new ReadFailed(`the read could not reach ${path} (${(e as Error).name === "TimeoutError" ? "timed out" : (e as Error).message})`);
  }
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ReadFailed(`${path} answered HTTP ${res.status} with no JSON`);
  }
  // Only an error status fails a read: an API that answers 200 with an error beside its data (the knowledge base when its store is
  // not ready) still answers, as the MCP tool over it does.
  const err = body && typeof body === "object" && !Array.isArray(body) ? (body as Rec).error : undefined;
  if (!res.ok) throw new ReadFailed(typeof err === "string" && err ? `${path} answered HTTP ${res.status}: ${err}` : `${path} answered HTTP ${res.status}`);
  return (body ?? {}) as Rec;
}

const described = (name: string) => {
  const t = READ_TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(`console-tools has no read called ${name}`);
  return { name: t.name, description: t.description, inputSchema: t.inputSchema };
};

/** A recent run as the lists show it. */
const runRow = (r: Rec) => ({
  id: r.id ?? null,
  system: r.system ?? null,
  state: r.state ?? null,
  at: r.at ?? null,
  ms: r.ms ?? null,
  cost: typeof r.cost === "number" ? r.cost : null,
  tokens: r.tokens ?? null,
  denials: r.denials ?? null,
  modelCalls: r.modelCalls ?? null,
  toolCalls: r.toolCalls ?? null,
  models: r.models ?? null,
});

export const READS: ReadDef[] = [
  {
    ...described("platform_status"),
    lists: [
      { path: "runs", kind: "run", idField: "id", most: 2000, keep: 12 },
      { path: "live", kind: "run", idField: "id" },
    ],
    page: () => "/control",
  },
  {
    ...described("control_firings"),
    lists: [
      { path: "recent", kind: "run", idField: "run", most: 40, keep: 12 },
      { path: "byControl", kind: "control", idField: "control_id" },
    ],
    page: () => "/guardrails",
  },
  {
    ...described("knowledge_status"),
    lists: [
      { path: "staged", kind: "document", idField: "id", most: 50, keep: 10 },
      { path: "admissions", kind: "document", idField: "document_id", most: 25, keep: 10 },
      { path: "sources", kind: "source", idField: "name" },
    ],
    page: () => "/knowledge",
  },
  {
    ...described("search_knowledge"),
    lists: [{ path: "hits", kind: "document", idField: "documentId" }],
    page: () => "/knowledge",
  },
  {
    ...described("configuration"),
    // The MCP tool's description, plus the steer the assistant needs: its overview (r0) names no model.
    description: `${described("configuration").description} Read it before answering any question about models: which model is the default and why (defaultModel, classDefaults), which are offered, their prices (price_in and price_out are US dollars per million tokens).`,
    lists: [
      ...["models", "gates", "vaultKeys", "apiKeys"].map((p) => ({ path: p, kind: "configuration" as const, idField: "id", keep: 12 })),
      { path: "sources", kind: "configuration", idField: "id", keep: 8 },
      { path: "tools", kind: "configuration", idField: "tool", keep: 10 },
    ],
    page: () => "/configuration",
  },
  {
    ...described("pending_gates"),
    lists: [{ path: "pending", kind: "run", idField: "run" }],
    page: () => "/control",
  },
  {
    ...described("run_record"),
    lists: [{ path: "journal.last", kind: null, idField: "seq", total: "journal.entries", keep: 20 }],
    page: (args) => {
      const id = String(args.id ?? "").trim();
      return /^[a-zA-Z0-9._-]+$/.test(id) ? `/runs?id=${encodeURIComponent(id)}` : "/runs";
    },
  },
  {
    ...described("list_workflows"),
    lists: [{ path: "workflows", kind: "workflow", idField: "id", total: "total" }],
    page: () => "/workflows",
  },
  {
    name: "list_runs",
    description:
      "Every run the control pane holds, newest first: id, workflow, state, when it started, duration, journalled cost, models, model and tool calls, denials; with the total on record and the runs counted by state and by workflow. Optionally only one state (done, failed, killed, suspended, running), one workflow id, or the last so many days.",
    inputSchema: {
      type: "object",
      properties: {
        state: { type: "string", description: "Only runs in this state, such as failed." },
        workflow: { type: "string", description: "Only runs of this workflow id, as listed by list_workflows." },
        days: { type: "number", description: "Only runs that started in the last so many days." },
      },
    },
    lists: [{ path: "runs", kind: "run", idField: "id", total: "total", most: 2000, keep: 20 }],
    page: () => "/runs",
  },
];

const BY_NAME = new Map(READS.map((r) => [r.name, r]));

/** The reads as tools in the chat-completions form. */
export const READ_TOOL_DEFS = READS.map((r) => ({ type: "function" as const, function: { name: r.name, description: r.description, parameters: r.inputSchema } }));

export function readDef(name: string): ReadDef | undefined {
  return BY_NAME.get(name);
}

/** Make one read against the console's own APIs. */
export async function makeRead(origin: string, name: string, args: Rec): Promise<ReadResult> {
  try {
    return { answer: await run(origin, name, args) };
  } catch (e) {
    return { error: e instanceof ReadFailed ? e.message : `the read failed: ${(e as Error).message}` };
  }
}

async function run(origin: string, name: string, args: Rec): Promise<unknown> {
  switch (name) {
    case "platform_status": {
      const d = await api(origin, "/api/control");
      return { totals: d.totals, live: d.live, days: d.days, latency: d.latency, peers: d.peers, spend: d.spend ?? d.finops, runsOnRecord: arr(d.runs).length, runs: arr(d.runs).map(runRow) };
    }
    case "control_firings": {
      const d = await api(origin, "/api/guardrails");
      return {
        runs: d.runs,
        counts: d.counts,
        byControl: byControl(d.counts),
        byAgent: d.byAgent,
        posture: d.posture,
        recent: arr(d.recent).map((r) => ({ ...r, ...controlOf(r.control) })),
      };
    }
    case "knowledge_status": {
      const d = await api(origin, "/api/knowledge");
      const sources = arr(d.sources).map((s) => ({ name: s.name, publisher: s.publisher, family: s.family, licence: s.licence, documents: s.documents ?? null, staged: s.staged ?? null, chunks: s.chunks ?? null, last_admitted: s.last_admitted ?? null }));
      const staged = arr(d.staged).map((s) => ({ id: s.id, source_id: s.source_id, title: s.title, url: s.url, bytes: s.bytes, chunks: s.chunks, fetched_at: s.fetched_at }));
      return { ready: d.ready, totals: d.totals, index: d.index, staged, admissions: arr(d.admissions), sources };
    }
    case "search_knowledge": {
      const d = await api(origin, "/api/knowledge/search", { method: "POST", body: JSON.stringify({ query: String(args.query ?? ""), limit: 4 }) });
      const hits = arr(d.hits).map((h) => ({ documentId: h.documentId ?? null, title: h.title ?? null, source: h.source, heading: h.heading, url: h.url, score: h.score, refs: (h.meta as { refs?: unknown } | undefined)?.refs ?? null, body: String(h.body ?? "").slice(0, 900) }));
      return { stages: d.stages, rerankModel: d.rerankModel, note: d.note ?? null, hits };
    }
    case "configuration": {
      const d = await api(origin, "/api/configuration");
      // The long lists last, so a cut of the model's copy falls inside them.
      return { deployment: d.deployment, models: d.models, defaultModel: d.defaultModel, classDefaults: d.classDefaults, gates: d.gates, vaultKeys: d.vaultKeys, apiKeys: d.apiKeys, queue: d.queue, sources: d.sources, tools: d.tools };
    }
    case "pending_gates": {
      const d = await api(origin, "/api/approvals");
      return { count: d.count, pending: d.pending };
    }
    case "run_record": {
      const id = String(args.id ?? "").trim();
      if (!/^[a-zA-Z0-9._-]+$/.test(id)) throw new ReadFailed("bad run id");
      const d = await api(origin, `/api/runs?id=${encodeURIComponent(id)}`);
      const r = (d.run ?? d) as Rec;
      const journal = (r.journal ?? {}) as { entries?: Rec[]; duration_ms?: number };
      const entries = (journal.entries ?? []).map((e, seq) => ({ seq: seq + 1, kind: e.kind ?? null, node: e.node || null, title: e.title || null, detail: e.detail || null, control: (e.data as { control?: string } | undefined)?.control ?? null, ms_from_start: e.t ?? null }));
      return {
        id: r.id ?? id,
        system: r.system ?? null,
        state: r.state ?? null,
        error: r.error ?? null,
        duration_ms: journal.duration_ms ?? null,
        suspension: r.suspension ?? null,
        journal: { entries: entries.length, last: entries.slice(-20) },
        result: r.result ?? null,
      };
    }
    case "list_workflows": {
      const d = await api(origin, "/api/agents");
      const list = (Array.isArray(d) ? d : arr((d as Rec).agents)) as Rec[];
      const workflows: unknown[] = [];
      for (const a of list.slice(0, 12)) {
        const id = String(a.id ?? "");
        let doc: Rec = {};
        try {
          doc = ((await api(origin, `/api/agents?id=${encodeURIComponent(id)}`)).spec as Rec | undefined) ?? {};
        } catch {
          /* the summary still lists it */
        }
        const meta = (doc.metadata as Rec | undefined) ?? {};
        const inner = (doc.spec as Rec | undefined) ?? {};
        const rawNodes = inner.nodes;
        const nodes = (Array.isArray(rawNodes) ? rawNodes : rawNodes && typeof rawNodes === "object" ? Object.values(rawNodes) : []) as Rec[];
        workflows.push({
          id,
          name: meta.name ?? a.name ?? null,
          description: meta.description ?? a.description ?? null,
          owner: meta.owner ?? null,
          entry: inner.entry ?? null,
          stepCount: nodes.length,
          steps: nodes.map((n) => ({ id: n.id, label: n.label, harness: n.harness, steps: Array.isArray(n.steps) ? n.steps.length : undefined })),
          tools: Array.isArray(inner.tools) ? inner.tools.map((t) => (typeof t === "string" ? t : (t as { name?: string; id?: string }).name ?? (t as { id?: string }).id)) : inner.tools && typeof inner.tools === "object" ? Object.keys(inner.tools) : null,
          trigger: inner.trigger ?? null,
        });
      }
      return { total: list.length, workflows };
    }
    case "list_runs": {
      // The control pane's list: every run file, newest first, up to 2000, with the ledger's count of all of them. Each run's link
      // (/runs?id=) opens it from the runs table or, failing that, from its file.
      const d = await api(origin, "/api/control");
      const held = arr(d.runs).slice().sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
      const ledger = (d.ledger ?? {}) as Rec;
      const onRecord = Number.isInteger(ledger.runs) ? (ledger.runs as number) : held.length;
      const partial = onRecord > held.length;
      const state = typeof args.state === "string" ? args.state.trim() : "";
      const workflow = typeof args.workflow === "string" ? args.workflow.trim() : "";
      const days = typeof args.days === "number" && args.days > 0 ? args.days : null;
      const since = days ? new Date(Date.now() - days * 86_400_000).toISOString() : "";
      const matching = held.filter((r) => (!state || r.state === state) && (!workflow || r.system === workflow) && (!since || String(r.at ?? "") >= since));
      const filtered = Boolean(state || workflow || days);
      const count = (key: string) => held.reduce<Record<string, number>>((acc, r) => {
        const k = String(r[key] ?? "unknown");
        acc[k] = (acc[k] ?? 0) + 1;
        return acc;
      }, {});
      return {
        runsOnRecord: onRecord,
        countsCover: partial ? `the newest ${held.length} of the ${onRecord} runs on record` : "every run on record",
        byState: count("state"),
        byWorkflow: count("system"),
        filter: { state: state || null, workflow: workflow || null, days },
        // How many runs the list stands for: every run on record unfiltered; the filtered count when every run is held; unknown otherwise.
        total: !filtered ? onRecord : partial ? null : matching.length,
        runs: matching.map((r) => ({
          id: r.id ?? null,
          workflow: r.system ?? null,
          state: r.state ?? null,
          at: r.at ?? null,
          duration_ms: typeof r.ms === "number" ? r.ms : null,
          cost: typeof r.cost === "number" ? r.cost : null,
          models: r.models ?? null,
          model_calls: r.modelCalls ?? null,
          tool_calls: r.toolCalls ?? null,
          denials: r.denials ?? null,
        })),
      };
    }
    default:
      throw new ReadFailed(`there is no read called '${name}'`);
  }
}

/* ═══════════════════ the overview, read r0 ═══════════════════ */

export const OVERVIEW_READ = "deployment_overview";
export const OVERVIEW_PAGE = "/control";
export const OVERVIEW_LISTS: RowList[] = [
  // A run's agent links its workflow only when that workflow is deployed here (a run of the knowledge answer loop names no workflow).
  { path: "controlPane.allTime.byAgent", kind: "workflow", idField: "workflowId" },
  { path: "controls.byControl", kind: "control", idField: "control_id" },
  { path: "controls.latestFirings", kind: "run", idField: "run", most: 40, keep: 5 },
];

/**
 * A compact reading of the deployment taken before every turn, so the
 * numbers in an answer are right even when the model decides not to call a
 * tool. Each read has its own short timeout; a slow one is simply absent.
 */
export async function overview(origin: string): Promise<Rec> {
  const read = async (path: string) => {
    try {
      return await api(origin, path, undefined, 6_000);
    } catch {
      return null;
    }
  };
  const [control, guard, knowledge, gates] = await Promise.all([read("/api/control"), read("/api/guardrails"), read("/api/knowledge"), read("/api/approvals")]);
  const runs = arr(control?.runs);
  const byState: Record<string, number> = {};
  const byAgent: Record<string, { runs: number; cost: number; tokensIn: number; tokensOut: number }> = {};
  const byDay: Record<string, { runs: number; cost: number }> = {};
  let allTimeCost = 0;
  let tokensIn = 0;
  let tokensOut = 0;
  for (const r of runs) {
    const st = String(r.state);
    byState[st] = (byState[st] ?? 0) + 1;
    const cost = Number(r.cost) || 0;
    const tk = (r.tokens as { in?: number; out?: number } | undefined) ?? {};
    allTimeCost += cost;
    tokensIn += Number(tk.in) || 0;
    tokensOut += Number(tk.out) || 0;
    const a = String(r.system ?? "");
    byAgent[a] = byAgent[a] ?? { runs: 0, cost: 0, tokensIn: 0, tokensOut: 0 };
    byAgent[a].runs += 1;
    byAgent[a].cost += cost;
    byAgent[a].tokensIn += Number(tk.in) || 0;
    byAgent[a].tokensOut += Number(tk.out) || 0;
    const day = String(r.at ?? "").slice(0, 10);
    if (day) {
      byDay[day] = byDay[day] ?? { runs: 0, cost: 0 };
      byDay[day].runs += 1;
      byDay[day].cost += cost;
    }
  }
  const round = (n: number) => Math.round(n * 10000) / 10000;
  const registered = new Set(arr(control?.agents).map((a) => String(a.id)));
  const agents = Object.entries(byAgent).map(([agent, v]) => ({ agent, workflowId: registered.has(agent) ? agent : null, runs: v.runs, cost: round(v.cost), tokensIn: v.tokensIn, tokensOut: v.tokensOut })).sort((a, b) => b.cost - a.cost);
  const spendByDay = Object.entries(byDay).sort(([a], [b]) => a.localeCompare(b)).slice(-14).map(([day, v]) => ({ day, runs: v.runs, cost: round(v.cost) }));
  const finops = control?.finops as Rec | undefined;
  const azure = finops?.azure as Rec | undefined;
  const days = arr(control?.days).slice(-7).map((d) => ({ day: d.day, runs: d.runs, cost: d.cost, denials: d.denials, kills: d.kills }));
  return {
    gatesAwaitingAPerson: gates ? gates.count : "unavailable",
    controlPane: control
      ? {
          last7Days: { totals: control.totals, byDay: days },
          runsInFlight: arr(control.live).length,
          allTime: {
            runsOnRecord: runs.length,
            runsByState: byState,
            journalledSpendUSD: round(allTimeCost),
            tokens: { in: tokensIn, out: tokensOut },
            byAgent: agents,
            spendByDay,
            costBasis: control.costBasis,
          },
          finops: finops
            ? { budgetUSD: finops.budget ?? null, spend7dUSD: finops.spend7d ?? null, azureBilling: azure?.configured ? { mtd: azure.mtd, last7d: azure.last7d, currency: azure.currency } : "not connected on this deployment; journalled spend is the figure to quote" }
            : undefined,
        }
      : "unavailable",
    controls: guard
      ? {
          runJournalsExamined: guard.runs,
          totalControlFirings: Object.values((guard.counts as Record<string, number> | undefined) ?? {}).reduce((a, b) => a + b, 0),
          byControl: byControl(guard.counts),
          posture: guard.posture,
          latestFirings: arr(guard.recent).map((r) => ({ ...controlOf(r.control), agent: r.agent, node: r.node, title: r.title, run: r.run, at: r.at })),
        }
      : "unavailable",
    knowledge: knowledge ? { totals: knowledge.totals, index: knowledge.index, staged: arr(knowledge.staged).length } : "unavailable",
  };
}
