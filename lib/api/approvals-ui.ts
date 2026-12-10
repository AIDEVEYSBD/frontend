/**
 * The approval inbox's one data-access module: every read and every answer the inbox page makes goes through here.
 *
 *   GET  /api/inbox                         the service's inbox, when served
 *   GET  /api/approvals                     run gates waiting, and the last 100 answered          (until then, and always for answered)
 *   GET  /api/budget/holds                  runs paused at a budget
 *   GET  /api/attached                      attached agents (awaiting approval; who attached each)
 *   GET  /api/policy/changes                policy changes (pending; answered)
 *   GET  /api/use-cases                     use cases (awaiting approval; approved)
 *   GET  /api/mcp                           tool servers (pending, changed, credentials waiting)
 *   GET  /api/peers                         peers (pending, changed)
 *   GET  /api/models/connections            model connections (proposed, removal proposed)
 *   GET  /api/approvals/requests            run-less approval requests (application gates, workload budget holds)
 *   GET  /api/approvals/requests/{id}       the service's reading of who may answer one waiting request
 *   GET  /api/workloads/register?kind=application&state=proposed    applications waiting for approval of their digest
 *   GET  /api/controls/settings             the `second_person` switch the rules read
 *
 * While `GET /api/inbox` answers 404, 405 or 501, the waiting items are assembled here from the lists above, each read on
 * its own: a list that fails shows its kind as failed, never as empty, and a list the service does not serve shows
 * its kind as not available. When the inbox is served, its items (and its `can_answer` / `why_not`, which are the
 * service's own reading) are used instead, and answers go to its `answer_path`; the lists are still read for the
 * answered view and for the facts each dialog shows. That switch lives in this file only.
 *
 * Answers are dispatched to each surface's own address until the inbox is served; the refusal a surface sends
 * (status and sentence) is handed back unchanged for the dialog to show.
 */
import { gateOf, type Gate } from "@/lib/api/l5";
import type { BudgetHold } from "@/lib/api/pending";
import {
  answeredItems,
  attachmentItems,
  carries,
  connectionItems,
  gateItems,
  holdItems,
  peerItems,
  personOf,
  policyChangeItems,
  requestItems,
  serviceItems,
  toolServerItems,
  useCaseItems,
  withFacts,
  workloadItems,
  digestOf,
  type AnsweredItem,
  type InboxItem,
  type Kind,
  type Me,
  type PersonRef,
  type RequestReading,
  type Switches,
} from "@/components/inbox/model";

/* ═══════════════════ reading ═══════════════════ */

type Got = { state: "ok"; body: Record<string, unknown> } | { state: "not_served"; status: number } | { state: "failed"; message: string; retryAfterS?: number };

/** The seconds a 429 or 503 asks the caller to wait (`Retry-After` as seconds or as a date); undefined when it does not say. */
function retryAfterOf(res: Response): number | undefined {
  if (res.status !== 429 && res.status !== 503) return undefined;
  const h = res.headers.get("retry-after");
  if (!h) return undefined;
  const n = Number(h);
  if (Number.isFinite(n) && n >= 0) return n;
  const at = Date.parse(h);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

/** The plain sentence of a refusal, or a description of the status. */
function sentence(body: unknown, status: number, method: string, path: string): string {
  const said = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  if (typeof said === "string" && said) return said;
  if (said && typeof said === "object" && typeof (said as { message?: unknown }).message === "string") return (said as { message: string }).message;
  return `${method} ${path} answered ${status}`;
}

/**
 * One GET. 404, 405 and 501 read as "not served": an address this service does not have, a path it serves for another
 * method only (`GET /api/approvals/requests` answers 405 today because `POST /api/approvals/{run}` matches it), or a
 * part not built.
 */
async function get(path: string): Promise<Got> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: "include", cache: "no-store" });
  } catch (e) {
    return { state: "failed", message: (e as Error).message || `GET ${path} did not reach the service` };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (res.status === 404 || res.status === 405 || res.status === 501) return { state: "not_served", status: res.status };
  if (!res.ok) return { state: "failed", message: sentence(body, res.status, "GET", path), retryAfterS: retryAfterOf(res) };
  if (!body || typeof body !== "object") return { state: "failed", message: `GET ${path} answered ${res.status} with a body that is not JSON` };
  return { state: "ok", body: body as Record<string, unknown> };
}

