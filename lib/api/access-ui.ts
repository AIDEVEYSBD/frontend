/**
 * Identity and access administration: the authorization service's doors (board `api/authz.md` section 3).
 *
 * Saros owns its users (matched to an Entra object id or an IAP subject at sign-in), the apps it authorizes
 * (`saros` itself, `sast`, `pentest`, ...), each app's actions and roles, a tree of business scopes, and grants of a
 * role to a person, a machine or an Entra group, at scopes, with the ticket that asked for it, an expiry and a
 * review date. Every refusal and every external check is logged as a decision.
 *
 * Every door is named once, in `AUTHZ`, so a change to the spec is an edit of that table and the mappers below.
 * Answers are read defensively: a missing list is "not read" (null), never an empty list, and a missing time is
 * unknown, never now.
 *
 * Every request goes through the shell's client (`lib/api/http.ts`: `getJson`, `sendJson`, `errorFor`), so a GET is
 * shared with an identical one in flight and every failure is classified by one rule. Not served (`unavailable`): the
 * platform's 501, the router's own 404 ("this service has no address ..."), and, here only, the router's 405 ("... does
 * not take METHOD"), since a door is a method and a path. A bare `{"detail": "Not Found"}` is not Saros's router (its
 * handler always writes the sentence) and reads as an error with its status, as everywhere else in the console. An
 * answer with none of Saros's error shape reads "Refused before reaching Saros (status N)". A record-level 404, a 403
 * and every other failure read as `error` with the service's own sentence.
 */

import type { VersionView } from "@/lib/versions";
import type { AgentSummary } from "@/lib/api/l2";
import { ApiError, errorFor, getJson, isAbort, sendJson } from "./http";

/* ═══════════════════ doors ═══════════════════ */

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface AuthzDoor {
  method: Method;
  path: string;
}

export const AUTHZ = {
  users: { method: "GET", path: "/api/authz/users" },
  userCreate: { method: "POST", path: "/api/authz/users" },
  user: { method: "GET", path: "/api/authz/users/{id}" },
  userChange: { method: "PATCH", path: "/api/authz/users/{id}" },
  machines: { method: "GET", path: "/api/authz/machines" },
  apps: { method: "GET", path: "/api/authz/apps" },
  appCreate: { method: "POST", path: "/api/authz/apps" },
  app: { method: "GET", path: "/api/authz/apps/{app}" },
  actionCreate: { method: "POST", path: "/api/authz/apps/{app}/actions" },
  roleCreate: { method: "POST", path: "/api/authz/apps/{app}/roles" },
  roleChange: { method: "PUT", path: "/api/authz/apps/{app}/roles/{role}" },
  clientBind: { method: "POST", path: "/api/authz/apps/{app}/clients" },
  clientUnbind: { method: "DELETE", path: "/api/authz/apps/{app}/clients/{machine_id}" },
  scopeTypes: { method: "GET", path: "/api/authz/scope-types" },
  scopeTypeCreate: { method: "POST", path: "/api/authz/scope-types" },
  scopes: { method: "GET", path: "/api/authz/scopes" },
  scopeCreate: { method: "POST", path: "/api/authz/scopes" },
  resourceScopes: { method: "GET", path: "/api/authz/resources/{kind}/{id}/scopes" },
  resourceScopesSet: { method: "PUT", path: "/api/authz/resources/{kind}/{id}/scopes" },
  grants: { method: "GET", path: "/api/authz/grants" },
  grantCreate: { method: "POST", path: "/api/authz/grants" },
  grantChange: { method: "PATCH", path: "/api/authz/grants/{id}" },
  grantRevoke: { method: "POST", path: "/api/authz/grants/{id}/revoke" },
  grantReview: { method: "POST", path: "/api/authz/grants/{id}/review" },
  reviews: { method: "GET", path: "/api/authz/reviews" },
  decisions: { method: "GET", path: "/api/authz/decisions" },
  /** In contracts/03 section 7, not in api/authz.md: drawn as not available until the service serves it. */
  explain: { method: "GET", path: "/api/authz/explain" },
  me: { method: "GET", path: "/api/authz/my-access" },
  /* The access data editor (addenda/iam-editor.md, backend part). */
  tables: { method: "GET", path: "/api/authz/tables" },
  rows: { method: "GET", path: "/api/authz/tables/{table}/rows" },
  rowCreate: { method: "POST", path: "/api/authz/tables/{table}/rows" },
  rowChange: { method: "PATCH", path: "/api/authz/tables/{table}/rows/{id}" },
  rowDelete: { method: "DELETE", path: "/api/authz/tables/{table}/rows/{id}" },
  rowHistory: { method: "GET", path: "/api/authz/tables/{table}/rows/{id}/history" },
  tableExport: { method: "GET", path: "/api/authz/tables/{table}/export.csv" },
  tableImport: { method: "POST", path: "/api/authz/tables/{table}/import" },
  fields: { method: "GET", path: "/api/authz/fields" },
  fieldCreate: { method: "POST", path: "/api/authz/fields" },
  fieldChange: { method: "PATCH", path: "/api/authz/fields/{id}" },
  fieldDelete: { method: "DELETE", path: "/api/authz/fields/{id}" },
} as const satisfies Record<string, AuthzDoor>;

export type AuthzDoorId = keyof typeof AUTHZ;

/** The door's address with its path parameters filled in and its query appended (empty values left out). */
export function doorUrl(door: AuthzDoor, params: Record<string, string> = {}, query: Record<string, string | number | null | undefined> = {}): string {
  const path = door.path.replace(/\{([^}]+)\}/g, (_, k: string) => encodeURIComponent(params[k] ?? ""));
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  const qs = q.toString();
  return qs ? `${path}?${qs}` : path;
}

/* ═══════════════════ answers ═══════════════════ */

export type Read<T> =
  | { state: "ok"; data: T }
  /** The service does not serve this door yet: its own 404, 405 or 501. */
  | { state: "unavailable"; method: Method; path: string; status: number }
  /** `body` is the service's parsed answer, kept for answers that carry more than a sentence (a 409's `references`, a 400's `field`). */
  | { state: "error"; message: string; status: number | null; body?: unknown };

export type Failed = Exclude<Read<never>, { state: "ok" }>;

/** The router's own 405 sentence (api/app.py): a method the door does not take, so this door is not served. */
const NO_METHOD = / does not take (GET|POST|PUT|PATCH|DELETE)$/;

/**
 * A failed answer as the access screens hold it, from the shell's `ApiError` (one classification for the console). The
 * message keeps the service's sentence and names the door's template (`POST /api/authz/grants/{id}/revoke`), not the
 * filled address, so a refusal reads the same for every row.
 */
export function failedOf(e: ApiError, door: AuthzDoor): Failed {
  const said = errorOf(e.body);
  if (e.unavailable || (e.status === 405 && !e.intermediary && NO_METHOD.test(said))) return { state: "unavailable", method: door.method, path: door.path, status: e.status };
  const where = `${door.method} ${door.path}`;
  const message =
    e.status === 0 ? `${where} did not reach the service (${e.text})`
    : e.intermediary ? e.text
    : said ? `${said} (${e.status} from ${where})`
    : `the service did not answer ${where} (${e.status})`;
  const body = e.body !== null && e.body !== undefined && typeof e.body === "object" ? e.body : undefined;
  return body === undefined ? { state: "error", status: e.status === 0 ? null : e.status, message } : { state: "error", status: e.status, message, body };
}

