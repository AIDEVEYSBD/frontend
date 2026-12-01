/**
 * What an in-chat card shows (components/assistant-cards.tsx): which record or
 * page an href in an answer names, and that record as the console's own API
 * routes answer it. Cards are read-only: they show a record and offer a way
 * to its page, and never change anything.
 *
 * The answers link only these forms:
 *   /runs?id=<runId>             a run                GET /api/runs?id=<runId> (its gate is the record's suspension)
 *   /runs?agent=<workflowId>     a workflow           GET /api/agents?id=<workflowId>, and GET /api/runs for its recent runs
 *   /guardrails#<controlId>      a control            the register (lib/guardrails.ts) and GET /api/guardrails for its firings
 *   /knowledge#doc=<docId>       a knowledge document GET /api/knowledge/document?id=<docId>
 *   /evals?set=<id>              an eval set          its page's card
 *   one of PAGES                 a console page       its name and what it shows (lib/assistant.ts)
 * Anything else is not a link the assistant makes, and the card says so.
 *
 * A failed read is kept as the route's own sentence with its status, never
 * turned into an empty card. A value the record does not hold is null, never
 * a zero.
 */

import { PAGES } from "./assistant";
import { CONTROLS, FAMILIES } from "./guardrails";

/* ═══════════════════ the href ═══════════════════ */

export type CardKind = "run" | "workflow" | "control" | "document" | "page" | "unknown";

export interface CardTarget {
  kind: CardKind;
  /** The record's id, decoded; "" for a page. */
  id: string;
  /** The href as it arrived: what "Go to page" opens. */
  href: string;
  /** The page's path. */
  path: string;
}

const CONTROL_ID = /^AF-[A-Z]{2}-\d{2}$/i;

function decoded(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Which record or page an href names. */
export function resolveHref(href: string): CardTarget {
  const unknown: CardTarget = { kind: "unknown", id: "", href, path: href };
  if (typeof href !== "string" || !href.startsWith("/") || href.startsWith("//")) return unknown;
  const hashAt = href.indexOf("#");
  const hash = hashAt >= 0 ? decoded(href.slice(hashAt + 1)) : "";
  const beforeHash = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const qAt = beforeHash.indexOf("?");
  const path = (qAt >= 0 ? beforeHash.slice(0, qAt) : beforeHash).replace(/\/+$/, "") || "/";
  const query = new URLSearchParams(qAt >= 0 ? beforeHash.slice(qAt + 1) : "");

  if (path === "/runs" && query.get("id")) return { kind: "run", id: query.get("id")!, href, path };
  if (path === "/runs" && query.get("agent")) return { kind: "workflow", id: query.get("agent")!, href, path };
  if (path === "/guardrails" && CONTROL_ID.test(hash)) return { kind: "control", id: hash.toUpperCase(), href, path };
  if (path === "/knowledge" && hash.startsWith("doc=") && hash.length > 4) return { kind: "document", id: hash.slice(4), href, path };
  if (path === "/evals" && query.get("set")) return { kind: "page", id: query.get("set")!, href, path };
  if (path in PAGES) return { kind: "page", id: "", href, path };
  return unknown;
}

/** A console page's name and what it shows. */
export function pageCard(path: string): { title: string; shows: string; suggested: string[] } | null {
  const info = PAGES[path];
  return info ? { title: info.title, shows: info.shows, suggested: info.suggested } : null;
}

/* ═══════════════════ the records ═══════════════════ */

export interface RunCard {
  /** The id the console lists the run under (the href's). */
  id: string;
  /** The runtime's own id inside the record, when it differs. */
  recordId: string;
  workflow: string;
  state: string;
  error: string;
  digest: string;
  durationMs: number | null;
  modelCalls: number;
  toolCalls: number;
  refusals: number;
  artifacts: number;
  /** The first refusal or contract breach the journal holds. */
  firstRefusal: { title: string; detail: string; node: string } | null;
  /** The gate the run is waiting at, when it is suspended. */
  gate: { node: string; kind: string; asks: string; approvers: string[]; timeoutS: number | null } | null;
  /** The result's plain fields, at most six. */
  result: [string, string][];
}

export interface WorkflowCard {
  id: string;
  name: string;
  description: string;
  owner: string;
  steps: { id: string; label: string; harness: string }[];
  tools: number | null;
  gates: number | null;
  trigger: string;
  /** Its runs on record, newest first, at most four; null when the run list could not be read. */
  runs: { id: string; state: string; at: string }[] | null;
  runsTotal: number | null;
}

export interface ControlCard {
  id: string;
  title: string;
  family: string;
  statement: string;
  implementation: string;
  evidence: string;
  journal: string;
  references: { std: string; ref: string; name: string }[];
  /** Firings counted from the run journals; null when the firings could not be read, or the control is not journalled. */
  firings: number | null;
  firingsUnread: string;
  byAgent: [string, number][];
  recent: { run: string; agent: string; title: string; at: string }[];
}

export interface DocumentCard {
  id: string;
  title: string;
  source: string;
  publisher: string;
  licence: string;
  status: string;
  chunks: number | null;
  sections: number;
  bytes: number | null;
  fetchedAt: string | null;
  decidedBy: string;
  /** The host the document was fetched from, shown as text. */
  host: string;
}

export type CardData =
  | { kind: "run"; run: RunCard }
  | { kind: "workflow"; workflow: WorkflowCard }
  | { kind: "control"; control: ControlCard }
  | { kind: "document"; document: DocumentCard }
  | { kind: "page"; page: { path: string; id: string; title: string; shows: string; suggested: string[] } };

/** What a card read answers: the record, or why there is none (`notFound` for a 404, `notAllowed` for a 401 or 403). */
export type CardLoad = { state: "ok"; data: CardData } | { state: "missing"; reason: string; notFound: boolean; notAllowed: boolean };

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : isObj(v) ? Object.values(v) : []);