/** Whether a source of items could be read, and if not, why. */
export interface SourceState {
  kinds: Kind[];
  label: string;
  path: string;
  state: "ok" | "not_served" | "failed";
  message: string;
}

export interface InboxRead {
  /** Who assembled the waiting items: the service's `GET /api/inbox`, or this console from the lists. */
  servedBy: "service" | "console";
  /** Why the service's inbox could not be read when it exists but failed (the lists were used instead); empty otherwise. */
  inboxProblem: string;
  /** The service says its deadline checks are not running (no fresh worker), so deadlines are not acted on. */
  deadlinesPaused: boolean;
  /** The kinds the filter offers: the service's list when it serves the inbox, else the kinds whose list this service serves. */
  kinds: Kind[];
  items: InboxItem[];
  answered: AnsweredItem[];
  /** True when the gates' answered list is the service's last 100, so older answers are not shown. */
  answeredCut: boolean;
  sources: SourceState[];
  /** The full gate for each waiting run, for the gate dialog (components/approve.tsx). */
  gates: Record<string, Gate>;
  /** The full hold for each waiting budget hold, for its decide dialog. */
  holds: Record<string, BudgetHold>;
  switches: Switches;
  /** Whether the service answers change requests (`POST /api/inbox/{kind}/{id}/request-changes`): it does when it serves the inbox. */
  changeRequests: boolean;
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

/** The `second_person` control's value: true unless set to "off"; null when the settings could not be read. */
function secondPersonOf(got: Got): boolean | null {
  if (got.state !== "ok") return null;
  const c = arr(got.body.controls).find((x) => (x as { key?: unknown }).key === "second_person") as { value?: unknown } | undefined;
  return c ? c.value !== "off" : null;
}

/** The service's reading of who may answer each waiting request, read one by one (the list does not carry it). */
async function requestReadings(requests: unknown[]): Promise<Record<string, RequestReading>> {
  const ids = requests.filter((r) => (r as { state?: unknown }).state === "waiting").map((r) => String((r as { id?: unknown }).id ?? ""));
  const got = await Promise.all(ids.map((id) => get(`/api/approvals/requests/${encodeURIComponent(id)}`)));
  return Object.fromEntries(
    ids.map((id, n): [string, RequestReading] => {
      const g = got[n];
      if (g.state !== "ok") return [id, { failed: g.state === "failed" ? g.message : `GET /api/approvals/requests/${id} answered ${g.status}` }];
      const r = (g.body.request ?? {}) as { can_answer?: unknown; why_not?: unknown };
      if (typeof r.can_answer !== "boolean") return [id, { failed: "the service did not say" }];
      return [id, { can_answer: r.can_answer, why_not: typeof r.why_not === "string" && r.why_not ? r.why_not : null }];
    }),
  );
}

/** How often the lists (and the controls settings) are read while the service serves the inbox: 30 s (CONTRACTS row 12). */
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
const itemKey = (i: { kind: string; id: string; state: string; title: string }): string => `${i.kind}:${i.id}:${i.state}:${i.title}`;

/**
 * Read the sources and assemble the inbox for this person (null while the session is not known: every reading is then
 * "not known"). `prior` is the last read on this page: an address that answered 404, 405 or 501 then is not asked
 * again, and while the service serves the inbox the lists are read every `LIST_EVERY_MS` only, or at once when the
 * inbox holds an item the last read did not, or one whose state or title changed (its dialog needs the list's record). Without the service's inbox the
 * lists are the inbox and are read every time.
 */
export async function readInbox(me: Me | null, prior: InboxRead | null = null, opts: ReadOptions = {}): Promise<InboxRead> {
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
    const got = await Promise.all([ask("controls", "/api/controls/settings"), ...SOURCES.map((s) => ask(s.key, s.path))]);
    return { controls: got[0], ...Object.fromEntries(SOURCES.map((s, n) => [s.key, got[n + 1]])) };
  };
  const servesItems = (g: Got): g is { state: "ok"; body: Record<string, unknown> } => g.state === "ok" && Array.isArray(g.body.items);