/**
 * What an answer means, from its status and body; null for a success. A pure form of `failedOf` for an answer already
 * in hand: `body` as parsed JSON, or text for an answer that was not JSON.
 */
export function classify(status: number, body: unknown, door: AuthzDoor): Failed | null {
  if (status >= 200 && status < 300) return null;
  return failedOf(errorFor(door.method, door.path, status, "", body), door);
}

/** The service's sentence: its `error`, or the `reason` the session's 401 carries. */
function errorOf(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const { error, reason } = body as { error?: unknown; reason?: unknown };
  return typeof error === "string" && error ? error : typeof reason === "string" ? reason : "";
}

/** The one sentence for a door the service does not serve yet, used by every screen and picker. */
export function unavailableText(f: { method: string; path: string; status: number }): string {
  return `Not available on this service yet: ${f.method} ${f.path} answered ${f.status}.`;
}

/**
 * Ask a door through the shell's client and hand back its parsed answer, or the failure as a `Failed`. A GET joins an
 * identical GET in flight and is cancelled with the page; an abort is rethrown, never shown (the read hook drops it).
 */
async function send(door: AuthzDoor, url: string, body?: unknown): Promise<{ state: "answered"; body: unknown } | Failed> {
  try {
    return { state: "answered", body: door.method === "GET" ? await getJson(url) : await sendJson(door.method, url, body) };
  } catch (e) {
    if (isAbort(e)) throw e;
    if (e instanceof ApiError) return failedOf(e, door);
    throw e;
  }
}

/**
 * Ask a door and read its JSON answer. The mapper turns the body into the screen's type; one that throws is reported
 * as an answer the console could not read, never shown as empty.
 */
export async function call<T>(
  id: AuthzDoorId,
  map: (body: unknown) => T,
  opts: { params?: Record<string, string>; query?: Record<string, string | number | null | undefined>; body?: unknown } = {},
): Promise<Read<T>> {
  const door: AuthzDoor = AUTHZ[id];
  return mapped(door, await send(door, doorUrl(door, opts.params, opts.query), opts.body), map);
}

/**
 * Read a GET door outside the access set (`template` names it, `/api/agents/{agent}/versions`; `url` is the filled
 * address) through the same path and rule as `call`: the router's no-address 404, its own 405 and a 501 read as not
 * available, anything else as the error it is.
 */
export async function readDoor<T>(template: string, url: string, map: (body: unknown) => T): Promise<Read<T>> {
  const door: AuthzDoor = { method: "GET", path: template };
  return mapped(door, await send(door, url), map);
}

/**
 * `GET /api/agents` (native `agents.py`, which I-05 unmounts, CONTRACTS §2.17): the saved agents for the agent picks of
 * evidence, ledger, frameworks, BOM and attestations. On the router's 404 each pick says not available and offers nothing.
 */
export function readAgents(): Promise<Read<AgentSummary[]>> {
  return readDoor("/api/agents", "/api/agents", (b) => {
    const v = (b ?? {}) as { agents?: unknown };
    if (!Array.isArray(v.agents)) throw new Error("no agents list");
    return v.agents as AgentSummary[];
  });
}

/**
 * `GET /api/agents/{agent}` (native `agents.py`, unmounted at I-05): one agent's definition, which the run launcher
 * reads for the parts the platform does not carry out.
 */
export function readAgent(agent: string): Promise<Read<Record<string, unknown>>> {
  return readDoor("/api/agents/{agent}", `/api/agents/${encodeURIComponent(agent)}`, (b) => {
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error("no agent document");
    return b as Record<string, unknown>;
  });
}

/**
 * `GET /api/agents/{agent}/versions` (native `agents.py`, which I-05 unmounts): an agent's saved versions, or why there
 * are none to show. The BOM's version pick and the Attest dialog read it; on the router's 404 both say not available.
 */
export function readVersions(agent: string): Promise<Read<VersionView[]>> {
  return readDoor("/api/agents/{agent}/versions", `/api/agents/${encodeURIComponent(agent)}/versions`, (b) => {
    const v = (b ?? {}) as { versions?: unknown };
    if (!Array.isArray(v.versions)) throw new Error("no versions list");
    return v.versions as VersionView[];
  });
}

/** A sent request's answer mapped to the screen's type; a body the mapper cannot read is an error, never empty. */
function mapped<T>(door: AuthzDoor, sent: { state: "answered"; body: unknown } | Failed, map: (body: unknown) => T): Read<T> {
  if (sent.state !== "answered") return sent;
  if (typeof sent.body === "string") return { state: "error", status: 200, message: `${door.method} ${door.path} answered with a body that is not JSON` };
  try {
    return { state: "ok", data: map(sent.body) };
  } catch (e) {
    return { state: "error", status: 200, message: `${door.method} ${door.path} answered in a shape the console cannot read: ${(e as Error).message}` };
  }
}

/** The refusals of an empty question that prove a door is there: a missing argument (400, 422) or a missing permission (403). */
const SERVED = new Set([400, 403, 422]);

/**
 * Whether the service serves a door at all, asked without arguments, before a form is offered for it. A success or a
 * refusal of the empty question (400, 403, 422) means the door is there; its 404/405/501 mean it is not; anything else
 * (401, a 5xx, a proxy's page, no answer) is not an answer about the door, and comes back with its sentence.
 */
export async function probe(id: AuthzDoorId): Promise<{ state: "served" } | Failed> {
  const sent = await send(AUTHZ[id], doorUrl(AUTHZ[id]));
  if (sent.state === "answered") return { state: "served" };
  if (sent.state === "error" && sent.status !== null && SERVED.has(sent.status) && sent.body !== undefined) return { state: "served" };
  return sent;
}

/**
 * The one raw request of this file: a CSV upload or download, which the shell's client (JSON only) does not carry yet
 * (patch request to shell: `sendText` / `getBlob`). Its failure is classified by the same `errorFor` rule.
 */
async function sendRaw(door: AuthzDoor, url: string, csv?: string): Promise<{ res: Response } | Failed> {
  let res: Response;
  try {
    res = await globalThis.fetch(url, { method: door.method, cache: "no-store", credentials: "include", ...(csv === undefined ? {} : { body: csv, headers: { "content-type": "text/csv" } }) });
  } catch (e) {
    return { state: "error", status: null, message: `${door.method} ${door.path} did not reach the service (${(e as Error).message || "no answer"})` };
  }
  if (res.ok) return { res };
  const text = await res.text().catch(() => "");
  let body: unknown = text || null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* a page or plain text stays text: errorFor reads it as an intermediary's answer */
  }
  return failedOf(errorFor(door.method, door.path, res.status, res.statusText, body, res.headers), door);
}

/* ═══════════════════ reading values ═══════════════════ */

type Obj = Record<string, unknown>;

const obj = (x: unknown): Obj => (x && typeof x === "object" && !Array.isArray(x) ? (x as Obj) : {});
/** A string, or null when absent or empty. */
const str = (x: unknown): string | null => (typeof x === "string" && x !== "" ? x : typeof x === "number" ? String(x) : null);
const bool = (x: unknown): boolean | null => (typeof x === "boolean" ? x : null);
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
/** A list the answer carries, or null when it carries none: "not read" is never drawn as "none". */
function list<T>(x: unknown, each: (row: unknown) => T): T[] | null {
  return Array.isArray(x) ? x.map(each) : null;
}
/** The list under `key`; an answer without it is a shape the console cannot read. */
function rows(body: unknown, key: string): unknown[] {
  const v = obj(body)[key];
  if (Array.isArray(v)) return v;
  throw new Error(`no "${key}" list in the answer`);
}
function need(o: Obj, what: string, key: string): string {
  const v = str(o[key]);
  if (v === null) throw new Error(`a ${what} without ${key}`);
  return v;
}