function missing(reason: string, status?: number): CardLoad {
  return { state: "missing", reason, notFound: status === 404, notAllowed: status === 401 || status === 403 };
}

/** One read of a console route: its JSON, or the route's own sentence with the status. */
async function read(path: string): Promise<{ ok: true; data: Rec } | { ok: false; status: number; reason: string }> {
  const res = await fetch(path, { cache: "no-store" });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok || !isObj(body)) {
    const said = isObj(body) && typeof body.error === "string" ? body.error : "";
    return { ok: false, status: res.status, reason: `${said || "the route gave no reason"} (GET ${path.split("?")[0]}, ${res.status})` };
  }
  return { ok: true, data: body };
}

async function loadRun(id: string): Promise<CardLoad> {
  const r = await read(`/api/runs?id=${encodeURIComponent(id)}`);
  if (!r.ok) return missing(r.reason, r.status);
  const run = isObj(r.data.run) ? r.data.run : {};
  const journal = isObj(run.journal) ? run.journal : {};
  const entries = listOf(journal.entries).filter(isObj);
  const refusing = entries.filter((e) => e.kind === "denied" || e.kind === "contract.breach");
  const first = refusing[0];
  const s = isObj(run.suspension) ? run.suspension : null;
  const result = isObj(run.result)
    ? Object.entries(run.result)
        .filter(([, v]) => typeof v === "string" || typeof v === "number" || typeof v === "boolean")
        .slice(0, 6)
        .map(([k, v]) => [k.replace(/_/g, " "), String(v)] as [string, string])
    : [];
  return {
    state: "ok",
    data: {
      kind: "run",
      run: {
        id,
        recordId: str(run.id),
        workflow: str(run.system) || str(journal.system),
        state: str(run.state),
        error: str(run.error).trim(),
        digest: str(run.spec_digest) || str(journal.spec_digest),
        durationMs: num(journal.duration_ms),
        modelCalls: entries.filter((e) => e.kind === "model.call").length,
        toolCalls: entries.filter((e) => e.kind === "tool.call").length,
        refusals: refusing.length,
        artifacts: listOf(r.data.artifacts).length,
        firstRefusal: first ? { title: str(first.title), detail: str(first.detail), node: str(first.node) } : null,
        gate: s
          ? {
              node: str(s.node),
              kind: str(s.kind) || "approval",
              asks: str(s.prompt),
              approvers: listOf(s.approvers).filter((x): x is string => typeof x === "string"),
              timeoutS: num(s.timeout_s),
            }
          : null,
        result,
      },
    },
  };
}