  const due = Boolean(opts.force) || !prior || prior.servedBy === "console" || now - prior.memory.listsAt >= LIST_EVERY_MS;
  let inbox: Got;
  let lists: Record<string, Got> | null;
  if (due) {
    [inbox, lists] = await Promise.all([ask("inbox", "/api/inbox"), readLists()]);
  } else {
    inbox = await ask("inbox", "/api/inbox");
    const seen = new Set((prior?.items ?? []).map(itemKey));
    const arrived = !servesItems(inbox) || serviceItems(arr(inbox.body.items)).some((i) => !seen.has(itemKey(i)));
    lists = arrived ? await readLists() : null;
  }
  const by: Record<string, Got> = lists ?? Object.fromEntries(["controls", ...SOURCES.map((s) => s.key)].map((k) => [k, was[k]]));
  const controls = by.controls;
  const body = (k: string): Record<string, unknown> | null => (by[k].state === "ok" ? (by[k] as { body: Record<string, unknown> }).body : null);

  const switches: Switches = { secondPerson: secondPersonOf(controls), mcpTwoPerson: body("servers")?.two_person !== false };
  const attachers: Record<string, PersonRef | null> = Object.fromEntries(
    arr(body("attached")?.agents).map((a) => [String((a as { id?: unknown }).id ?? ""), personOf((a as { attached_by?: unknown }).attached_by)]),
  );

  const served = servesItems(inbox);
  const requests = arr(body("requests")?.requests);
  const readings = served ? {} : await requestReadings(requests);
  const listed: InboxItem[] = [
    ...gateItems(arr(body("gates")?.pending), me),
    ...holdItems(arr(body("holds")?.holds), me),
    ...attachmentItems(arr(body("attached")?.agents), me, switches),
    ...policyChangeItems(arr(body("changes")?.changes), attachers, me, switches),
    ...useCaseItems(arr(body("cases")?.use_cases), me, switches),
    ...toolServerItems(arr(body("servers")?.servers), me, switches),
    ...peerItems(arr(body("peers")?.peers), me),
    ...connectionItems(arr(body("connections")?.connections), me, switches),
    ...requestItems(requests, readings),
    ...workloadItems(arr(body("workloads")?.workloads), me, switches),
  ];
  const items = served ? withFacts(serviceItems(arr((inbox as { body: Record<string, unknown> }).body.items)), listed) : listed;
  const inboxProblem = inbox.state === "failed" ? inbox.message : inbox.state === "ok" && !served ? "GET /api/inbox answered without an items list" : "";

  const closed = arr(body("gates")?.closed);
  const gates: Record<string, Gate> = {};
  for (const g of arr(body("gates")?.pending)) {
    const parsed = gateOf(g);
    gates[parsed.run] = parsed;
  }
  const holds: Record<string, BudgetHold> = {};
  for (const h of arr(body("holds")?.holds)) holds[String((h as { id?: unknown }).id ?? "")] = h as BudgetHold;

  const sources: SourceState[] = SOURCES.map((s) => {
    const g = by[s.key];
    return {
      kinds: s.kinds,
      label: s.label,
      path: s.path,
      state: g.state,
      message: g.state === "failed" ? g.message : g.state === "not_served" ? `GET ${s.path} answered ${g.status}` : "",
    };
  });