/* ═══════════════════ shapes ═══════════════════ */

export interface User {
  id: string;
  /** The text written into historical `*_sub` columns for this person. */
  subject: string | null;
  entraOid: string | null;
  entraTid: string | null;
  googleSub: string | null;
  email: string | null;
  name: string;
  /** `active` or `disabled`, as the service says. */
  state: string | null;
  /** Entra reported a move since the grants were last reviewed. */
  reviewFlag: boolean | null;
  held: boolean | null;
  createdAt: string | null;
  lastSeenAt: string | null;
  /** How and when the person last signed in (contract 16 section 11.17); null when the service does not say. */
  signIn: { path: string | null; lastAt: string | null } | null;
}

export interface UserDetail {
  user: User;
  grants: Grant[] | null;
  groupsSeen: string[] | null;
}

export interface Machine {
  id: string;
  /** `api_key`, `service`, `agent` or `application`. */
  kind: string;
  ref: string | null;
  name: string;
  boundApp: string | null;
  createdAt: string | null;
}

export interface Action {
  name: string;
  means: string | null;
}

export interface Role {
  name: string;
  label: string | null;
  builtIn: boolean;
  actions: string[];
}

export interface ScopeValue {
  id: string;
  type: string;
  value: string;
  label: string | null;
  parentId: string | null;
  /** `type:value`, how requests name it. */
  ref: string;
}

export interface App {
  /** The app's name is its key in every address. */
  name: string;
  id: string | null;
  label: string | null;
  workloadId: string | null;
  builtIn: boolean;
  actions: Action[] | null;
  roles: Role[] | null;
  scopes: ScopeValue[] | null;
}

export interface AppDetail extends App {
  clients: Machine[] | null;
}

export interface ScopeType {
  name: string;
  label: string | null;
}

export interface Scopes {
  types: ScopeType[];
  values: ScopeValue[];
}

export interface Principal {
  /** `user`, `machine` or `group`. */
  kind: string;
  id: string;
  label: string;
}

export interface Grant {
  id: string;
  principal: Principal;
  app: string;
  role: string;
  actions: string[] | null;
  /** Empty with `global` true: the grant holds at every scope. */
  scopes: ScopeValue[];
  global: boolean;
  ticket: string | null;
  grantedBy: string | null;
  grantedAt: string | null;
  expiresAt: string | null;
  reviewDueAt: string | null;
  reviewFlag: boolean | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
  /** `live`, `expired`, `revoked` or `pending` (waiting for a second person), as the service says; null when it does not. */
  state: string | null;
  /** The inbox request a pending grant waits on (contract 16 section 7.1); null otherwise. */
  requestId: string | null;
  /** Why a break-glass grant (`granted_via: "break_glass"`, contract 16 section 11.13) was taken; null otherwise. */
  breakGlassReason: string | null;
}

export type ReviewKind = "due" | "flagged" | "expiring";

export interface Reviews {
  due: Grant[];
  flagged: Grant[];
  expiring: Grant[];
}

export interface Decision {
  id: string;
  at: string | null;
  principal: Principal;
  app: string | null;
  action: string;
  scope: string | null;
  resource: { kind: string; id: string } | null;
  allowed: boolean;
  reason: string | null;
  grants: string[];
  via: string | null;
  method: string | null;
  path: string | null;
  /** How many allowed reads of the same kind were folded into this row. */
  skipped: number | null;
}

export interface DecisionPage {
  decisions: Decision[];
  next: string | null;
}

export interface MyAccess {
  user: User | null;
  grants: Grant[] | null;
  groups: string[] | null;
  /** Per app, each action with where it is held: `global` or `type:value`. */
  apps: { app: string; actions: { action: string; where: string[] }[] }[] | null;
}

export interface Explained {
  allowed: boolean | null;
  reason: string | null;
  grants: string[];
}

/* ═══════════════════ mappers ═══════════════════ */

export function readUser(x: unknown): User {
  const o = obj(x);
  const id = need(o, "user", "id");
  return {
    id,
    subject: str(o.subject),
    entraOid: str(o.entra_oid),
    entraTid: str(o.entra_tid),
    googleSub: str(o.google_sub),
    email: str(o.email),
    name: str(o.name) ?? str(o.email) ?? id,
    state: str(o.state),
    reviewFlag: bool(o.review_flag),
    held: bool(o.held),
    createdAt: str(o.created_at),
    lastSeenAt: str(o.last_seen_at),
    signIn: o.sign_in && typeof o.sign_in === "object" ? { path: str(obj(o.sign_in).path), lastAt: str(obj(o.sign_in).last_at) } : null,
  };
}

/**
 * The deployment's one sentence on how its sign-in pattern ends a leaver's access (contract 16 section 11.17), from the
 * session answer (`signInCutoff`; the same GET the shell makes, shared while in flight). Null when the answer has none.
 */
export async function readSignInCutoff(): Promise<string | null> {
  try {
    const o = obj(await getJson("/api/auth/session"));
    return str(o.signInCutoff) ?? str(o.sign_in_cutoff);
  } catch (e) {
    if (isAbort(e)) throw e;
    return null;
  }
}

export function readUserDetail(body: unknown): UserDetail {
  const o = obj(body);
  if (!o.user) throw new Error("no user in the answer");
  return { user: readUser(o.user), grants: list(o.grants, readGrant), groupsSeen: Array.isArray(o.groups_seen) ? strings(o.groups_seen) : null };
}

export function readMachine(x: unknown): Machine {
  const o = obj(x);
  const id = need(o, "machine", "id");
  return { id, kind: str(o.kind) ?? "machine", ref: str(o.ref), name: str(o.name) ?? str(o.ref) ?? id, boundApp: str(o.bound_app), createdAt: str(o.created_at) };
}

function readAction(x: unknown): Action {
  const o = obj(x);
  return { name: need(o, "action", "name"), means: str(o.means) };
}

function readRole(x: unknown): Role {
  const o = obj(x);
  return { name: need(o, "role", "name"), label: str(o.label), builtIn: o.built_in === true, actions: strings(o.actions) };
}

export function readScopeValue(x: unknown): ScopeValue {
  const o = obj(x);
  const type = need(o, "scope value", "type");
  const value = need(o, "scope value", "value");
  return { id: need(o, "scope value", "id"), type, value, label: str(o.label), parentId: str(obj(o.parent).id), ref: str(o.ref) ?? `${type}:${value}` };
}

export function readApp(x: unknown): App {
  const o = obj(x);
  return {
    name: need(o, "app", "name"),
    id: str(o.id),
    label: str(o.label),
    workloadId: str(o.workload_id),
    builtIn: o.built_in === true,
    actions: list(o.actions, readAction),
    roles: list(o.roles, readRole),
    scopes: list(o.scopes, readScopeValue),
  };
}

export function readAppDetail(x: unknown): AppDetail {
  return { ...readApp(x), clients: list(obj(x).clients, readMachine) };
}

function readPrincipal(x: unknown): Principal {
  const o = obj(x);
  const id = need(o, "principal", "id");
  return { kind: str(o.kind) ?? "user", id, label: str(o.label) ?? id };
}

/** Who did it: the service writes `{sub, name}`; a bare string is kept as is. */
function actor(x: unknown): string | null {
  if (typeof x === "string") return x || null;
  const o = obj(x);
  return str(o.name) ?? str(o.sub);
}

