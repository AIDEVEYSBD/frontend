/**
 * The approval inbox's one data-access module. Every read and every answer the inbox page makes goes through here,
 * over the shell's `getJson` / `sendJson` (lib/api/http.ts). A single run gate opened from the inbox is answered by
 * the gate dialog every page shares (components/approve.tsx, through lib/api/l5.ts `answerGate`), which takes the
 * service's reading of who may answer from `readGateReadings` below.
 *
 *   GET  /api/inbox                          the waiting items, with the service's reading of who may answer (required)
 *   GET  /api/inbox?kind=run_gate            the same reading for the gate dialog on other pages (`readGateReadings`)
 *   POST {item.answer_path}                  one answer (`POST /api/inbox/{kind}/{id}/answer`)
 *   POST /api/inbox/answer-many              several items of one kind, 1-50 ids per call (contracts/16 section 7.6)
 *   POST /api/inbox/{kind}/{id}/request-changes   a change request
 *   POST /api/inbox/{kind}/{id}/forward      a gate forwarded to another eligible holder
 *
 * The lists below are read for facts the inbox item does not carry yet, and for the Answered view, which the inbox
 * does not serve; each goes when its patch request to approvals lands (reports/w2-approvals-ui.md):
 *
 *   GET  /api/approvals                      the full gate record the gate dialog answers, and the last 100 answered  (detail facts; answered listing)
 *   GET  /api/budget/holds                   the hold record its decide dialog shows                                  (detail facts; answered listing)
 *   GET  /api/attached                       an agent's mode, granted tools and gate rules                            (detail facts; answered listing)
 *   GET  /api/policy/changes                 what a policy change changes and what it targets                         (detail facts; answered listing)
 *   GET  /api/use-cases                      data classes, gates and owner of a use case                              (detail facts; answered listing)
 *   GET  /api/mcp                            pinned tools with risk, outbound and hints; data class; the registration (detail facts; answered listing)
 *                                            and pin digests an approval binds to
 *   GET  /api/peers                          a peer's address and card digest                                         (detail facts; answered listing)
 *   GET  /api/models/connections             a connection's address and models                                        (detail facts; answered listing)
 *   GET  /api/approvals/requests             an application gate's fields, items, verdicts and evidence               (detail facts; asked_by; answered listing)
 *   GET  /api/workloads/register?kind=application&state=proposed   an application's owner, team and proposers     (detail facts)
 *
 * If `GET /api/inbox` fails, the page shows that one failure and no waiting items: the console never assembles an
 * inbox or a reading of who may answer from the lists.
 */
import { gateOf, type Gate } from "@/lib/api/l5";
import { getJson, isAbort, sendJson, type ApiError } from "@/lib/api/http";
import type { BudgetHold } from "@/lib/api/pending";
import {
  answeredItems,
  attachmentFacts,
  batchCalls,
  carries,
  connectionFacts,
  digestOf,
  gateFacts,
  holdFacts,
  peerFacts,
  policyChangeFacts,
  requestFacts,
  serviceItems,
  toolBindingOf,
  toolServerFacts,
  useCaseFacts,
  withFacts,
  workloadFacts,
  type AnsweredItem,
  type InboxItem,
  type Kind,
} from "@/components/inbox/model";

/* ═══════════════════ reading ═══════════════════ */

type Got = { state: "ok"; body: Record<string, unknown> } | { state: "not_served"; message: string } | { state: "failed"; message: string; retryAfterS?: number };

/** One GET through the shell. "Not served" is the shell's rule: 501, or 404 with the service's "no address" sentence. An abort is passed on. */
async function get(path: string): Promise<Got> {
  try {
    const body = await getJson<unknown>(path);
    if (!body || typeof body !== "object" || Array.isArray(body)) return { state: "failed", message: `GET ${path.split("?")[0]} answered with a body that is not a JSON object` };
    return { state: "ok", body: body as Record<string, unknown> };
  } catch (e) {
    if (isAbort(e)) throw e;
    const err = e as ApiError;
    if (err.unavailable) return { state: "not_served", message: err.text };
    return { state: "failed", message: err.text || (e as Error).message, retryAfterS: err.retryAfterS };
  }
}