  return {
    servedBy: served ? "service" : "console",
    inboxProblem,
    deadlinesPaused: served && (inbox as { body: Record<string, unknown> }).body.deadlines_paused === true,
    kinds: served
      ? (arr((inbox as { body: Record<string, unknown> }).body.kinds).filter((k): k is Kind => typeof k === "string") as Kind[])
      : SOURCES.filter((s) => by[s.key].state !== "not_served").flatMap((s) => s.kinds),
    items,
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
    sources,
    gates,
    holds,
    switches,
    changeRequests: served,
    retryAfterS: Math.max(0, ...[...fresh].map((k) => (k === "inbox" ? inbox : by[k])).map((g) => (g.state === "failed" ? (g.retryAfterS ?? 0) : 0))),
    memory: { got: { ...by, inbox }, listsAt: lists ? now : (prior?.memory.listsAt ?? now) },
  };
}

/* ═══════════════════ answering ═══════════════════ */

/** What an answer came back with: done, or refused with the service's own sentence and status. */
export type Outcome = { ok: true; body: unknown } | { ok: false; status: number; message: string; notServed: boolean };

async function send(method: "POST" | "PATCH", path: string, payload?: unknown): Promise<Outcome> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: "include",
      cache: "no-store",
      headers: payload === undefined ? undefined : { "content-type": "application/json" },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
  } catch (e) {
    return { ok: false, status: 0, message: (e as Error).message || `${method} ${path} did not reach the service`, notServed: false };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (res.ok) return { ok: true, body };
  return { ok: false, status: res.status, message: sentence(body, res.status, method, path), notServed: res.status === 404 || res.status === 501 };
}

/** The extras an answer may carry, by kind: a note, a refusal's reason, a hold's new ceiling. */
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

/** A refusal decided here, before anything is sent: the answer would not carry what its address binds to. */
const unsent = (message: string): Outcome => ({ ok: false, status: 0, message, notServed: false });

/** Why an approval cannot be sent as it stands, or "" when it can. */
function missing(i: InboxItem, decision: string, x: Extras): string {
  if (decision !== "approve") return "";
  if ((i.kind === "attachment" || i.kind === "workload") && !digestOf(i)) return "The policy digest to approve was not read, so nothing was sent. Read the inbox again.";
  if (i.kind === "tool_server" && i.detail.credentials_waiting !== true && !x.tool) return "A tool list is approved with each tool's risk and data class set, so nothing was sent.";
  return "";
}

/** What the service's inbox needs beside the decision, per kind: a digest, a refusal's reason, a hold's new limit, a tool list's risks. */
function serviceBody(i: InboxItem, decision: string, x: Extras): Record<string, unknown> {
  const { answer, tool, note, ...rest } = x;
  if (answer) return { decision: "answer", answer, note: note ?? "" };
  const digest = digestOf(i);
  // A note goes only where the dispatched path records it; a refusal's words travel as `reason` where that path takes one.
  const kept = carries(i.kind).note && note !== undefined ? { note } : {};
  return { decision, ...rest, ...kept, ...(digest ? { digest } : {}), ...(i.kind === "tool_server" && tool ? tool : {}) };
}

/**
 * Answer one item. `decision` is one of the item's `decisions`. Through the service's inbox when it is served
 * (`servedBy`), otherwise to the surface's own address, with what that address takes.
 */