/**
 * The request id when a write was not applied but sent for a second person (contract 16 section 7.1: the write answers
 * 202 `{request_id}`; a grid write may answer the stored row with `state: "pending"`). Null for an applied write.
 */
export function pendingOf(body: unknown): string | null {
  const o = obj(body);
  // authz's answer to a PATCH or a table write: the view plus `pending: [{request_id, op}]`.
  if (Array.isArray(o.pending)) {
    const ids = o.pending.map((p) => str(obj(p).request_id)).filter((x): x is string => Boolean(x));
    if (ids.length) return ids.join(", ");
  }
  if (typeof o.pending === "string" && o.pending) return o.pending;
  const row = obj(o.row);
  if (row.state === "pending") return str(row.request_id) ?? "not named";
  // A grant stored pending (the grant's own view, mapped or raw), or a bare 202 `{request_id}`.
  if (o.state === "pending") return str(o.request_id) ?? str(o.requestId) ?? "not named";
  // A bare `{request_id}` (nothing else of substance): an applied answer always carries its record.
  if (str(o.request_id) && o.id === undefined && Object.keys(o).every((k) => k === "request_id" || k === "state" || k === "detail")) return str(o.request_id);
  return null;
}

/** A grant write's answer: the grant, or `{pending}` when it waits for a second person. */
export function readGrantWrite(x: unknown): Grant | { pending: string } {
  const p = pendingOf(x);
  return p && obj(x).id === undefined ? { pending: p } : readGrant(x);
}

export function readGrant(x: unknown): Grant {
  const o = obj(x);
  const scopes = list(o.scopes, readScopeValue) ?? [];
  return {
    id: need(o, "grant", "id"),
    principal: readPrincipal(o.principal),
    app: need(o, "grant", "app"),
    role: need(o, "grant", "role"),
    actions: Array.isArray(o.actions) ? strings(o.actions) : null,
    scopes,
    global: typeof o.global === "boolean" ? o.global : scopes.length === 0,
    ticket: str(o.granted_via),
    grantedBy: actor(o.granted_by),
    grantedAt: str(o.granted_at),
    expiresAt: str(o.expires_at),
    reviewDueAt: str(o.review_due_at),
    reviewFlag: bool(o.review_flag),
    reviewedAt: str(o.reviewed_at),
    reviewedBy: actor(o.reviewed_by),
    revokedAt: str(o.revoked_at),
    revokedBy: actor(o.revoked_by),
    revokeReason: str(o.revoke_reason),
    requestId: str(o.request_id),
    breakGlassReason: str(o.break_glass_reason),
    state: str(o.state),
  };
}

export function readReviews(body: unknown): Reviews {
  return { due: rows(body, "due").map(readGrant), flagged: rows(body, "flagged").map(readGrant), expiring: rows(body, "expiring").map(readGrant) };
}

export function readDecision(x: unknown): Decision {
  const o = obj(x);
  const allowed = bool(o.allowed);
  if (allowed === null) throw new Error("a decision without allowed");
  const r = obj(o.resource);
  const scope = o.scope;
  return {
    id: need(o, "decision", "id"),
    at: str(o.at),
    principal: readPrincipal(o.principal),
    app: str(o.app),
    action: need(o, "decision", "action"),
    scope: typeof scope === "string" ? scope : scope && typeof scope === "object" ? (str(obj(scope).ref) ?? JSON.stringify(scope)) : null,
    resource: str(r.kind) && str(r.id) ? { kind: String(r.kind), id: String(r.id) } : null,
    allowed,
    reason: str(o.reason),
    grants: strings(o.grants),
    via: str(o.via),
    method: str(o.method),
    path: str(o.path),
    skipped: typeof o.skipped === "number" ? o.skipped : null,
  };
}

export function readDecisionPage(body: unknown): DecisionPage {
  return { decisions: rows(body, "decisions").map(readDecision), next: str(obj(body).next) };
}

export function readMe(body: unknown): MyAccess {
  const o = obj(body);
  const apps = o.apps && typeof o.apps === "object" && !Array.isArray(o.apps) ? (o.apps as Obj) : null;
  return {
    user: o.user ? readUser(o.user) : null,
    grants: list(o.grants, readGrant),
    groups: Array.isArray(o.groups) ? strings(o.groups) : null,
    apps: apps
      ? Object.entries(apps).map(([app, v]) => ({
          app,
          actions: Object.entries(obj(obj(v).actions)).map(([action, where]) => ({ action, where: strings(where) })),
        }))
      : null,
  };
}

export function readExplained(body: unknown): Explained {
  const o = obj(body);
  return { allowed: bool(o.allowed), reason: str(o.reason), grants: Array.isArray(o.grants) ? o.grants.map((g) => (typeof g === "string" ? g : (str(obj(g).id) ?? ""))).filter(Boolean) : [] };
}

/* ═══════════════════ reads ═══════════════════ */

export const readUsers = (query: { q?: string; state?: string } = {}) => call("users", (b) => rows(b, "users").map(readUser), { query });
export const readUserById = (id: string) => call("user", readUserDetail, { params: { id } });
export const readMachines = () => call("machines", (b) => rows(b, "machines").map(readMachine));
export const readApps = () => call("apps", (b) => rows(b, "apps").map(readApp));
export const readAppByName = (app: string) => call("app", readAppDetail, { params: { app } });
/** The standings `GET /api/authz/grants?state=` filters by (authz `admin.list_grants`); the service defaults to `live`. */
export type GrantFilter = "live" | "pending" | "expired" | "revoked" | "all";
export const readGrants = (query: { app?: string; principal?: string; role?: string; state?: GrantFilter; review?: string } = {}) =>
  call("grants", (b) => rows(b, "grants").map(readGrant), { query });
export const readPendingReviews = (withinDays = 30) => call("reviews", readReviews, { query: { within_days: withinDays } });
export const readDecisions = (query: { principal?: string; app?: string; action?: string; allowed?: string; via?: string; before?: string; limit?: number } = {}) =>
  call("decisions", readDecisionPage, { query });
export const readMyAccess = () => call("me", readMe);
/**
 * Why the service would decide as it would (authz `GET /api/authz/explain`): `principal` is "user:<id>", `scope` a scope
 * reference ("region:EU") and `resource` "<kind>:<id>"; ask with scope or resource, not both (the service says so).
 */
export const explain = (query: { principal: string; app: string; action: string; scope?: string; resource?: string }) => call("explain", readExplained, { query });
export const readResourceScopes = (kind: string, id: string) => call("resourceScopes", (b) => rows(b, "scopes").map(readScopeValue), { params: { kind, id } });

/** Scope types and values are two doors; one not served makes the whole tree not available (a tree without its types would mislead). */
export async function readScopeTree(): Promise<Read<Scopes>> {
  const [t, v] = await Promise.all([call("scopeTypes", (b) => rows(b, "types").map((x): ScopeType => ({ name: need(obj(x), "scope type", "name"), label: str(obj(x).label) }))), call("scopes", (b) => rows(b, "scopes").map(readScopeValue))]);
  if (t.state !== "ok") return t;
  if (v.state !== "ok") return v;
  return { state: "ok", data: { types: t.data, values: v.data } };
}

/* ═══════════════════ changes ═══════════════════ */

const done = (b: unknown) => obj(b);

export type PrincipalRef = { user: string } | { machine: string } | { group: string; label?: string };

