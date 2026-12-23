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
 *   POST /api/inbox/{kind}/{id}/forward      an approval request forwarded to another person who may answer it
 *   GET  /api/inbox?state=answered           the answered listing, when its view is shown
 *   GET  /api/inbox?run=<id>                 one run's approval path, in a modal
 *   GET  /api/inbox/stream, /api/inbox/counts   kept current (components/inbox/live.ts)
 *   GET  /api/authz/users?q=                 the forward box's people search (identity holders; others type the id)
 *   GET  /api/findings/export                the findings register as a file (`exportFindings`)
 *   POST /api/policy/simulate                a policy change tried on recorded calls (`simulateChange`)
 *   GET/POST /api/deliverables/{id}/shares   who a deliverable is shared with, and sharing it
 *
 * The first load opens the stream and reads `GET /api/inbox`, and no other list: each item carries its facts in
 * `detail`. Five reads happen only when a row is opened (`openItem`), for what the item does not carry:
 *
 *   GET  /api/approvals                      a run gate's full record, which the gate dialog answers
 *   GET  /api/budget/holds                   a budget hold's record, whose ceiling the decide dialog shows
 *   GET  /api/mcp                            a tool server's registration digest, which its approval binds to
 *   GET  {item.source_path}                  a policy change's target, difference, proposal and effective time
 *   GET  /api/approvals/requests/{id}        an access workbook: whether it still fits what Saros holds now
 *
 * If `GET /api/inbox` fails, the page shows that one failure and no waiting items: the console never assembles an
 * inbox or a reading of who may answer from the lists.
 */
import { toolChangesOf, toolsRead } from "@/lib/tool-changes";
import { gateOf, type Gate } from "@/lib/api/l5";
import { getJson, isAbort, request, sendJson, type ApiError } from "@/lib/api/http";
import type { BudgetHold } from "@/lib/api/pending";
import type { ScreeningMode } from "@/lib/api/security-ui";
import { approveOff } from "@/lib/rule-mode";
import {
  answeredOf,
  batchCalls,
  credentialsWaiting,
  digestOf,
  keepsNote,
  runPathOf,
  serviceItems,
  toolBindingOf,
  type AnsweredItem,
  type InboxItem,
  type Kind,
  type RunPath,
} from "@/components/inbox/model";
import { clearWithheld } from "@/lib/gates";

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