/** Whether a facts list could be read, and if not, why. */
export interface SourceState {
  kinds: Kind[];
  label: string;
  path: string;
  state: "ok" | "not_served" | "failed";
  message: string;
}

export interface InboxRead {
  /** Why `GET /api/inbox` could not be read; empty when it was. When set, there are no waiting items to show. */
  failure: string;
  /** The kinds the filter offers: the service's own list. */
  kinds: Kind[];
  items: InboxItem[];
  /** The service filtered the inbox to what this person may see (contracts/16 section 6); null when it did not say. */
  scoped: boolean | null;
  answered: AnsweredItem[];
  /** True when the gates' answered list is the service's last 100, so older answers are not shown. */
  answeredCut: boolean;
  /** The facts lists and whether each could be read. */
  sources: SourceState[];
  /** The full gate for each waiting run, for the gate dialog (components/approve.tsx). */
  gates: Record<string, Gate>;
  /** The full hold for each waiting budget hold, for its decide dialog. */
  holds: Record<string, BudgetHold>;
  /** The longest `Retry-After` any read was given (seconds), so the next read waits at least that long; 0 when none. */
  retryAfterS: number;
  /** What the next read on this page starts from (pass this read back as `prior`). */
  memory: ReadMemory;
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const SOURCES: { key: string; kinds: Kind[]; label: string; path: string }[] = [
  { key: "gates", kinds: ["run_gate"], label: "Run gates", path: "/api/approvals" },
  { key: "holds", kinds: ["budget_hold"], label: "Budget holds", path: "/api/budget/holds" },
  { key: "attached", kinds: ["attachment"], label: "Agent attachments", path: "/api/attached" },
  { key: "changes", kinds: ["policy_change"], label: "Policy changes", path: "/api/policy/changes" },
  { key: "cases", kinds: ["use_case"], label: "Use cases", path: "/api/use-cases" },
  { key: "servers", kinds: ["tool_server"], label: "Tool servers", path: "/api/mcp" },
  { key: "peers", kinds: ["peer"], label: "Peers", path: "/api/peers" },
  { key: "connections", kinds: ["model_connection"], label: "Model connections", path: "/api/models/connections" },
  { key: "requests", kinds: ["approval_request", "workload_budget_hold"], label: "Application gates and workload budget holds", path: "/api/approvals/requests" },
  { key: "workloads", kinds: ["workload"], label: "Applications awaiting approval", path: "/api/workloads/register?kind=application&state=proposed" },
];

/** How often the facts lists are read: 30 s (CONTRACTS section 8: 10 s inbox, 30 s lists). */
export const LIST_EVERY_MS = 30_000;

/** What one read keeps for the next: each address's last answer (an address that answered "not served" is not asked again), and when the lists were read. */
export interface ReadMemory {
  got: Record<string, Got>;
  listsAt: number;
}

export interface ReadOptions {
  /** Read every list now, whatever the interval says (after an answer). */
  force?: boolean;
  /** The clock, in ms (tests). */
  now?: number;
}

/** An item as it stands: a change of state or title under the same id (a tool server whose credentials were cleared) counts as new, so its list is read again. */
const standing = (i: { kind: string; id: string; state: string; title: string }): string => `${i.kind}:${i.id}:${i.state}:${i.title}`;

/**
 * Read the inbox, and the facts lists when they are due: every `LIST_EVERY_MS`, at once when the inbox holds an item
 * the last read did not (or one whose state or title changed: its dialog needs the list's record), and on `force`
 * (after an answer). `prior` is the last read on this page; an address that answered "not served" then is not asked again.
 */
export async function readInbox(prior: InboxRead | null = null, opts: ReadOptions = {}): Promise<InboxRead> {
  const now = opts.now ?? Date.now();
  const was = prior?.memory.got ?? {};
  const fresh = new Set<string>();
  const ask = (k: string, path: string): Promise<Got> => {
    const before = was[k];
    if (before?.state === "not_served") return Promise.resolve(before);
    fresh.add(k);
    return get(path);
  };
  const readLists = async (): Promise<Record<string, Got>> => {
    const got = await Promise.all(SOURCES.map((s) => ask(s.key, s.path)));
    return Object.fromEntries(SOURCES.map((s, n) => [s.key, got[n]]));
  };
  const servesItems = (g: Got): g is { state: "ok"; body: Record<string, unknown> } => g.state === "ok" && Array.isArray(g.body.items);

  const due = Boolean(opts.force) || !prior || now - prior.memory.listsAt >= LIST_EVERY_MS;
  let inbox: Got;
  let lists: Record<string, Got> | null;
  if (due) {
    [inbox, lists] = await Promise.all([get("/api/inbox"), readLists()]);
  } else {
    inbox = await get("/api/inbox");
    const seen = new Set((prior?.items ?? []).map(standing));
    const arrived = servesItems(inbox) && serviceItems(arr(inbox.body.items)).some((i) => !seen.has(standing(i)));
    lists = arrived ? await readLists() : null;
  }
  fresh.add("inbox");
  const by: Record<string, Got> = lists ?? Object.fromEntries(SOURCES.map((s) => [s.key, was[s.key]]));
  const body = (k: string): Record<string, unknown> | null => (by[k]?.state === "ok" ? (by[k] as { body: Record<string, unknown> }).body : null);

  const served = servesItems(inbox);
  const failure = served ? "" : inbox.state === "ok" ? "GET /api/inbox answered without an items list." : inbox.message;
  const requests = arr(body("requests")?.requests);
  const facts = [
    ...gateFacts(arr(body("gates")?.pending)),
    ...holdFacts(arr(body("holds")?.holds)),
    ...attachmentFacts(arr(body("attached")?.agents)),
    ...policyChangeFacts(arr(body("changes")?.changes)),
    ...useCaseFacts(arr(body("cases")?.use_cases)),
    ...toolServerFacts(arr(body("servers")?.servers)),
    ...peerFacts(arr(body("peers")?.peers)),
    ...connectionFacts(arr(body("connections")?.connections)),
    ...requestFacts(requests),
    ...workloadFacts(arr(body("workloads")?.workloads)),
  ];
  const inboxBody = servesItems(inbox) ? inbox.body : null;

  const closed = arr(body("gates")?.closed);
  const gates: Record<string, Gate> = {};
  for (const g of arr(body("gates")?.pending)) {
    const parsed = gateOf(g);
    gates[parsed.run] = parsed;
  }
  const holds: Record<string, BudgetHold> = {};
  for (const h of arr(body("holds")?.holds)) holds[String((h as { id?: unknown }).id ?? "")] = h as BudgetHold;

  return {
    failure,
    kinds: inboxBody ? (arr(inboxBody.kinds).filter((k): k is Kind => typeof k === "string") as Kind[]) : [],
    items: inboxBody ? withFacts(serviceItems(arr(inboxBody.items)), facts) : [],
    scoped: inboxBody && typeof inboxBody.scoped === "boolean" ? inboxBody.scoped : null,
    answered: answeredItems({
      closed,
      holds: arr(body("holds")?.holds),
      agents: arr(body("attached")?.agents),
      changes: arr(body("changes")?.changes),
      cases: arr(body("cases")?.use_cases),
      servers: arr(body("servers")?.servers),
      peers: arr(body("peers")?.peers),
      connections: arr(body("connections")?.connections),
      requests,
    }),
    answeredCut: closed.length >= 100,
    sources: SOURCES.map((s) => {
      const g = by[s.key];
      return { kinds: s.kinds, label: s.label, path: s.path, state: g?.state ?? "failed", message: !g ? "not read yet" : g.state === "ok" ? "" : g.message };
    }),
    gates,
    holds,
    retryAfterS: Math.max(0, ...[...fresh].map((k) => (k === "inbox" ? inbox : by[k])).map((g) => (g?.state === "failed" ? (g.retryAfterS ?? 0) : 0))),
    memory: { got: { ...by }, listsAt: lists ? now : (prior?.memory.listsAt ?? now) },
  };
}

/** The service's reading of who may answer one run gate, for the gate dialog. */
export interface GateReading {
  can_answer: boolean | null;
  why_not: string | null;
  nobody_can_answer: boolean | null;
  nobody_why: string | null;
}

/**
 * The service's reading of who may answer each waiting run gate (`GET /api/inbox?kind=run_gate`), for the gate dialog
 * opened from a page that has no inbox item (runs, control). Throws the service's sentence when it cannot be read.
 */
export async function readGateReadings(): Promise<Record<string, GateReading>> {
  const got = await get("/api/inbox?kind=run_gate");
  if (got.state !== "ok") throw new Error(got.message);
  return Object.fromEntries(
    serviceItems(arr(got.body.items))
      .filter((i) => i.kind === "run_gate")
      .map((i) => [i.id, { can_answer: i.can_answer, why_not: i.why_not, nobody_can_answer: i.nobody_can_answer, nobody_why: i.nobody_why }]),
  );
}

/* ═══════════════════ answering ═══════════════════ */

/**
 * What an answer came back with: done, or refused with the service's own sentence and status. `conflict` is a 409:
 * the item moved on (answered, withdrawn, changed) since it was read, so the dialog offers Reload instead of the answer.
 */
export type Outcome = { ok: true; body: unknown } | { ok: false; status: number; message: string; notServed: boolean; conflict: boolean };

/** One write through the shell, with the refusal handed back as an outcome rather than thrown. */
async function send(path: string, payload?: unknown): Promise<Outcome> {
  try {
    return { ok: true, body: await sendJson<unknown>("POST", path, payload) };
  } catch (e) {
    const err = e as ApiError;
    return { ok: false, status: err.status ?? 0, message: err.text || (e as Error).message, notServed: Boolean(err.unavailable), conflict: err.status === 409 };
  }
}

/** The extras an answer may carry, by kind: a note, a refusal's reason, a hold's new limit. */
export interface Extras {
  note?: string;
  reason?: string;
  raise_to?: number;
  /** A workload budget hold's raise lasts this many hours (1-720; the service's default is 24). */
  for_hours?: number;
  /** A gate's answer in its own shape (form fields, or `{verdicts}`, or `{aborted, reason}`), instead of a yes or no. */
  answer?: Record<string, unknown>;
  /** A pinned tool list's approval: each tool's risk, the data class, the read tools that send data outside. */
  tool?: { risks: Record<string, string>; max_data_class: string; outbound?: string[] };
}

/**
 * Refusing an application gate of a form or verdicts shape: the answer aborts it, with the person's reason, which the
 * workload hears as `aborted` (as from the deadline) and the record keeps as the note.
 */
export function refusalExtras(reason: string): Extras {
  const said = reason.trim();
  return { answer: { aborted: true, reason: said }, note: said };
}

/** A refusal decided here, before anything is sent: the answer would not carry what its address binds to. */
const unsent = (message: string): Outcome => ({ ok: false, status: 0, message, notServed: false, conflict: false });

/** Why an approval cannot be sent as it stands, or "" when it can. */
function missing(i: InboxItem, decision: string, x: Extras): string {
  if (decision !== "approve") return "";
  if ((i.kind === "attachment" || i.kind === "workload") && !digestOf(i)) return "The policy digest to approve was not read, so nothing was sent. Read the inbox again.";
  if (i.kind === "tool_server" && !toolBindingOf(i)) return "The tool server's registration as shown was not read, so nothing was sent. Read the inbox again.";
  if (i.kind === "tool_server" && i.detail.credentials_waiting !== true && !x.tool) return "A tool list is approved with each tool's risk and data class set, so nothing was sent.";
  return "";
}

/** What the service's inbox needs beside the decision, per kind: a digest, a refusal's reason, a hold's new limit, a tool list's risks. */
export function serviceBody(i: InboxItem, decision: string, x: Extras): Record<string, unknown> {
  const { answer, tool, note, ...rest } = x;
  if (answer) return { decision: "answer", answer, note: note ?? "" };
  const digest = digestOf(i);
  // A note goes only where the dispatched path records it; a refusal's words travel as `reason` where that path takes one.
  const kept = carries(i.kind).note && note !== undefined ? { note } : {};
  const bound = decision === "approve" ? toolBindingOf(i) : null;
  return { decision, ...rest, ...kept, ...(digest ? { digest } : {}), ...(i.kind === "tool_server" && tool ? tool : {}), ...(bound ?? {}) };
}

/** Answer one item through the service's inbox (`POST {answer_path}`). `decision` is one of the item's `decisions`. */
export async function answerItem(i: InboxItem, decision: string, x: Extras): Promise<Outcome> {
  const why = missing(i, decision, x);
  if (why) return unsent(why);
  return send(i.answer_path, serviceBody(i, decision, x));
}

/** One row of a batch: the item, and what its answer came back with. */
export interface BatchRow {
  item: InboxItem;
  outcome: Outcome;
}

/** One item's result inside an `answer-many` answer, read defensively: `{id, ok}` or `{id, status}`, with the refusal's sentence. */
function rowOutcome(results: unknown[], id: string): Outcome {
  const r = results.find((v) => (v as { id?: unknown }).id === id) as { ok?: unknown; status?: unknown; error?: unknown } | undefined;
  if (!r) return unsent("The service did not list this item in its answer.");
  const status = typeof r.status === "number" ? r.status : 0;
  const ok = r.ok === true || (r.ok === undefined && status >= 200 && status < 300);
  if (ok) return { ok: true, body: r };
  const said = typeof r.error === "string" ? r.error : r.error && typeof r.error === "object" && typeof (r.error as { message?: unknown }).message === "string" ? (r.error as { message: string }).message : "";
  return { ok: false, status, message: said || `Refused${status ? ` (${status})` : ""}.`, notServed: status === 501, conflict: status === 409 };
}

/**
 * Answer several items with one yes or no: one `POST /api/inbox/answer-many` per kind, at most 50 ids each. The service
 * checks and audits each item alone, so one refusal does not stop the others; every item gets its own outcome.
 */
export async function answerBatch(items: readonly InboxItem[], decision: "approve" | "reject", note: string): Promise<BatchRow[]> {
  const rows: BatchRow[] = [];
  for (const call of batchCalls(items, decision, note)) {
    const sent = await send("/api/inbox/answer-many", call);
    const results = sent.ok ? arr((sent.body as { results?: unknown } | null)?.results) : [];
    for (const id of call.ids) {
      const item = items.find((i) => i.kind === call.kind && i.id === id)!;
      rows.push({ item, outcome: sent.ok ? rowOutcome(results, id) : sent });
    }
  }
  return rows;
}

/** Ask for changes to an item without editing it (`POST /api/inbox/{kind}/{id}/request-changes`). */
export function requestChanges(i: InboxItem, note: string): Promise<Outcome> {
  return send(`/api/inbox/${encodeURIComponent(i.kind)}/${encodeURIComponent(i.id)}/request-changes`, { note });
}

/** Forward an item to another eligible holder, a person's email or a role (`POST /api/inbox/{kind}/{id}/forward`); an ineligible target is refused 403. */
export function forwardItem(i: InboxItem, to: string, note: string): Promise<Outcome> {
  return send(`/api/inbox/${encodeURIComponent(i.kind)}/${encodeURIComponent(i.id)}/forward`, { to, ...(note ? { note } : {}) });
}

/* ═══════════════════ deliverables: share (approvals G-approvals-25) ═══════════════════ */

/** Who a deliverable is shared with: a platform user or a group, by id. View is the only permission a share grants. */
export interface ShareTarget {
  type: "user" | "group";
  id: string;
}

/** The body `POST /api/deliverables/{id}/share` takes (patch request to approvals: the shape this console sends). */
export const shareBody = (to: ShareTarget) => ({ to: { type: to.type, id: to.id.trim() }, permission: "view" as const });

/** Share a deliverable for viewing. A refusal (403 for a person who may not share it) comes back as the service said it. */
export function shareDeliverable(id: string, to: ShareTarget): Promise<Outcome> {
  return send(`/api/deliverables/${encodeURIComponent(id)}/share`, shareBody(to));
}