export interface GrantDraft {
  principal: PrincipalRef;
  app: string;
  role: string;
  /** Scope refs (`type:value` or id); empty for a global grant. */
  scopes: string[];
  granted_via: string;
  expires_at?: string;
  review_due_at?: string;
  /** The ticket or RITM the change is made under, for the audit trail. */
  reason?: string;
}

/** The draft as the service takes it: optional dates left out rather than sent empty. */
/** A write body with the reason or ticket added when one is given (the audit trail keeps it; empty sends none). */
export function withReason<T extends object>(body: T, reason: string): T & { reason?: string } {
  return reason.trim() ? { ...body, reason: reason.trim() } : body;
}

export function grantBody(d: GrantDraft): Record<string, unknown> {
  const body: Record<string, unknown> = { principal: d.principal, app: d.app, role: d.role, granted_via: d.granted_via };
  if (d.scopes.length) body.scopes = d.scopes;
  if (d.expires_at) body.expires_at = d.expires_at;
  if (d.review_due_at) body.review_due_at = d.review_due_at;
  if (d.reason?.trim()) body.reason = d.reason.trim();
  return body;
}

export const createGrant = (d: GrantDraft) => call("grantCreate", readGrantWrite, { body: grantBody(d) });
export const changeGrant = (id: string, patch: { expires_at?: string; review_due_at?: string; review_flag?: boolean }, reason = "") => call("grantChange", readGrant, { params: { id }, body: withReason(patch, reason) });
export const revokeGrant = (id: string, reason: string) => call("grantRevoke", readGrant, { params: { id }, body: { reason } });
export const reviewGrant = (id: string, outcome: "keep" | "revoke", note: string, nextReviewAt: string | null, reason = "") =>
  call("grantReview", readGrant, { params: { id }, body: withReason(nextReviewAt ? { outcome, note, next_review_at: nextReviewAt } : { outcome, note }, reason) });
export const createUser = (body: { entra_oid: string; entra_tid?: string; email?: string; name?: string }, reason = "") => call("userCreate", readUser, { body: withReason(body, reason) });
export const changeUser = (id: string, patch: { state?: "active" | "disabled"; entra_oid?: string; entra_tid?: string; review_flag?: boolean }, reason = "") => call("userChange", readUser, { params: { id }, body: withReason(patch, reason) });
export const createApp = (body: { name: string; label?: string; workload_id?: string }, reason = "") => call("appCreate", done, { body: withReason(body, reason) });
export const createAction = (app: string, body: { name: string; means?: string }, reason = "") => call("actionCreate", done, { params: { app }, body: withReason(body, reason) });
export const createRole = (app: string, body: { name: string; label?: string; actions: string[] }, reason = "") => call("roleCreate", done, { params: { app }, body: withReason(body, reason) });
export const changeRole = (app: string, role: string, body: { label?: string; actions: string[] }, reason = "") => call("roleChange", done, { params: { app, role }, body: withReason(body, reason) });
export const bindClient = (app: string, body: { kind: "api_key" | "service"; ref: string }, reason = "") => call("clientBind", done, { params: { app }, body: withReason(body, reason) });
export const unbindClient = (app: string, machineId: string, reason = "") => call("clientUnbind", done, { params: { app, machine_id: machineId }, query: reason.trim() ? { reason: reason.trim() } : {} });
export const createScopeType = (body: { name: string; label?: string }, reason = "") => call("scopeTypeCreate", done, { body: withReason(body, reason) });
export const createScope = (body: { type: string; value: string; label?: string; parent?: string }, reason = "") => call("scopeCreate", done, { body: withReason(body, reason) });
export const setResourceScopes = (kind: string, id: string, scopes: string[], reason = "") => call("resourceScopesSet", (b) => rows(b, "scopes").map(readScopeValue), { params: { kind, id }, body: withReason({ scopes }, reason) });

/** The app-name rule the service enforces (api/authz.md: `^[a-z][a-z0-9-]{1,62}$`), checked before asking. */
export const APP_NAME = /^[a-z][a-z0-9-]{1,62}$/;

/* ═══════════════════ the access data editor ═══════════════════
 * A generic grid over every table of the access model (board `api/authz.md` sections 3.1-3.3). The service describes
 * each table (`GET /api/authz/tables`): its columns, its custom fields, its protected rows and what the caller may do.
 * The console draws only what that answer names; nothing about a table is known here.
 *
 * Every wire detail (query names for paging, sort and filters, the write bodies, the import upload, the diff and
 * history shapes) is written once in this section. */

/** A column of an editable table, as the service describes it. */
export interface EditorColumn {
  name: string;
  label: string;
  /** `text`, `number`, `date`, `datetime`, `boolean`, `choice`, `reference`, `list`... Unknown types are drawn as text. */
  type: string;
  editable: boolean;
  required: boolean;
  /** Settable when a row is created (`editable` is about changing it afterwards). */
  creatable: boolean;
  /**
   * A column that names a row of another table (or of its own: a scope value's parent). It holds the referenced row's
   * `value` column (usually its `ref`, a natural key such as `region:EU`); `display` is the column to show.
   */
  reference: {
    table: string;
    value: string;
    display: string | null;
    /** A column both rows share that must match: a role's actions are only those of the role's own app (`within: "app"`). */
    within: string | null;
  } | null;
  choices: { value: string; label: string }[] | null;
  /** Editable only while empty (`users.entra_oid`, `entra_tid`): a change to a set value answers 409 `link_set`. */
  once: boolean;
  /** Whether the service sorts by it, when it says (`sortable`); null when it does not (the grid's own rule then decides). */
  sortable: boolean | null;
}

/** An admin-defined descriptive field. Never used in an authorization decision. */
export interface CustomField {
  id: string;
  table: string;
  name: string;
  label: string;
  /** `text`, `number`, `date`, `boolean` (yes/no) or `choice`. */
  type: string;
  choices: string[] | null;
  required: boolean;
  /** How many rows hold a value; null when the answer does not say. */
  values: number | null;
  /** Sent back with a change; a stale one answers 409. */
  version: number | string | null;
}

export interface EditorTable {
  name: string;
  label: string;
  /** The column other tables' references hold (`ref`), or `id`. */
  refColumn: string;
  /** Rows carry a `version` every write must send back. */
  versioned: boolean;
  /** Rows can be retired (hidden from pickers and new grants) instead of deleted. */
  retirable: boolean;
  /** The service's own grouping, when it gives one. */
  group: string | null;
  columns: EditorColumn[];
  /** The table's custom fields (empty when none are defined, or the table takes none). */
  fields: CustomField[];
  /** Protected row id -> the one-line reason. */
  protectedRows: Record<string, string>;
  /** What the caller may do here: `list`, `export`, `create`, `update`, `delete`, `retire`, `import`. */
  ops: string[];
}

export interface EditorRow {
  id: string;
  /** For optimistic concurrency: sent back with every write; a stale one answers 409. */
  version: string | number | null;
  retiredAt: string | null;
  /** Set when the row is protected: why it cannot be renamed or deleted. */
  protectedReason: string | null;
  /** Every column value, as the service sent it. */
  values: Record<string, unknown>;
  /** Custom field values. */
  attributes: Record<string, unknown>;
  /** The natural key other tables' references hold. */
  ref: string;
}

export interface RowPage {
  rows: EditorRow[];
  /** All rows matching the query; null when the service does not say. */
  total: number | null;
  offset: number;
}

export interface HistoryEntry {
  at: string | null;
  who: string | null;
  action: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
}