export async function answerItem(i: InboxItem, decision: string, x: Extras, servedBy: InboxRead["servedBy"]): Promise<Outcome> {
  const why = missing(i, decision, x);
  if (why) return unsent(why);
  if (servedBy === "service") return send("POST", i.answer_path, serviceBody(i, decision, x));
  const id = encodeURIComponent(i.id);
  switch (i.kind) {
    case "run_gate":
      return send("POST", `/api/approvals/${id}`, { approved: decision === "approve", note: x.note ?? "" });
    case "budget_hold":
      return send("POST", `/api/budget/holds/${id}/decide`, decision === "continue" ? { decision, raise_to: x.raise_to, reason: x.reason ?? "" } : { decision: "stop", reason: x.reason ?? "" });
    case "attachment":
      return send("POST", `/api/attached/${id}/approve`, { digest: digestOf(i) });
    case "workload":
      return send("POST", `/api/workloads/register/${id}/approve`, { digest: digestOf(i) });
    case "policy_change":
      return decision === "reject" ? send("POST", `/api/policy/changes/${id}/reject`, { reason: x.reason ?? "" }) : send("POST", `/api/policy/changes/${id}/approve`, { note: x.note ?? "" });
    case "use_case":
      return send("PATCH", `/api/use-cases/${id}`, { state: "approved" });
    case "tool_server":
      // Credentials waiting: the approval is of the address with its headers, and takes no body; a pinned list takes its risks.
      return i.detail.credentials_waiting === true ? send("POST", `/api/mcp/${id}/approve`) : send("POST", `/api/mcp/${id}/approve`, x.tool);
    case "peer":
      return send("POST", `/api/peers/${id}/approve`);
    case "model_connection":
      return decision === "reject" ? send("POST", `/api/models/connections/${id}/reject`, { reason: x.reason ?? "" }) : send("POST", `/api/models/connections/${id}/approve`);
    case "approval_request":
      return send("POST", `/api/approvals/requests/${id}/answer`, x.answer ? { answer: x.answer, note: x.note ?? "" } : { approved: decision === "approve", note: x.note ?? "" });
    case "workload_budget_hold":
      return send("POST", `/api/approvals/requests/${id}/answer`, decision === "raise" ? { decision, raise_to: x.raise_to, for_hours: x.for_hours, note: x.note ?? "" } : { decision: "keep", note: x.note ?? "" });
    default:
      return { ok: false, status: 501, message: `This console cannot answer a ${i.kind} until the service serves it.`, notServed: true };
  }
}

/** One row of a batch: the item, and what its answer came back with. */
export interface BatchRow {
  item: InboxItem;
  outcome: Outcome;
}

/**
 * Answer several items with one yes or no. Decision gates go together in one `POST /api/approvals` (each checked as if
 * answered alone); every other item is answered on its own, one after the other. Every item gets its own outcome.
 */
export async function answerBatch(items: readonly InboxItem[], decision: "approve" | "reject", x: Extras, servedBy: InboxRead["servedBy"]): Promise<BatchRow[]> {
  const rows: BatchRow[] = [];
  const gates = servedBy === "console" ? items.filter((i) => i.kind === "run_gate") : [];
  if (gates.length) {
    const sent = await send("POST", "/api/approvals", { runs: gates.map((g) => g.id), approved: decision === "approve", note: x.note ?? "" });
    const results = sent.ok ? arr((sent.body as { results?: unknown }).results) : [];
    for (const g of gates) {
      if (!sent.ok) {
        rows.push({ item: g, outcome: sent });
        continue;
      }
      const r = results.find((v) => (v as { run?: unknown }).run === g.id) as { ok?: unknown; error?: unknown } | undefined;
      rows.push({
        item: g,
        outcome: r?.ok === true ? { ok: true, body: r } : { ok: false, status: 0, message: typeof r?.error === "string" && r.error ? r.error : "the service did not list this run in its answer", notServed: false },
      });
    }
  }
  for (const i of items) {
    if (gates.includes(i)) continue;
    rows.push({ item: i, outcome: await answerItem(i, decision, x, servedBy) });
  }
  return rows;
}

/** Ask for changes to an item without editing it (`POST /api/inbox/{kind}/{id}/request-changes`). */
export function requestChanges(i: InboxItem, note: string): Promise<Outcome> {
  return send("POST", `/api/inbox/${encodeURIComponent(i.kind)}/${encodeURIComponent(i.id)}/request-changes`, { note });
}