async function loadWorkflow(id: string): Promise<CardLoad> {
  const [spec, runs] = await Promise.all([read(`/api/agents?id=${encodeURIComponent(id)}`), read("/api/runs").catch(() => null)]);
  if (!spec.ok) return missing(spec.reason, spec.status);
  const doc = isObj(spec.data.spec) ? spec.data.spec : {};
  const meta = isObj(doc.metadata) ? doc.metadata : {};
  const inner = isObj(doc.spec) ? doc.spec : {};
  const policy = isObj(inner.policy) ? inner.policy : {};
  const trigger = inner.trigger;
  const mine = runs && runs.ok ? listOf(runs.data.runs).filter(isObj).filter((x) => x.system === id) : null;
  return {
    state: "ok",
    data: {
      kind: "workflow",
      workflow: {
        id,
        name: str(meta.name) || id,
        description: str(meta.description),
        owner: str(meta.owner),
        steps: listOf(inner.nodes)
          .filter(isObj)
          .map((n) => ({ id: str(n.id), label: str(n.label) || str(n.id), harness: str(n.harness) })),
        tools: Array.isArray(inner.tools) || isObj(inner.tools) ? listOf(inner.tools).length : null,
        gates: Array.isArray(policy.gates) ? policy.gates.length : null,
        trigger: typeof trigger === "string" ? trigger : isObj(trigger) ? str(trigger.kind) || str(trigger.type) : "",
        runs: mine ? mine.slice(0, 4).map((x) => ({ id: str(x.id), state: str(x.state), at: str(x.at) })) : null,
        runsTotal: mine ? mine.length : null,
      },
    },
  };
}

async function loadControl(id: string): Promise<CardLoad> {
  const c = CONTROLS.find((x) => x.id.toUpperCase() === id.toUpperCase());
  if (!c) return missing(`${id} is not in the control register`, 404);
  // The journal writes the engine's control string; a contract breach is counted under Typed interface enforcement.
  const keys = [...new Set([c.journal, ...(c.id === "AF-IN-01" ? ["contract.breach"] : [])])].filter((k) => k && k !== "—");
  let firings: number | null = null;
  let firingsUnread = "";
  let byAgent: [string, number][] = [];
  let recent: ControlCard["recent"] = [];
  if (!keys.length) {
    firingsUnread = "This control acts outside a run, so the journals do not count it.";
  } else {
    try {
      const g = await read("/api/guardrails");
      if (!g.ok) firingsUnread = g.reason;
      else {
        const counts = isObj(g.data.counts) ? g.data.counts : {};
        firings = keys.reduce((n, k) => n + (num(counts[k]) ?? 0), 0);
        const agents = isObj(g.data.byAgent) ? g.data.byAgent : {};
        byAgent = Object.entries(agents)
          .map(([a, m]) => [a, keys.reduce((n, k) => n + (isObj(m) ? (num(m[k]) ?? 0) : 0), 0)] as [string, number])
          .filter(([, n]) => n > 0)
          .sort((a, b) => b[1] - a[1]);
        // One line per run and reason: a run that breached five fields at one step is one firing to read, not five.
        const seen = new Set<string>();
        recent = listOf(g.data.recent)
          .filter(isObj)
          .filter((e) => keys.includes(str(e.control)))
          .filter((e) => {
            const k = `${str(e.run)}|${str(e.title)}`;
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          })
          .slice(0, 3)
          .map((e) => ({ run: str(e.run), agent: str(e.agent), title: str(e.title), at: str(e.at) }));
      }
    } catch (e) {
      firingsUnread = (e as Error).message || "GET /api/guardrails did not answer";
    }
  }
  return {
    state: "ok",
    data: {
      kind: "control",
      control: {
        id: c.id,
        title: c.title,
        family: FAMILIES.find((f) => f.id === c.family)?.name ?? c.family,
        statement: c.statement,
        implementation: c.implementation,
        evidence: c.evidence,
        journal: c.journal,
        references: c.references,
        firings,
        firingsUnread,
        byAgent,
        recent,
      },
    },
  };
}