export interface ImportLine {
  line: number | null;
  /** `create`, `update`, `unchanged` or `error`. */
  op: string;
  id: string | null;
  changes: { column: string; before: unknown; after: unknown }[];
  errors: string[];
}

export interface ImportResult {
  lines: ImportLine[];
  /** True when the change set was written; null when the service does not say. */
  applied: boolean | null;
}

/** The reference counts a refused delete carries (`{error, references: {grants: n, ...}}`). */
export type References = Record<string, number>;

export const DEFAULT_PROTECTED_REASON = "Built in: it cannot be renamed or deleted.";

function readChoices(x: unknown): { value: string; label: string }[] | null {
  if (!Array.isArray(x)) return null;
  return x
    .map((c) => (typeof c === "string" ? { value: c, label: c } : { value: str(obj(c).value) ?? "", label: str(obj(c).label) ?? str(obj(c).value) ?? "" }))
    .filter((c) => c.value !== "");
}

export function readColumn(x: unknown): EditorColumn {
  const o = obj(x);
  const name = need(o, "column", "name");
  const ref = obj(o.reference);
  const refTable = str(ref.table);
  return {
    name,
    label: str(o.label) ?? name,
    type: str(o.type) ?? "text",
    editable: o.editable === true,
    creatable: o.creatable === true,
    required: o.required === true,
    reference: refTable ? { table: refTable, value: str(ref.value) ?? "id", display: str(ref.display), within: str(ref.within) } : null,
    choices: readChoices(o.choices),
    once: o.once === true,
    sortable: typeof o.sortable === "boolean" ? o.sortable : null,
  };
}

export function readField(x: unknown, table?: string): CustomField {
  const o = obj(x);
  const name = need(o, "custom field", "name");
  const t = str(o.table) ?? table ?? "";
  return {
    id: str(o.id) ?? `${t}.${name}`,
    table: t,
    name,
    label: str(o.label) ?? name,
    type: str(o.type) ?? "text",
    choices: Array.isArray(o.choices) ? strings(o.choices) : null,
    required: o.required === true,
    values: typeof o.values === "number" ? o.values : null,
    version: typeof o.version === "number" || typeof o.version === "string" ? o.version : null,
  };
}

/** Protected rows as a list of ids, a list of `{id, reason}`, or a map of id to reason. */
function readProtected(x: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(x)) {
    for (const p of x) {
      if (typeof p === "string" || typeof p === "number") out[String(p)] = DEFAULT_PROTECTED_REASON;
      else {
        const id = str(obj(p).id);
        if (id) out[id] = str(obj(p).reason) ?? DEFAULT_PROTECTED_REASON;
      }
    }
  } else if (x && typeof x === "object") {
    for (const [id, why] of Object.entries(x as Obj)) out[id] = str(why) ?? DEFAULT_PROTECTED_REASON;
  }
  return out;
}

/** Allowed operations as a list of names or a map of name to yes/no. */
function readOps(x: unknown): string[] {
  if (Array.isArray(x)) return strings(x);
  if (x && typeof x === "object") return Object.entries(x as Obj).filter(([, v]) => v === true).map(([k]) => k);
  return [];
}

export function readTable(x: unknown): EditorTable {
  const o = obj(x);
  const name = need(o, "table", "name");
  if (!Array.isArray(o.columns)) throw new Error(`the table ${name} has no columns list`);
  return {
    name,
    label: str(o.label) ?? name,
    refColumn: str(o.ref_column) ?? str(o.id_column) ?? "id",
    versioned: o.versioned === true,
    retirable: o.retirable === true,
    group: str(o.group),
    columns: o.columns.map(readColumn),
    fields: Array.isArray(o.fields) ? o.fields.map((f) => readField(f, name)) : [],
    protectedRows: readProtected(o.protected),
    ops: readOps(o.operations ?? o.ops),
  };
}

export function readTables(body: unknown): EditorTable[] {
  return rows(body, "tables").map(readTable);
}

export function readRow(x: unknown, table?: EditorTable): EditorRow {
  const o = obj(x);
  const id = need(o, "row", "id");
  const attributes = obj(o.attributes);
  const own = o.protected;
  const protectedReason =
    typeof own === "string" && own ? own : own === true ? DEFAULT_PROTECTED_REASON : (table?.protectedRows[id] ?? null);
  const version = typeof o.version === "number" || typeof o.version === "string" ? o.version : null;
  const ref = str(o[table?.refColumn ?? "ref"]) ?? str(o.ref) ?? id;
  return { id, version, retiredAt: str(o.retired_at), protectedReason, values: o, attributes, ref };
}

/** A write's answer: `{row}`. */
export function readRowAnswer(body: unknown, table?: EditorTable): EditorRow | null {
  const r = obj(body).row;
  return r && typeof r === "object" ? readRow(r, table) : null;
}

export function readRowPage(body: unknown, table?: EditorTable): RowPage {
  const b = obj(body);
  return { rows: rows(body, "rows").map((r) => readRow(r, table)), total: typeof b.total === "number" ? b.total : null, offset: typeof b.offset === "number" ? b.offset : 0 };
}

/** A row's history, oldest first: `{history: [{at, actor: {sub, email, kind}, action, reason, before, after}]}`. */
export function readHistory(body: unknown): HistoryEntry[] {
  return rows(body, "history").map((x) => {
    const o = obj(x);
    const before = o.before && typeof o.before === "object" ? (o.before as Obj) : null;
    const after = o.after && typeof o.after === "object" ? (o.after as Obj) : null;
    const who = obj(o.actor);
    return { at: str(o.at), who: str(who.email) ?? actor(o.actor), action: str(o.action), before, after, reason: str(o.reason) };
  });
}

/** An import's answer: `{applied, summary, rows: [{line, op, id, ref, changes: {<column>: [before, after]}, error}]}`. */
export function readImport(body: unknown): ImportResult {
  const b = obj(body);
  return {
    applied: bool(b.applied),
    lines: rows(body, "rows").map((x) => {
      const o = obj(x);
      const changes = Object.entries(obj(o.changes)).map(([column, v]) => (Array.isArray(v) ? { column, before: v[0], after: v[1] } : { column, before: null, after: v }));
      const errs = Array.isArray(o.errors) ? strings(o.errors) : str(o.error) ? [String(o.error)] : [];
      return { line: typeof o.line === "number" ? o.line : null, op: str(o.op) ?? (errs.length ? "error" : "unchanged"), id: str(o.id) ?? str(o.ref), changes, errors: errs };
    }),
  };
}

/** The per-row diff a refused apply carries (400 with the dry run's body), or null. */
export function importOf(r: Read<unknown>): ImportResult | null {
  if (r.state !== "error" || !Array.isArray(obj(r.body).rows)) return null;
  try {
    return readImport(r.body);
  } catch {
    return null;
  }
}

/** The reference counts of a refused delete, or null when the refusal is not about references. */
export function referencesOf(r: Read<unknown>): References | null {
  if (r.state !== "error" || r.status !== 409) return null;
  const refs = obj(obj(r.body).references);
  const out: References = {};
  for (const [k, v] of Object.entries(refs)) if (typeof v === "number") out[k] = v;
  return Object.keys(out).length ? out : null;
}

/** A 409 because another writer changed the row first (`"code": "stale"`); other 409s (a cycle, the last admin, a reissue refused) are not. */
export function isStale(r: Read<unknown>): boolean {
  return r.state === "error" && r.status === 409 && obj(r.body).code === "stale";
}

/** The column a refusal names (`{"error", "field"}`), when it names one. */
export function fieldOf(r: Read<unknown>): string | null {
  return r.state === "error" ? str(obj(r.body).field) : null;
}