export interface InboxRead {
  /** Why `GET /api/inbox` could not be read; empty when it was. When set, there are no waiting items to show. */
  failure: string;
  /** The kinds the filter offers: the service's own list. */
  kinds: Kind[];
  items: InboxItem[];
  /** The service filtered the inbox to what this person may see (contracts/16 section 6); null when it did not say. */
  scoped: boolean | null;
  /** No worker is alive (`deadlines_paused`, api/approvals.md 10.23): nothing expires, escalates or warns until one runs. */
  deadlinesPaused: boolean;
  /** The `Retry-After` the read was given (seconds), so the next read waits at least that long; 0 when none. */
  retryAfterS: number;
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * Read the inbox: `GET /api/inbox`, one address. Every fact a row or a dialog shows is in each item's `detail`; the few
 * records a dialog answers on (a run gate, a budget hold, a tool server's registration digest, a policy change's
 * difference) are read when that row is opened (`openItem`), never on the page's first load.
 */
export async function readInbox(): Promise<InboxRead> {
  const inbox = await get("/api/inbox");
  const served = inbox.state === "ok" && Array.isArray(inbox.body.items);
  const body = served ? (inbox as { body: Record<string, unknown> }).body : null;
  return {
    failure: served ? "" : inbox.state === "ok" ? "GET /api/inbox answered without an items list." : inbox.message,
    kinds: body ? (arr(body.kinds).filter((k): k is Kind => typeof k === "string") as Kind[]) : [],
    items: body ? serviceItems(arr(body.items)) : [],
    scoped: body && typeof body.scoped === "boolean" ? body.scoped : null,
    deadlinesPaused: body?.deadlines_paused === true,
    retryAfterS: inbox.state === "failed" ? (inbox.retryAfterS ?? 0) : 0,
  };
}

/** The answered listing (`GET /api/inbox?state=answered`, api/approvals.md 10.19): the latest answers first, at most 200, kept to your scope. */
export interface AnsweredRead {
  items: AnsweredItem[];
  count: number;
  scoped: boolean | null;
}

export const ANSWERED_PATH = "/api/inbox?state=answered&limit=200";

/** The answered listing's body, read defensively (a reader for `useResource`). */
export function answeredReadOf(body: unknown): AnsweredRead {
  const b = objOf(body);
  const items = answeredOf(arr(b.items));
  return { items, count: typeof b.count === "number" ? b.count : items.length, scoped: typeof b.scoped === "boolean" ? b.scoped : null };
}

/** The address of one run's approval path (`GET /api/inbox?run=<id>`): every gate of the run in journal order. */
export const runPathPath = (run: string): string => `/api/inbox?run=${encodeURIComponent(run)}`;

/** Read one run's approval path. Throws the service's sentence when it cannot be read. */
export async function readRunPath(run: string): Promise<RunPath> {
  return getJson(runPathPath(run), { read: runPathOf });
}

/**
 * The item being answered, with the record it was opened on, kept by the page rather than looked up in the polled read:
 * once answered, the item leaves the next read, and the dialog must stay to show what the answer did.
 */
export interface Opened {
  item: InboxItem;
  gate?: Gate;
  hold?: BudgetHold;
  /** Why a run gate's own record could not be had, when it could not. */
  missing?: string;
}

/**
 * What a row opens, read at the moment it is opened:
 * - a run gate: its full record from `GET /api/approvals` (the gate dialog answers on it), or why it is not there;
 * - a budget hold: its record from `GET /api/budget/holds` (its decide dialog shows the ceiling);
 * - a tool server: its `registration_digest` from `GET /api/mcp`, laid on the item's detail, which its approval binds to
 *   (the inbox item does not carry it; patch request to approvals). Unread, Approve stays off with the reason;
 * - a policy change: its target, difference and effective time from its own address (`source_path`), which the inbox
 *   item carries only as its title;
 * - an access workbook that is yours to approve: whether it still fits, from its own address. One that is out of date can only be refused.
 * Every other kind opens on its inbox item alone.
 */
export async function openItem(i: InboxItem): Promise<Opened> {
  if (i.kind === "run_gate") {
    const got = await get("/api/approvals");
    if (got.state !== "ok") return { item: i, missing: got.message };
    const raw = arr(got.body.pending).find((g) => objOf(g).run === i.id);
    const unreadable = objOf(raw).unreadable;
    if (typeof unreadable === "string" && unreadable) return { item: i, missing: unreadable };
    return raw ? { item: i, gate: clearWithheld(gateOf(raw)) } : { item: i, missing: "The run gates list did not include this run; it may have been answered or timed out. Read the inbox again." };
  }
  if (i.kind === "budget_hold") {
    const got = await get("/api/budget/holds");
    const hold = got.state === "ok" ? arr(got.body.holds).find((h) => objOf(h).id === i.id) : undefined;
    return { item: i, hold: hold as BudgetHold | undefined, ...(got.state !== "ok" ? { missing: got.message } : {}) };
  }
  if (i.kind === "tool_server") {
    const got = await get("/api/mcp");
    if (got.state !== "ok") return { item: { ...i, detail: { ...i.detail, registration_unread: got.message } } };
    const server = objOf(arr(got.body.servers).find((x) => objOf(x).id === i.id));
    const registration = typeof server.registration_digest === "string" ? server.registration_digest : "";
    return { item: { ...i, detail: { ...i.detail, ...(registration ? { registration_digest: registration } : { registration_unread: "the tool server list did not carry its registration digest" }) } } };
  }
  if (i.kind === "policy_change") {
    const got = await get(i.source_path || `/api/policy/changes/${encodeURIComponent(i.id)}`);
    if (got.state !== "ok") return { item: { ...i, detail: { ...i.detail, change_unread: got.message } } };
    const c = got.body;
    const target = objOf(c.target);
    return { item: { ...i, detail: { ...i.detail, target_kind: target.kind ?? i.subject.type, target_id: target.id ?? i.subject.id, summary: objOf(c.diff).summary ?? i.detail?.summary, effective_at: c.effective_at, emergency: c.emergency, ...(c.proposed && typeof c.proposed === "object" ? { proposed: c.proposed } : {}) } } };
  }
  if (i.kind === "grant" && i.can_answer === true && objOf(i.detail.subject).call === "workbook") {
    const got = await get(`/api/approvals/requests/${encodeURIComponent(i.id)}`);
    const now = got.state === "ok" ? objOf(got.body.request) : {}; // unread: the service still checks when it is answered
    if (now.only_refuse === true) return { item: { ...i, can_answer: false, can_refuse: true, only_refuse: true, why_not: typeof now.why_not === "string" ? now.why_not : i.why_not } };
  }
  return { item: i };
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

/**
 * An approval that was taken and could not be applied (the setting moved while it waited, a check failed) is a failure
 * with its reason, whatever status it came with: nothing of what was approved is in force.
 */
export function settledOutcome(o: Outcome): Outcome {
  if (!o.ok || !o.body || typeof o.body !== "object") return o;
  const result = (o.body as { result?: unknown }).result ?? o.body;
  const change = result && typeof result === "object" ? (result as { state?: unknown; error?: unknown }) : {};
  if (change.state !== "failed") return o;
  return { ok: false, status: 409, message: `Not applied: ${typeof change.error === "string" && change.error ? change.error : "the service gave no reason"}`, notServed: false, conflict: true };
}

/** One write through the shell, with the refusal handed back as an outcome rather than thrown. */
async function send(path: string, payload?: unknown): Promise<Outcome> {
  try {
    return settledOutcome({ ok: true, body: await sendJson<unknown>("POST", path, payload) });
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
  /** An agent's or application's approval: the approver's amount for a daily limit that was filled in by default. */
  cost_per_day_usd?: number;
  /** The daily limit the approver read; the service refuses the approval when another stands now. */
  daily_limit_read?: number;
  /** A workload budget hold's raise lasts this many hours (1-720; the service's default is 24). */
  for_hours?: number;
  /** A gate's answer in its own shape (form fields, or `{verdicts}`, or `{aborted, reason}`), instead of a yes or no. */
  answer?: Record<string, unknown>;
  /** Approving an agent or application: how its content and risk rules apply, the approver's choice. */
  mode?: ScreeningMode;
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

/** An agent's or application's own approval, which carries the choice of how its rules apply. */
export const isWorkload = (i: Pick<InboxItem, "kind">): boolean => i.kind === "attachment" || i.kind === "workload";

/** Why an approval cannot be sent as it stands, or "" when it can. */
function missing(i: InboxItem, decision: string, x: Extras): string {
  if (decision !== "approve") return "";
  if ((i.kind === "attachment" || i.kind === "workload") && !digestOf(i)) return "The policy digest to approve was not read, so nothing was sent. Read the inbox again.";
  if (isWorkload(i) && !x.mode) return `Nothing was sent. ${approveOff("")}`;
  if (i.kind === "tool_gateway" && !digestOf(i)) return "The gateway's digest as shown was not read, so nothing was sent. Read the inbox again.";
  if (i.kind === "tool_server" && !toolBindingOf(i)) return "The tool server's registration as shown was not read, so nothing was sent. Read the inbox again.";
  if (i.kind === "tool_server" && !credentialsWaiting(i) && !x.tool) return "A tool list is approved with each tool's risk and data class set, so nothing was sent.";
  return "";
}

/** What the service's inbox needs beside the decision, per kind: a digest, a refusal's reason, a hold's new limit, a tool list's risks. */
export function serviceBody(i: InboxItem, decision: string, x: Extras): Record<string, unknown> {
  const { answer, tool, note, mode, ...rest } = x;
  if (answer) return { decision: "answer", answer, ...(keepsNote(i, "answer") ? { note: note ?? "" } : {}) };
  const digest = digestOf(i);
  // A note goes only with a decision the item's `keeps_note` lists (the service refuses any other with 400); a refusal's
  // words travel as `reason` where that path takes one.
  const kept = note !== undefined && keepsNote(i, decision) ? { note } : {};
  const bound = decision === "approve" ? toolBindingOf(i) : null;
  return { decision, ...rest, ...kept, ...(digest ? { digest } : {}), ...(decision === "approve" && isWorkload(i) && mode ? { screening_mode: mode } : {}), ...(decision === "approve" && isWorkload(i) ? toolsRead(toolChangesOf(i.detail.tool_changes)) : {}), ...(i.kind === "tool_server" && tool ? tool : {}), ...(bound ?? {}) };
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
  if (ok) return settledOutcome({ ok: true, body: r });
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

/** The kinds the service forwards (api/routes/approvals.py `_FORWARDABLE`); any other answers 501. */
export const FORWARDABLE: ReadonlySet<string> = new Set(["approval_request", "workload_budget_hold", "grant", "routing"]);

/** Whether Forward is offered: a kind the service forwards, to a person the service says may answer it (only they forward). */
export const forwards = (i: Pick<InboxItem, "kind" | "can_answer">): boolean => FORWARDABLE.has(i.kind) && i.can_answer === true;

/**
 * Forward an approval request to another person who may answer it: `{to: <platform user id>, note}`
 * (`POST /api/inbox/{kind}/{id}/forward`, api/approvals.md 10.36). The service refuses 400 (no id, or your own), 403 (they
 * may not answer it, or you may not), 409 (it no longer waits); the outcome carries its sentence.
 */
export function forwardItem(i: InboxItem, to: string, note: string): Promise<Outcome> {
  return send(`/api/inbox/${encodeURIComponent(i.kind)}/${encodeURIComponent(i.id)}/forward`, { to, note });
}

/* ═══════════════════ deliverables: share (api/approvals.md 10.38) ═══════════════════ */

/** Who a deliverable is shared with: a platform user or a group, by id. A share grants nothing: they must already hold view. */
export interface ShareTarget {
  type: "user" | "group";
  id: string;
}

/** The body `POST /api/deliverables/{id}/shares` takes: `{with: {user: <id>} | {group: <id>}, note?}`. */
export function shareBody(to: ShareTarget, note = ""): { with: Record<string, string>; note?: string } {
  const said = note.trim();
  return { with: { [to.type]: to.id.trim() }, ...(said ? { note: said } : {}) };
}

/** Where shares of one deliverable are posted and listed. */
export const sharesPath = (id: string): string => `/api/deliverables/${encodeURIComponent(id)}/shares`;

/** Share a deliverable for viewing. A refusal (403: the person or group does not hold view where it is) comes back as the service said it. */
export function shareDeliverable(id: string, to: ShareTarget, note = ""): Promise<Outcome> {
  return send(sharesPath(id), shareBody(to, note));
}

/** One share as the service records it (`results/deliverables.py` `_share_view`). */
export interface ShareRecord {
  id: string;
  with: { kind: string; id: string; label: string };
  note: string;
  by: string;
  at: string;
}

const text = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** One share from the service's answer (the 201 of a share, or a row of the list). */
export function shareOf(v: unknown): ShareRecord {
  const r = record(v);
  const w = record(r.with);
  const by = record(r.by);
  return { id: text(r.id), with: { kind: text(w.kind), id: text(w.id), label: text(w.label) }, note: text(r.note), by: text(by.name) || text(by.email) || text(by.sub), at: text(r.at) };
}

/** The shares list `GET /api/deliverables/{id}/shares` answers (`{shares: [...]}`), oldest first. */
export function sharesOf(body: unknown): ShareRecord[] {
  return arr(record(body).shares).map(shareOf);
}

/** One person the forward box can name: a platform user (`GET /api/authz/users`, `User`). */
export interface PlatformUser {
  id: string;
  name: string;
  email: string;
}

export const usersSearchPath = (q: string): string => `/api/authz/users?q=${encodeURIComponent(q.trim())}&limit=10`;

/** `{users: [User]}`, read defensively; a user without an id is left out (it could not be forwarded to). */
export function platformUsersOf(body: unknown): PlatformUser[] {
  const users = Array.isArray((body as { users?: unknown })?.users) ? ((body as { users: unknown[] }).users as Record<string, unknown>[]) : [];
  return users
    .map((u) => ({ id: typeof u.id === "string" ? u.id : "", name: typeof u.name === "string" ? u.name : "", email: typeof u.email === "string" ? u.email : "" }))
    .filter((u) => u.id);
}

/* ═══════════════════ findings export (W3-approvals-ui-25) ═══════════════════ */

/** The list's filters an export carries (`GET /api/findings/export`, api/approvals.md 10.21). */
export interface FindingsFilters {
  run?: string;
  agent?: string;
  workload?: string;
  severity?: string;
  status?: string;
  evidence?: string;
}

export function findingsExportPath(format: "csv" | "json", f: FindingsFilters): string {
  const q = new URLSearchParams({ format });
  for (const k of ["run", "agent", "workload", "severity", "status", "evidence"] as const) if (f[k]) q.set(k, f[k] as string);
  return `/api/findings/export?${q.toString()}`;
}

export type FindingsExport =
  | { ok: true; blob: Blob; filename: string; count: number | null; scoped: boolean | null }
  | { ok: false; status: number; message: string };

/**
 * Export every finding the list's filters match, as the service writes it: the file, how many rows it holds
 * (`x-findings-count`) and whether it was kept to what you may see (`x-findings-scoped`). A refusal (400 for more than
 * the service exports at once: "narrow the filters") comes back with the service's sentence. Through the shell's
 * `request`, which hands back the headers a blob read does not.
 */
export async function exportFindings(format: "csv" | "json", f: FindingsFilters): Promise<FindingsExport> {
  const path = findingsExportPath(format, f);
  let r: Response;
  try {
    r = await request(path, { cache: "no-store", credentials: "include" });
  } catch (e) {
    return { ok: false, status: 0, message: `The service did not answer GET /api/findings/export (${(e as Error)?.message || "no connection"}).` };
  }
  if (!r.ok) {
    let said = "";
    try {
      const b = (await r.clone().json()) as { error?: unknown };
      said = typeof b?.error === "string" ? b.error : "";
    } catch {
      /* not JSON */
    }
    return { ok: false, status: r.status, message: said || `GET /api/findings/export answered ${r.status}.` };
  }
  const n = Number(r.headers.get("x-findings-count"));
  const scoped = r.headers.get("x-findings-scoped");
  return {
    ok: true,
    blob: await r.blob(),
    filename: `findings.${format}`,
    count: r.headers.get("x-findings-count") !== null && Number.isFinite(n) ? n : null,
    scoped: scoped === "true" ? true : scoped === "false" ? false : null,
  };
}

/** What an export says once done, in one line. */
export function exportLine(e: FindingsExport): string {
  if (!e.ok) return `Not exported: ${e.message}`;
  const n = e.count === null ? "an unstated number of" : e.count.toLocaleString("en");
  return `Exported ${n} finding${e.count === 1 ? "" : "s"}${e.scoped ? ", only those of the workloads you may see" : ""}.`;
}

/* ═══════════════════ policy change: what it would have done (W3-approvals-ui-29) ═══════════════════ */

/** `POST /api/policy/simulate` (api/approvals.md 10.34): a workload's proposed policy tried on a window's recorded calls. */
export const SIMULATE_PATH = "/api/policy/simulate";
/** The targets the service simulates: one workload's policy (oversight/targets.py WORKLOAD_TARGETS). */
export const SIMULATED_TARGETS: ReadonlySet<string> = new Set(["attached", "application"]);
export const SIMULATION_WINDOW = "7d";

/** A policy change the inbox can try before it is answered: a workload's policy, with the proposal read from the change. */
export function simulatable(i: InboxItem): boolean {
  const d = i.detail;
  return i.kind === "policy_change" && SIMULATED_TARGETS.has(String(d.target_kind ?? "")) && Boolean(String(d.target_id ?? "").trim()) && Boolean(d.proposed) && typeof d.proposed === "object";
}

export function simulationBody(i: InboxItem, window = SIMULATION_WINDOW): { target: { kind: string; id: string }; proposed: unknown; window: string } {
  return { target: { kind: String(i.detail.target_kind), id: String(i.detail.target_id) }, proposed: i.detail.proposed, window };
}

export interface SimulationChange {
  tool?: string;
  path?: string;
  model?: string;
  was: string;
  would_be: string;
  reason?: string | null;
}
export interface Simulation {
  runs: number;
  calls: number;
  changed: SimulationChange[];
  skipped: { why?: string }[];
  summary: { newly_refused?: number; newly_gated?: number; newly_allowed?: number };
  truncated: boolean;
}
export type SimulationRead = { ok: true; result: Simulation } | { ok: false; status: number; message: string };

export function simulationOf(raw: unknown): Simulation {
  const r = objOf(raw);
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const sum = objOf(r.summary);
  return {
    runs: n(r.runs),
    calls: n(r.calls),
    changed: arr(r.changed).map((c) => {
      const o = objOf(c);
      return { tool: typeof o.tool === "string" ? o.tool : undefined, path: typeof o.path === "string" ? o.path : undefined, model: typeof o.model === "string" ? o.model : undefined, was: String(o.was ?? ""), would_be: String(o.would_be ?? ""), reason: typeof o.reason === "string" ? o.reason : null };
    }),
    skipped: arr(r.skipped).map((x) => ({ why: typeof objOf(x).why === "string" ? (objOf(x).why as string) : undefined })),
    summary: { newly_refused: n(sum.newly_refused), newly_gated: n(sum.newly_gated), newly_allowed: n(sum.newly_allowed) },
    truncated: r.truncated === true,
  };
}

/** Try the change on the last week's recorded calls. Nothing runs or is written; a refusal comes back with its sentence. */
export async function simulateChange(i: InboxItem, window = SIMULATION_WINDOW): Promise<SimulationRead> {
  try {
    return { ok: true, result: simulationOf(await sendJson<unknown>("POST", SIMULATE_PATH, simulationBody(i, window))) };
  } catch (e) {
    const err = e as ApiError;
    return { ok: false, status: err.status ?? 0, message: err.text || (e as Error).message };
  }
}

/** The simulation in one line. */
export function simulationLine(s: Simulation): string {
  const parts = [
    s.summary.newly_refused ? `${s.summary.newly_refused} newly refused` : "",
    s.summary.newly_gated ? `${s.summary.newly_gated} newly gated` : "",
    s.summary.newly_allowed ? `${s.summary.newly_allowed} newly allowed` : "",
  ].filter(Boolean);
  const changed = s.changed.length ? `${s.changed.length} would change (${parts.join(", ") || "decided differently"})` : "none would change";
  const skipped = s.skipped.length ? `; ${s.skipped.length} skipped, not rebuilt` : "";
  return `Of ${s.calls} recorded call${s.calls === 1 ? "" : "s"} in the last 7 days, ${changed}${skipped}${s.truncated ? "; only the latest runs were tried" : ""}.`;
}

/** One changed call: what it was, and what it would be. */
export function changeLine(c: SimulationChange): string {
  return `${c.tool ?? c.path ?? c.model ?? "A call"}: ${c.was} → ${c.would_be}`;
}