async function loadDocument(id: string): Promise<CardLoad> {
  const r = await read(`/api/knowledge/document?id=${encodeURIComponent(id)}`);
  if (!r.ok) return missing(r.reason, r.status);
  const d = r.data;
  let host = "";
  try {
    host = d.url ? new URL(String(d.url)).host : "";
  } catch {
    /* no host */
  }
  return {
    state: "ok",
    data: {
      kind: "document",
      document: {
        id,
        title: str(d.title) || id,
        source: str(d.source_name) || str(d.source_id),
        publisher: str(d.publisher),
        licence: str(d.licence),
        status: str(d.status),
        chunks: num(d.chunks) ?? (typeof d.chunks === "string" && /^\d+$/.test(d.chunks) ? Number(d.chunks) : null),
        sections: listOf(d.sections).length,
        bytes: num(d.bytes) ?? (typeof d.bytes === "string" && /^\d+$/.test(d.bytes) ? Number(d.bytes) : null),
        fetchedAt: strOrNull(d.fetched_at),
        decidedBy: str(d.decided_by),
        host,
      },
    },
  };
}

/** Read the record or page a target names. Never throws: a failed read is a `missing` with the route's sentence. */
export async function loadCard(target: CardTarget): Promise<CardLoad> {
  try {
    switch (target.kind) {
      case "run":
        return await loadRun(target.id);
      case "workflow":
        return await loadWorkflow(target.id);
      case "control":
        return await loadControl(target.id);
      case "document":
        return await loadDocument(target.id);
      case "page": {
        const p = pageCard(target.path);
        if (!p) return missing(`${target.path} is not a page of the console`);
        return { state: "ok", data: { kind: "page", page: { path: target.path, id: target.id, ...p } } };
      }
      default:
        return missing(`"${target.href}" is not a link to a record or a page of the console`);
    }
  } catch (e) {
    if (e instanceof TypeError) return missing(`the read did not reach the console (${e.message.replace(/\.$/, "")})`);
    return missing((e as Error).message || "the read did not answer");
  }
}

/* ═══════════════════ the question ═══════════════════ */

/** The question "Ask about this" sends for a record. */
export function askAbout(data: CardData): string {
  switch (data.kind) {
    case "run": {
      const r = data.run;
      if (r.state === "suspended") return `Run ${r.id} of ${r.workflow} is waiting at a gate: what does the gate ask, and who can answer it?`;
      return r.state === "failed" || r.state === "killed"
        ? `Why did run ${r.id} of ${r.workflow} end ${r.state}, and what should change before it runs again?`
        : `Summarise run ${r.id} of ${r.workflow}: what it did, which controls fired and what it produced.`;
    }
    case "workflow":
      return `Tell me about the workflow ${data.workflow.id}: its steps, the tools each may call, its gates and how its recent runs went.`;
    case "control":
      return `How does ${data.control.id} ${data.control.title} work, and where has it fired?`;
    case "document":
      return `What does the knowledge document "${data.document.title}" cover, and which questions does it answer?`;
    case "page":
      return data.page.suggested[0] ?? `What does the ${data.page.title} page show?`;
  }
}