/** The service's own sentence of a failed write, without the address the console adds for screens. */
export function sentenceOf(r: Read<unknown>): string {
  if (r.state === "ok") return "";
  if (r.state === "unavailable") return unavailableText(r);
  return str(obj(r.body).error) ?? r.message;
}

export interface RowQuery {
  /** 1-500. */
  limit?: number;
  offset?: number;
  sort?: { column: string; dir: "asc" | "desc" } | null;
  /** Column (or `field.<name>` for a custom field) to the text it must contain. */
  filters?: Record<string, string>;
  q?: string;
  /** Include retired rows. */
  retired?: boolean;
}

/** The rows door's query: `limit`, `offset`, `sort` (`name` or `-name`), `q`, `retired=true`, `<column>=v` and `field.<name>=v`. */
export function rowsQuery(q: RowQuery): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (q.limit) out.limit = q.limit;
  if (q.offset) out.offset = q.offset;
  if (q.sort) out.sort = q.sort.dir === "desc" ? `-${q.sort.column}` : q.sort.column;
  if (q.q?.trim()) out.q = q.q.trim();
  if (q.retired) out.retired = "true";
  for (const [k, v] of Object.entries(q.filters ?? {})) if (v.trim()) out[k] = v.trim();
  return out;
}

/** A row write: `{values: {<column>: v, attributes?: {...}}, version?, reason?}`. */
export function rowBody(change: { values?: Record<string, unknown>; attributes?: Record<string, unknown>; version?: string | number | null; reason?: string }): Record<string, unknown> {
  const values: Record<string, unknown> = { ...(change.values ?? {}) };
  if (change.attributes && Object.keys(change.attributes).length) values.attributes = change.attributes;
  const body: Record<string, unknown> = { values };
  if (change.version !== undefined && change.version !== null) body.version = change.version;
  if (change.reason?.trim()) body.reason = change.reason.trim();
  return body;
}

const answered = (b: unknown) => obj(b);

export const readEditorTables = () => call("tables", readTables);
export const readRows = (table: EditorTable, q: RowQuery) => call("rows", (b) => readRowPage(b, table), { params: { table: table.name }, query: rowsQuery(q) });
export const createRow = (table: string, change: Parameters<typeof rowBody>[0]) => call("rowCreate", answered, { params: { table }, body: rowBody(change) });
/** A changed row; a grant whose scopes changed comes back as a new row (`replaces` names the old one). */
export const changeRow = (table: string, id: string, change: Parameters<typeof rowBody>[0]) => call("rowChange", answered, { params: { table, id }, body: rowBody(change) });
export const deleteRow = (table: string, id: string, opts: { version?: string | number | null; reason?: string; retire?: boolean }) =>
  call("rowDelete", answered, {
    params: { table, id },
    query: { version: opts.version ?? undefined, reason: opts.reason?.trim() || undefined, retire: opts.retire ? "true" : undefined },
  });
/** Rows the whole-table views read at most (20 pages of 500): a tree or a matrix drawn from part of a table would show false gaps. */
export const ALL_ROWS_CAP = 10_000;

/**
 * Every row of a table, page by page, for views that need the whole table (the scope tree, the role × action matrix,
 * reference labels). `complete` is false when the table holds more than `ALL_ROWS_CAP` rows; the view then says so.
 */
export async function readAllRows(table: EditorTable, q: Pick<RowQuery, "retired"> = {}): Promise<Read<{ rows: EditorRow[]; total: number | null; complete: boolean }>> {
  const rowsSoFar: EditorRow[] = [];
  let total: number | null = null;
  for (;;) {
    const r = await readRows(table, { ...q, limit: 500, offset: rowsSoFar.length });
    if (r.state !== "ok") return r;
    rowsSoFar.push(...r.data.rows);
    total = r.data.total;
    const more = r.data.rows.length > 0 && (total === null ? r.data.rows.length === 500 : rowsSoFar.length < total);
    if (!more) return { state: "ok", data: { rows: rowsSoFar, total, complete: true } };
    if (rowsSoFar.length >= ALL_ROWS_CAP) return { state: "ok", data: { rows: rowsSoFar, total, complete: false } };
  }
}

export const readRowHistory = (table: string, id: string) => call("rowHistory", readHistory, { params: { table, id } });
export const readFields = () => call("fields", (b) => rows(b, "fields").map((f) => readField(f)));
export const createField = (body: { table: string; name: string; label?: string; type: string; choices?: string[]; required: boolean; reason?: string }) => call("fieldCreate", answered, { body });
/** Change a field's label, choices or required flag (its name and type are fixed). */
export const changeField = (id: string, patch: { label?: string; choices?: string[]; required?: boolean; version?: number | string | null; reason?: string }) => {
  const body: Record<string, unknown> = {};
  if (patch.label !== undefined) body.label = patch.label;
  if (patch.choices !== undefined) body.choices = patch.choices;
  if (patch.required !== undefined) body.required = patch.required;
  if (patch.version !== undefined && patch.version !== null) body.version = patch.version;
  if (patch.reason?.trim()) body.reason = patch.reason.trim();
  return call("fieldChange", (b) => readField(b), { params: { id }, body });
};
export const deleteField = (id: string, opts: { dropValues?: boolean; reason?: string }) =>
  call("fieldDelete", answered, { params: { id }, query: { drop_values: opts.dropValues ? "true" : undefined, reason: opts.reason?.trim() || undefined } });
/** Send a CSV for a dry run (`dryRun`) or to apply it all at once. A refused apply keeps its per-row diff in `body`. */
export async function importRows(table: string, csv: string, opts: { dryRun: boolean; reason?: string }): Promise<Read<ImportResult>> {
  const door = AUTHZ.tableImport;
  const sent = await sendRaw(door, doorUrl(door, { table }, { dry_run: opts.dryRun ? "true" : "false", reason: opts.reason?.trim() || undefined }), csv);
  if (!("res" in sent)) return sent;
  try {
    return { state: "ok", data: readImport(await sent.res.json()) };
  } catch (e) {
    return { state: "error", status: sent.res.status, message: `${door.method} ${door.path} answered in a shape the console cannot read: ${(e as Error).message}` };
  }
}

/** Fetch a table's CSV. A refusal is read as any other answer, so a failed export never downloads an error page. */
export async function exportRows(table: string, q: Pick<RowQuery, "filters" | "q" | "retired" | "sort"> = {}): Promise<Read<Blob>> {
  const door = AUTHZ.tableExport;
  const sent = await sendRaw(door, doorUrl(door, { table }, rowsQuery(q)));
  return "res" in sent ? { state: "ok", data: await sent.res.blob() } : sent;
}

/* ═══════════════════ knowledge's console doors (api/knowledge.md §9.2, §9.6, §9.8) ═══════════════════ */

/**
 * Send a write to a door outside the access set (`template` names it for messages; `url` is the filled address) through the
 * same path and rule as `call`: not served reads as unavailable, a refusal as an error carrying the service's sentence.
 */
export async function sendDoor<T>(method: Exclude<Method, "GET">, template: string, url: string, body: unknown, map: (body: unknown) => T): Promise<Read<T>> {
  const door: AuthzDoor = { method, path: template };
  return mapped(door, await send(door, url, body), map);
}

const txt = (v: unknown): string => (typeof v === "string" ? v : "");
const who = (v: unknown): { email: string; name: string } | null => {
  if (!v || typeof v !== "object") return null;
  const o = v as Obj;
  const email = txt(o.email);
  return email ? { email, name: txt(o.name) } : null;
};

export type DatasetVersionState = "draft" | "approved" | "retired";

/** One version of a dataset (`GET /api/datasets/{id}` `versions[]`, §9.8). `accountable` is the owner named at upload, not the uploader. */
export interface DatasetVersion {
  version: number;
  sha256: string;
  accountable: string;
  state: DatasetVersionState | string;
  sizeBytes: number | null;
  fileName: string;
  uploadedBy: { email: string; name: string } | null;
  uploadedAt: string | null;
  /** The approver; "migration 0203" for a dataset on record before versions were kept. */
  approvedBy: { email: string; name: string } | null;
  approvedAt: string | null;
  note: string;
}

/** A dataset's versions, grants (`*` = any workload) and latest approved version, from the dataset's own answer. */
export interface DatasetHistory {
  versions: DatasetVersion[];
  grants: string[];
  latestApproved: number | null;
}

export function readDatasetVersion(x: unknown): DatasetVersion {
  const o = (x ?? {}) as Obj;
  if (typeof o.version !== "number") throw new Error("a version without its number");
  return {
    version: o.version,
    sha256: txt(o.sha256),
    accountable: txt(o.accountable),
    state: txt(o.state),
    sizeBytes: typeof o.size_bytes === "number" ? o.size_bytes : null,
    fileName: txt(o.file_name),
    uploadedBy: who(o.uploaded_by),
    uploadedAt: txt(o.uploaded_at) || null,
    approvedBy: who(o.approved_by),
    approvedAt: txt(o.approved_at) || null,
    note: txt(o.note),
  };
}

/**
 * The history part of `GET /api/datasets/{id}`; null when the answer carries no `versions` list (a service from before §9.8,
 * which the page then says), never an empty history.
 */
export function datasetHistoryOf(body: unknown): DatasetHistory | null {
  const o = (body ?? {}) as Obj;
  if (!Array.isArray(o.versions)) return null;
  return {
    versions: o.versions.map(readDatasetVersion).sort((a, b) => b.version - a.version),
    grants: Array.isArray(o.grants) ? o.grants.filter((g): g is string => typeof g === "string") : [],
    latestApproved: typeof o.latest_approved === "number" ? o.latest_approved : null,
  };
}

/** `POST /api/datasets/{id}/versions/{v}/approve` (permission approve): the version as approved, or the service's refusal. */
export const approveDatasetVersion = (id: string, version: number, note = "") =>
  sendDoor("POST", "/api/datasets/{id}/versions/{v}/approve", `/api/datasets/${encodeURIComponent(id)}/versions/${version}/approve`, note ? { note } : {}, readDatasetVersion);

/** A knowledge domain (§9.2): stores grouped under an accountable owner and the use cases they serve. */
export interface KnowledgeDomain {
  id: string;
  name: string;
  owner: string;
  useCases: string[];
  stores: string[];
  workloads: string[];
  updatedBy: string;
  updatedAt: string | null;
}

export function readDomain(x: unknown): KnowledgeDomain {
  const o = (x ?? {}) as Obj;
  const id = need(o, "a domain", "id");
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);
  return { id, name: txt(o.name), owner: txt(o.owner), useCases: strs(o.use_cases), stores: strs(o.stores), workloads: strs(o.workloads), updatedBy: txt(o.updated_by), updatedAt: txt(o.updated_at) || null };
}

/** `GET /api/knowledge/domains` (view, scoped). */
export const readDomains = () =>
  readDoor("/api/knowledge/domains", "/api/knowledge/domains", (b) => {
    const v = (b ?? {}) as { domains?: unknown };
    if (!Array.isArray(v.domains)) throw new Error("no domains list");
    return v.domains.map(readDomain);
  });

/** The body `PUT /api/knowledge/domains/{id}` takes: name, accountable owner and the use cases served. */
export function domainBody(d: { name: string; owner: string; useCases: string[] }): { name: string; owner: string; use_cases: string[] } {
  return { name: d.name.trim(), owner: d.owner.trim(), use_cases: d.useCases.map((u) => u.trim()).filter(Boolean) };
}

/** `PUT /api/knowledge/domains/{id}` (configure): create or change a domain. */
export const putDomain = (id: string, d: { name: string; owner: string; useCases: string[] }) =>
  sendDoor("PUT", "/api/knowledge/domains/{domain_id}", `/api/knowledge/domains/${encodeURIComponent(id)}`, domainBody(d), readDomain);

/** `PUT /api/knowledge/stores/{id}/domain` (configure): put a store in a domain, or in none (null). */
export const putStoreDomain = (store: string, domain: string | null) =>
  sendDoor("PUT", "/api/knowledge/stores/{store_id}/domain", `/api/knowledge/stores/${encodeURIComponent(store)}/domain`, { domain }, (b) => {
    const o = (b ?? {}) as Obj;
    return { store: need(o, "the store's domain", "store"), domain: typeof o.domain === "string" ? o.domain : null };
  });

/** A workload's search (§9.6); the workload is an `agent` or an `application` (CONTRACTS §2.14). */
export interface WorkloadSearch {
  id: string;
  at: string | null;
  workload: { kind: string; id: string };
  outcome: string;
  code: string;
  returned: number | null;
  withheld: number | null;
  stores: string[];
}

export interface SearchPassage {
  rank: number;
  passage: string;
  store: string;
  source: string;
  document: string;
  version: number | null;
  section: string;
}

export function readWorkloadSearch(x: unknown): WorkloadSearch {
  const o = (x ?? {}) as Obj;
  const w = (o.workload ?? {}) as Obj;
  return {
    id: need(o, "a search", "id"),
    at: txt(o.at) || null,
    workload: { kind: txt(w.kind), id: txt(w.id) },
    outcome: txt(o.outcome),
    code: txt(o.code),
    returned: typeof o.returned === "number" ? o.returned : null,
    withheld: typeof o.withheld === "number" ? o.withheld : null,
    stores: Array.isArray(o.stores) ? o.stores.filter((s): s is string => typeof s === "string") : [],
  };
}

/** `GET /api/knowledge/searches?workload=&limit=` (view, scoped): newest first; every visible workload's when `workload` is "". */
export const readWorkloadSearches = (workload = "", limit = 50) =>
  readDoor("/api/knowledge/searches", doorUrl({ method: "GET", path: "/api/knowledge/searches" }, {}, { workload, limit }), (b) => {
    const v = (b ?? {}) as { searches?: unknown; scoped?: unknown };
    if (!Array.isArray(v.searches)) throw new Error("no searches list");
    return { searches: v.searches.map(readWorkloadSearch), scoped: v.scoped === true };
  });

/** `GET /api/knowledge/searches/{id}`: the search and the passages it handed over, in rank order. */
export const readWorkloadSearchById = (id: string) =>
  readDoor("/api/knowledge/searches/{search_id}", `/api/knowledge/searches/${encodeURIComponent(id)}`, (b) => {
    const v = (b ?? {}) as { search?: unknown; passages?: unknown };
    if (!Array.isArray(v.passages)) throw new Error("no passages list");
    return {
      search: readWorkloadSearch(v.search),
      passages: v.passages.map((p): SearchPassage => {
        const o = (p ?? {}) as Obj;
        return { rank: typeof o.rank === "number" ? o.rank : 0, passage: String(o.passage ?? ""), store: txt(o.store), source: txt(o.source), document: txt(o.document), version: typeof o.version === "number" ? o.version : null, section: txt(o.section) };
      }),
    };
  });
