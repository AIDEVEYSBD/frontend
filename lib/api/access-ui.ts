/**
 * Identity and access administration: the authorization service's doors (board `api/authz.md` section 3).
 *
 * Saros owns its users (matched to an Entra object id or an IAP subject at sign-in), the apps it authorizes
 * (`saros` itself and each registered use-case app), each app's actions and roles, a tree of business scopes, and grants of a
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
 * not take METHOD"), since a door is a method and a path. FastAPI's bare `{"detail": "Not Found"}` is also not served
 * (console-ia §4, the shell's `servesNothing`); a 404 with any other sentence is a real refusal. An
 * answer with none of Saros's error shape reads "Refused before reaching Saros (status N)". A record-level 404, a 403
 * and every other failure read as `error` with the service's own sentence.
 */

import type { VersionView } from "@/lib/versions";
import type { AgentSummary } from "@/lib/api/l2";
import { ApiError, errorFor, getBlob, getJson, isAbort, sendJson, sendText, type Download } from "./http";
import { plainPermission } from "./shell";
import { evidencePackOf, healthOf, type EvidencePack, type EvidenceQuery, type PlatformHealth } from "./assurance";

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
  peopleAdd: { method: "POST", path: "/api/authz/people" },
  personExtend: { method: "POST", path: "/api/authz/people/{id}/extend" },
  personOff: { method: "DELETE", path: "/api/authz/people/{id}" },
  userSignOut: { method: "POST", path: "/api/authz/users/{id}/sign-out" },
  preview: { method: "POST", path: "/api/authz/preview" },
  machines: { method: "GET", path: "/api/authz/machines" },
  apps: { method: "GET", path: "/api/authz/apps" },
  appCreate: { method: "POST", path: "/api/authz/apps" },
  appSetup: { method: "POST", path: "/api/authz/apps/setup" },
  app: { method: "GET", path: "/api/authz/apps/{app}" },
  appChange: { method: "PATCH", path: "/api/authz/apps/{app}" },
  appRemove: { method: "DELETE", path: "/api/authz/apps/{app}" },
  actionCreate: { method: "POST", path: "/api/authz/apps/{app}/actions" },
  actionChange: { method: "PATCH", path: "/api/authz/apps/{app}/actions/{action}" },
  actionRemove: { method: "DELETE", path: "/api/authz/apps/{app}/actions/{action}" },
  rolePatch: { method: "PATCH", path: "/api/authz/apps/{app}/roles/{role}" },
  roleRemove: { method: "DELETE", path: "/api/authz/apps/{app}/roles/{role}" },
  roleCreate: { method: "POST", path: "/api/authz/apps/{app}/roles" },
  roleChange: { method: "PUT", path: "/api/authz/apps/{app}/roles/{role}" },
  clientBind: { method: "POST", path: "/api/authz/apps/{app}/clients" },
  clientUnbind: { method: "DELETE", path: "/api/authz/apps/{app}/clients/{machine_id}" },
  scopeTypes: { method: "GET", path: "/api/authz/scope-types" },
  scopeTypeCreate: { method: "POST", path: "/api/authz/scope-types" },
  scopeTypeChange: { method: "PATCH", path: "/api/authz/scope-types/{type}" },
  scopeTypeRemove: { method: "DELETE", path: "/api/authz/scope-types/{type}" },
  scopes: { method: "GET", path: "/api/authz/scopes" },
  scopeCreate: { method: "POST", path: "/api/authz/scopes" },
  scopeChange: { method: "PATCH", path: "/api/authz/scopes/{value}" },
  scopeSetup: { method: "POST", path: "/api/authz/scopes/setup" },
  scopeRemove: { method: "DELETE", path: "/api/authz/scopes/{value}" },
  resourceScopes: { method: "GET", path: "/api/authz/resources/{kind}/{id}/scopes" },
  resourceScopesSet: { method: "PUT", path: "/api/authz/resources/{kind}/{id}/scopes" },
  sessionLimits: { method: "GET", path: "/api/authz/session-limits" },
  sessionLimitsEnding: { method: "GET", path: "/api/authz/session-limits/ending" },
  sessionLimitsSet: { method: "PUT", path: "/api/authz/session-limits" },
  grants: { method: "GET", path: "/api/authz/grants" },
  grantCreate: { method: "POST", path: "/api/authz/grants" },
  grantChange: { method: "PATCH", path: "/api/authz/grants/{id}" },
  accessRemoveAll: { method: "POST", path: "/api/authz/principals/{ref}/remove-access" },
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
  /* The access and SSO workbook (authz/workbook.py): a preview keeps nothing; an import waits for one second administrator. */
  workbookPreview: { method: "POST", path: "/api/authz/workbook/preview" },
  workbookImport: { method: "POST", path: "/api/authz/workbook" },
  workbookTemplate: { method: "GET", path: "/api/authz/workbook/template" },
  fields: { method: "GET", path: "/api/authz/fields" },
  fieldCreate: { method: "POST", path: "/api/authz/fields" },
  fieldChange: { method: "PATCH", path: "/api/authz/fields/{id}" },
  fieldDelete: { method: "DELETE", path: "/api/authz/fields/{id}" },
  /* Where people's roles come from (authz/role_source.py): the deployment's role source, and one person's Google Cloud IAM roles. */
  roleSource: { method: "GET", path: "/api/authz/role-source" },
  userRoleSource: { method: "GET", path: "/api/authz/users/{id}/role-source" },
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
 * `GET /api/agents?id=` (native `agents.py`, unmounted at I-05): one saved agent's spec document, which the run launcher
 * (`/runs?agent=`) loads before it can offer Run. On the router's 404 the launcher says not available, never "could not load".
 */
export function readAgentDocument(agent: string): Promise<Read<Record<string, unknown>>> {
  return readDoor("/api/agents?id={agent}", `/api/agents?id=${encodeURIComponent(agent)}`, (b) => {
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
 * A CSV upload or a file download through the shell's client (`sendText`, `getBlob`), with its failure classified as every
 * other door's. An abort is rethrown, never shown.
 */
async function sendFile<T>(door: AuthzDoor, url: string, send: () => Promise<T>): Promise<Read<T>> {
  try {
    return { state: "ok", data: await send() };
  } catch (e) {
    if (isAbort(e)) throw e;
    if (e instanceof ApiError) return failedOf(e, door);
    throw e;
  }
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
  /** When they last signed in and were turned away for holding no role (the last 30 days). */
  turnedAwayAt?: string | null;
  /** How and when the person last signed in (contract 16 section 11.17); null when the service does not say. */
  signIn: { path: string | null; lastAt: string | null } | null;
  /** Added by email and not signed in yet: the address, who added them and when; null for anyone else. */
  /** They were added by email and have not signed in on it. `expired`: the address no longer finds them, nor does their access apply. */
  invite?: { email: string; addedBy: string; addedAt: string | null; expiresAt: string | null; expired: boolean } | null;
  /** `attributes.entra`: what the directory sync mapped from Entra; read-only here (the sync is its only writer). */
  entra?: Record<string, unknown> | null;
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
  /** Retired: kept where it is used, given to no new role. */
  retired?: boolean;
  /** Only a key or a service may hold it, never a person. */
  machineOnly?: boolean;
  /** Only a person may hold it: a machine given a role with it gets the rest of the role. */
  peopleOnly?: boolean;
}

export interface Role {
  name: string;
  label: string | null;
  builtIn: boolean;
  actions: string[];
  /** Retired: whoever holds it keeps it; nobody new is given it. */
  retired?: boolean;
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
  /** Retired: nobody signs in to it through Saros, and no new access is given. */
  retired?: boolean;
  /** Who its sign-in tells people to ask for access, when it names one. */
  owner?: string | null;
}

export interface AppDetail extends App {
  clients: Machine[] | null;
}

export interface ScopeType {
  name: string;
  label: string | null;
  retired?: boolean;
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
  /** A person who can do nothing now, whatever they hold: `disabled` or `held out`. Absent for everyone else. */
  out?: string;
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
  /** The caller that asked: an app's SSO client (`machine:sso_client:<id>`), its check key, or the person themselves. */
  caller: string | null;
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
  /** The access that allows it. */
  because?: Grant[];
  /** Access they hold in the app that does not reach this. */
  holds?: Grant[];
  /** Why nothing is allowed whatever they hold (disabled, held out); null otherwise. */
  blocked?: string | null;
  /** Facts beside access worth knowing here (a place on the app's team); never the reason for the answer. */
  beside?: string[];
}

/** What one principal gains or loses in one app (authz/effect.py), each action with where. */
export interface EffectRow {
  principal: Principal;
  app: string;
  appLabel: string;
  gains: EffectAct[];
  loses: EffectAct[];
}
export interface EffectAct {
  action: string;
  means: string;
  where: string[];
}
export type EffectCount = { people: number; groups: number; machines: number };
/** Who gains and who loses by a change, before it is saved. */
export interface Effect {
  gains: EffectCount;
  loses: EffectCount;
  rows: EffectRow[];
  /** Rows past the ones listed. */
  more: number;
  notes: string[];
  /** False: somebody has too many places to check them all, so more may gain or lose access than is listed. */
  complete?: boolean;
  /** The change applies with nobody to approve it: the only admin there has ever been appoints the second. */
  atOnce?: boolean;
  /** The only admin there is gives it: nobody else could approve it. */
  onlyAdmin?: boolean;
  /** Why it takes two admins, in the service's own sentence; "" when it takes one. */
  why?: string;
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
    turnedAwayAt: str(o.turned_away_at),
    signIn: o.sign_in && typeof o.sign_in === "object" ? { path: str(obj(o.sign_in).path), lastAt: str(obj(o.sign_in).last_at) } : null,
    invite: o.invite && typeof o.invite === "object" ? { email: str(obj(o.invite).email) ?? "", addedBy: str(obj(o.invite).added_by) ?? "", addedAt: str(obj(o.invite).added_at), expiresAt: str(obj(o.invite).expires_at), expired: obj(o.invite).expired === true } : null,
    entra: entraOf(o.attributes),
  };
}

/** The directory's attributes on a user row (`attributes.entra`), or null when the sync has written none. */
export function entraOf(attributes: unknown): Record<string, unknown> | null {
  const e = attributes && typeof attributes === "object" ? (attributes as Obj).entra : null;
  return e && typeof e === "object" && !Array.isArray(e) && Object.keys(e).length ? (e as Record<string, unknown>) : null;
}

/** `department: Claims · job_title: Analyst`: the directory's attributes on one line. */
export function entraText(e: unknown): string {
  if (!e || typeof e !== "object" || Array.isArray(e)) return "";
  return Object.entries(e as Obj)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
    .join(" · ");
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
  return { name: need(o, "action", "name"), means: str(o.means), retired: Boolean(o.retired_at), machineOnly: o.machine_only === true, peopleOnly: o.people_only === true };
}

function readRole(x: unknown): Role {
  const o = obj(x);
  return { name: need(o, "role", "name"), label: str(o.label), builtIn: o.built_in === true, actions: strings(o.actions), retired: Boolean(o.retired_at) };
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
    ...(str(o.owner) ? { owner: str(o.owner) } : {}),
    workloadId: str(o.workload_id),
    builtIn: o.built_in === true,
    actions: list(o.actions, readAction),
    roles: list(o.roles, readRole),
    scopes: list(o.scopes, readScopeValue),
    retired: Boolean(o.retired_at),
  };
}

export function readAppDetail(x: unknown): AppDetail {
  return { ...readApp(x), clients: list(obj(x).clients, readMachine) };
}

function readPrincipal(x: unknown): Principal {
  const o = obj(x);
  const id = need(o, "principal", "id");
  return { kind: str(o.kind) ?? "user", id, label: str(o.label) ?? id, ...(str(o.out) ? { out: str(o.out) as string } : {}) };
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

/** Whether an access change waits for a second admin; else it is in place already. */
export const waitsOf = (body: unknown): boolean => obj(body).waiting === true || pendingOf(body) !== null;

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
    caller: str(o.caller),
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
  return { allowed: bool(o.allowed), reason: str(o.reason), grants: Array.isArray(o.grants) ? o.grants.map((g) => (typeof g === "string" ? g : (str(obj(g).id) ?? ""))).filter(Boolean) : [],
    because: list(o.because, readGrant) ?? [], holds: list(o.holds, readGrant) ?? [], blocked: str(o.blocked), beside: strings(o.beside) };
}

export function readEffect(body: unknown): Effect {
  const o = obj(body);
  const count = (x: unknown): EffectCount => ({ people: Number(obj(x).people ?? 0), groups: Number(obj(x).groups ?? 0), machines: Number(obj(x).machines ?? 0) });
  const acts = (x: unknown): EffectAct[] => (list(x, (a) => ({ action: need(obj(a), "changed action", "action"), means: str(obj(a).means) ?? "", where: strings(obj(a).where) })) ?? []);
  if (!o.counts) throw new Error("no counts in the answer");
  return {
    gains: count(obj(o.counts).gains),
    loses: count(obj(o.counts).loses),
    rows: rows(body, "rows").map((x) => ({ principal: readPrincipal(obj(x).principal), app: need(obj(x), "effect row", "app"), appLabel: str(obj(x).app_label) ?? "", gains: acts(obj(x).gains), loses: acts(obj(x).loses) })),
    more: Number(o.more ?? 0),
    notes: strings(o.notes),
    complete: o.complete !== false,
    atOnce: o.at_once === true,
    onlyAdmin: o.only_admin === true,
    why: str(o.why) ?? "",
  };
}

/* ═══════════════════ reads ═══════════════════ */

/**
 * Every page of a list, in order: `more` says whether another follows what has been read. A page that fails fails the whole read, since a
 * list cut without saying so misleads (a platform admin shown with "No access"). Rows are kept once each: a row added meanwhile shifts pages.
 */
async function everyPage<T extends { id: string }>(page: (offset: number) => Promise<Read<{ rows: T[]; more: (read: number) => boolean }>>): Promise<Read<T[]>> {
  const got = new Map<string, T>();
  for (let read = 0; ; ) {
    const r = await page(read);
    if (r.state !== "ok") return r;
    r.data.rows.forEach((x) => got.set(x.id, x));
    read += r.data.rows.length;
    if (!r.data.rows.length || !r.data.more(read)) return { state: "ok", data: [...got.values()] };
  }
}
/** The most people one page holds (authz `LIST_MOST`). */
const USERS_PAGE = 500;
/** Everybody the question matches; with `limit`, only the first so many. */
export const readUsers = ({ limit, ...query }: { q?: string; state?: string; limit?: number } = {}) =>
  everyPage<User>((offset) => call("users", (b) => { const got = rows(b, "users").map(readUser); return { rows: got, more: () => !limit && got.length === USERS_PAGE }; }, { query: { limit: limit ?? USERS_PAGE, ...query, offset: offset || undefined } }));
export const readUserById = (id: string) => call("user", readUserDetail, { params: { id } });
export const readMachines = () => call("machines", (b) => rows(b, "machines").map(readMachine));
export const readApps = () => call("apps", (b) => rows(b, "apps").map(readApp));
export const readAppByName = (app: string) => call("app", readAppDetail, { params: { app } });
/** The standings `GET /api/authz/grants?state=` filters by (authz `admin.list_grants`); the service defaults to `live`. */
export type GrantFilter = "live" | "pending" | "expired" | "revoked" | "all";
export const readGrants = (query: { app?: string; principal?: string; role?: string; state?: GrantFilter; review?: string; /** "true": only access with no scope, which applies everywhere. */ everywhere?: "true" | "false" } = {}) =>
  everyPage<Grant>((offset) => call("grants", (b) => ({ rows: rows(b, "grants").map(readGrant), more: (read) => read < Number(obj(b).total ?? 0) }), { query: { ...query, offset: offset || undefined } }));
export const readPendingReviews = (withinDays = 30) => call("reviews", readReviews, { query: { within_days: withinDays } });
export const readDecisions = (query: { principal?: string; app?: string; action?: string; allowed?: string; via?: string; before?: string; limit?: number } = {}) =>
  call("decisions", readDecisionPage, { query });
export const readMyAccess = () => call("me", readMe);
/**
 * Why the service would decide as it would (authz `GET /api/authz/explain`): `principal` is "user:<id>", `scope` a scope
 * reference ("region:EU") and `resource` "<kind>:<id>"; ask with scope or resource, not both (the service says so).
 */
export const explain = (query: { principal: string; app: string; action: string; scope?: string; resource?: string; /** One record's places, "region:EU,domain:DLP". */ tags?: string }) => call("explain", readExplained, { query });
export const readResourceScopes = (kind: string, id: string) => call("resourceScopes", (b) => rows(b, "scopes").map(readScopeValue), { params: { kind, id } });

/** Scope types and values are two doors; one not served makes the whole tree not available (a tree without its types would mislead). */
export async function readScopeTree(): Promise<Read<Scopes>> {
  const [t, v] = await Promise.all([call("scopeTypes", (b) => rows(b, "types").map((x): ScopeType => ({ name: need(obj(x), "scope type", "name"), label: str(obj(x).label), retired: Boolean(obj(x).retired_at) }))), call("scopes", (b) => rows(b, "scopes").map(readScopeValue))]);
  if (t.state !== "ok") return t;
  if (v.state !== "ok") return v;
  return { state: "ok", data: { types: t.data, values: v.data } };
}

/* ═══════════════════ changes ═══════════════════ */

const done = (b: unknown) => obj(b);

export type PrincipalRef = { user: string } | { machine: string } | { group: string; label?: string };

/** Where new access applies, always said: "everywhere" (picked, never the absence of a choice) or scope refs (`type:value` or id). */
export type Where = "everywhere" | string[];

/** The choice as the service takes it. An empty list is sent as it is, and the service refuses it: it never means everywhere. */
export const whereBody = (w: Where): { everywhere: true } | { scopes: string[] } => (w === "everywhere" ? { everywhere: true } : { scopes: w });

export interface GrantDraft {
  principal: PrincipalRef;
  app: string;
  role: string;
  where: Where;
  /** The ticket that asked for it, when there is one. */
  granted_via?: string;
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
  const body: Record<string, unknown> = { principal: d.principal, app: d.app, role: d.role, ...(d.granted_via?.trim() ? { granted_via: d.granted_via.trim() } : {}), ...whereBody(d.where) };
  if (d.expires_at) body.expires_at = d.expires_at;
  if (d.review_due_at) body.review_due_at = d.review_due_at;
  if (d.reason?.trim()) body.reason = d.reason.trim();
  return body;
}

export const createGrant = (d: GrantDraft) => call("grantCreate", readGrantWrite, { body: grantBody(d) });
export const changeGrant = (id: string, patch: { expires_at?: string | null; review_due_at?: string | null; review_flag?: boolean; scopes?: string[] }, reason = "") => call("grantChange", readGrantWrite, { params: { id }, body: withReason(patch, reason) });
export const revokeGrant = (id: string, reason: string) => call("grantRevoke", readGrant, { params: { id }, body: { reason } });
/** Everything one person, group or machine holds and waits for; `ref` is "user:<id>", "group:<id>" or "machine:<id>". */
export const removeAllAccess = (ref: string, reason = "") =>
  call("accessRemoveAll", (b) => ({ removed: Number(obj(b).removed ?? 0), stays: strings(obj(b).stays) }), { params: { ref }, body: withReason({}, reason) });
export const reviewGrant = (id: string, outcome: "keep" | "revoke", note: string, nextReviewAt: string | null, reason = "") =>
  call("grantReview", readGrant, { params: { id }, body: withReason(nextReviewAt ? { outcome, note, next_review_at: nextReviewAt } : { outcome, note }, reason) });
/** One change, as the preview takes it: its name in `authz/effect.py CHANGES`, and what the change itself would be sent. */
export type Change = { change: string; app?: string; role?: string; action?: string; type?: string; scope?: string; user?: string; sub?: string; grant?: string; principal?: string; retire?: boolean; body?: Record<string, unknown> };
/** Who gains and who loses by a change, before it is saved; a change that would be refused fails with the sentence saving it would get. */
export const previewChange = (c: Change) => call("preview", readEffect, { body: { ...c } });

/** What became of one address asked to be added. */
export interface Added {
  email: string;
  result: "added" | "exists" | "refused";
  why: string | null;
  userId: string | null;
  /** Of someone on the list already: who the address belongs to, and when they last signed in. */
  name: string | null;
  lastSignIn: string | null;
  /** They were added before and their invite has expired. */
  expired: boolean;
}
export const addPeople = (people: { email: string; name?: string }[], reason = "") =>
  call("peopleAdd", (b): Added[] => rows(b, "people").map((x) => ({ email: str(obj(x).email) ?? "", result: (str(obj(x).result) ?? "refused") as Added["result"], why: str(obj(x).why), userId: str(obj(x).user_id), name: str(obj(x).name), lastSignIn: str(obj(x).last_sign_in_at), expired: obj(x).expired === true })), { body: withReason({ people }, reason) });
const asked = (reason: string, retire = false): Record<string, string> => ({ ...(retire ? { retire: "true" } : {}), ...(reason.trim() ? { reason: reason.trim() } : {}) });
/** An unused invite runs `days` more from now. */
export const extendInvite = (id: string, days: number, reason = "") => call("personExtend", done, { params: { id }, body: withReason({ days }, reason) });
export const takeOffPerson = (id: string, reason = "") => call("personOff", done, { params: { id }, query: asked(reason) });
/** Ends every session Saros keeps for them; `googleSession` says their Google sign-in goes on (behind IAP). */
export const signOutPerson = (id: string, reason = "") => call("userSignOut", (b) => ({ ended: Number(obj(b).sessions_ended ?? 0), googleSession: obj(b).google_session === true }), { params: { id }, query: asked(reason) });
export const changeApp = (app: string, body: { label?: string; retired?: boolean }, reason = "") => call("appChange", done, { params: { app }, body: withReason(body, reason) });
export const removeApp = (app: string, reason = "") => call("appRemove", done, { params: { app }, query: asked(reason) });
export const changeAction = (app: string, action: string, body: { means?: string; retired?: boolean }, reason = "") => call("actionChange", done, { params: { app, action }, body: withReason(body, reason) });
export const removeAction = (app: string, action: string, reason = "") => call("actionRemove", done, { params: { app, action }, query: asked(reason) });
export const patchRole = (app: string, role: string, body: { label?: string; actions?: string[]; retired?: boolean }, reason = "") => call("rolePatch", done, { params: { app, role }, body: withReason(body, reason) });
export const removeRole = (app: string, role: string, reason = "") => call("roleRemove", done, { params: { app, role }, query: asked(reason) });
export const changeScopeType = (type: string, body: { label?: string; retired?: boolean }, reason = "") => call("scopeTypeChange", done, { params: { type }, body: withReason(body, reason) });
export const removeScopeType = (type: string, reason = "") => call("scopeTypeRemove", done, { params: { type }, query: asked(reason) });
/** New types and places together, for one approval. */
export const setUpScopes = (body: { types: { name: string; label?: string }[]; values: { type: string; value: string; label?: string; parent?: string }[] }, reason = "") => call("scopeSetup", done, { body: withReason(body, reason) });
export const removeScope = (value: string, reason = "") => call("scopeRemove", done, { params: { value }, query: asked(reason) });
/** How long a sign-in lasts, in minutes: with nothing done, and in all. `set`: an administrator set it; otherwise it is inherited. */
export interface Limit {
  idle: number;
  max: number;
  set: boolean;
  by: string | null;
  at: string | null;
}
export interface SessionLimits {
  overall: Limit;
  deployment: number;
  idleLeast: number;
  maxLeast: number;
  most: number;
  /** `oidc`: Entra signs people in and Saros keeps the session. `iap`: Google's proxy does, on every request. */
  signIn: string;
  /** Whether sign-ins to apps through Saros are held to these limits on this deployment. */
  /** Which of the two times (`longest`, `idle`) hold for each kind of app sign-in. */
  appsHeld: { oidc: string[]; saml: string[] };
  apps: (Limit & { app: string; label: string })[];
}
const readLimit = (x: unknown): Limit => {
  const o = obj(x);
  if (typeof o.idle_minutes !== "number" || typeof o.max_minutes !== "number") throw new Error("limits without their minutes");
  return { idle: o.idle_minutes, max: o.max_minutes, set: o.set === true, by: str(o.updated_by), at: str(o.updated_at) };
};
export const readSessionLimits = () =>
  call("sessionLimits", (b): SessionLimits => {
    const o = obj(b);
    const n = (k: string) => {
      if (typeof o[k] !== "number") throw new Error(`no ${k}`);
      return o[k] as number;
    };
    return { overall: readLimit(o.overall), deployment: n("deployment_minutes"), idleLeast: n("idle_least"), maxLeast: n("max_least"), most: n("most"), signIn: str(o.sign_in) ?? "", appsHeld: { oidc: strs(obj(o.apps_held).oidc), saml: strs(obj(o.apps_held).saml) }, apps: rows(b, "apps").map((x) => ({ ...readLimit(x), app: need(obj(x), "app limit", "app"), label: str(obj(x).label) ?? "" })) };
  });
export const readSessionsEnding = (idle: number, max: number) => call("sessionLimitsEnding", (b) => Number(obj(b).people ?? 0), { query: { idle_minutes: idle, max_minutes: max } });
export const setSessionLimits = (body: { app?: string; idle_minutes?: number; max_minutes?: number; clear?: true }, reason = "") => call("sessionLimitsSet", done, { body: withReason(body, reason) });
export const createUser = (body: { entra_oid: string; entra_tid?: string; email?: string; name?: string }, reason = "") => call("userCreate", readUser, { body: withReason(body, reason) });
export const changeUser = (id: string, patch: { state?: "active" | "disabled"; name?: string; entra_oid?: string; entra_tid?: string; review_flag?: boolean }, reason = "") => 
  /** `waiting`: part of it (linking a sign-in to someone with access) waits for a second admin. */
  call("userChange", (b): User & { waiting?: true } => ({ ...readUser(b), ...(Array.isArray(obj(b).pending) && (obj(b).pending as unknown[]).length ? { waiting: true as const } : {}) }), { params: { id }, body: withReason(patch, reason) });
export const createApp = (body: { name: string; label?: string; workload_id?: string; /** Take the name of a retired app. */ take_name?: boolean }, reason = "") => call("appCreate", done, { body: withReason(body, reason) });
/** The Add an app wizard's one request (authz/held.py `propose_setup`): the app, its actions and roles and its sign-in client. */
export interface AppSetup {
  name: string;
  label?: string;
  workload_id?: string;
  actions: { name: string; means?: string }[];
  roles: { name: string; label?: string; actions: string[] }[];
  client?: { name: string; kind: "confidential" | "public"; auth_method: string; redirect_uris: string[]; post_logout_redirect_uris?: string[]; backchannel_logout_uri?: string; home_url?: string; request_access?: string; jwks_uri?: string };
  /** Access made in the same approval as the app: a role of this set-up, everywhere or at scopes, under a ticket. */
  grants?: { principal: string; role: string; everywhere?: true; scopes?: string[]; granted_via?: string; expires_at?: string; review_due_at?: string }[];
}

/** What the wizard's last step shows: the request it waits on, and the values the app team configures (the secret, once). */
export interface AppSetupSent {
  requestId: string | null;
  clientId: string | null;
  clientSecret: string | null;
  team: Record<string, string | string[] | null> | null;
  notConfigured: string | null;
  /** The service's own one-line account of what was sent ("... 3 actions, 2 roles, a sign-in client, 4 grants"). */
  summary: string | null;
}

export const setupApp = (body: AppSetup, reason: string) =>
  call("appSetup", (b): AppSetupSent => {
    const o = obj(b);
    const team = o.for_the_app_team && typeof o.for_the_app_team === "object" ? (o.for_the_app_team as Record<string, string | string[] | null>) : null;
    return { requestId: pendingOf(b), clientId: str(o.client_id), clientSecret: str(o.client_secret), team, notConfigured: str(o.not_configured), summary: str(o.summary) };
  }, { body: withReason(body, reason) });
export const createAction = (app: string, body: { name: string; means?: string }, reason = "") => call("actionCreate", done, { params: { app }, body: withReason(body, reason) });
export const createRole = (app: string, body: { name: string; label?: string; actions: string[] }, reason = "") => call("roleCreate", done, { params: { app }, body: withReason(body, reason) });
export const changeRole = (app: string, role: string, body: { label?: string; actions: string[] }, reason = "") => call("roleChange", done, { params: { app, role }, body: withReason(body, reason) });
export const bindClient = (app: string, body: { kind: "api_key" | "service"; ref: string }, reason = "") => call("clientBind", done, { params: { app }, body: withReason(body, reason) });
export const unbindClient = (app: string, machineId: string, reason = "") => call("clientUnbind", done, { params: { app, machine_id: machineId }, query: reason.trim() ? { reason: reason.trim() } : {} });
export const createScopeType = (body: { name: string; label?: string }, reason = "") => call("scopeTypeCreate", done, { body: withReason(body, reason) });
export const createScope = (body: { type: string; value: string; label?: string; parent?: string }, reason = "") => call("scopeCreate", done, { body: withReason(body, reason) });
/** Move (new parent, "" for the top), rename or retire a scope value; waits for a second administrator like every catalogue change. */
export const changeScope = (ref: string, body: { label?: string; parent?: string | null; retired?: boolean }, reason = "") => call("scopeChange", done, { params: { value: ref }, body: withReason(body, reason) });
export const setResourceScopes = (kind: string, id: string, scopes: string[], reason = "") => call("resourceScopesSet", done, { params: { kind, id }, body: withReason({ scopes }, reason) });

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
  /** The second-person request an applied import waits on (authz/held.py); absent when it applied at once. */
  pending?: string | null;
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
    pending: pendingOf(body),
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

/* ═══════════════════ the access and SSO workbook ═══════════════════ */

export interface WorkbookProblem {
  sheet: string;
  line: number | null;
  problem: string;
}

export interface WorkbookResult {
  version: number | null;
  problems: WorkbookProblem[];
  /** Per sheet, how many rows would be (or were) made, moved, retired, left unchanged, not applied. */
  summary: Record<string, Record<string, number>>;
  grants: { rows: number; everywhere: number; sarosRoles: number };
  notApplied: { sheet: string; line: number | null; ref: string; why: string }[];
  /** Each new OIDC client, with its secret: shown once, when the import is sent. */
  clients: { app: string; clientId: string; clientSecret: string | null }[];
  pending: string | null;
  /** Who may approve it, as the service answered (`{you, names}`), read by `saidApprovers`. */
  approvers?: unknown;
  /** Short lines the preview adds (a SAML certificate still to add; people behind IAP). */
  notes: string[];
  /** True when everything in the workbook is already in Saros: nothing was sent. */
  nothing: boolean;
  /** Who gains and who loses by it; null when the service did not say. */
  effect?: Effect | null;
}

export function readWorkbook(body: unknown): WorkbookResult {
  const b = obj(body);
  const g = obj(b.grants);
  const num = (x: unknown) => (typeof x === "number" ? x : 0);
  const summary: Record<string, Record<string, number>> = {};
  for (const [sheet, counts] of Object.entries(obj(b.summary))) {
    summary[sheet] = Object.fromEntries(Object.entries(obj(counts)).map(([k, v]) => [k, num(v)]));
  }
  if (!Array.isArray(b.problems)) throw new Error("no problems list");
  return {
    version: typeof b.version === "number" ? b.version : null,
    problems: b.problems.map((x) => {
      const o = obj(x);
      return { sheet: str(o.sheet) ?? "", line: typeof o.line === "number" ? o.line : null, problem: str(o.problem) ?? "" };
    }),
    summary,
    grants: { rows: num(g.rows), everywhere: num(g.everywhere), sarosRoles: num(g.saros_roles) },
    notApplied: (Array.isArray(b.not_applied) ? b.not_applied : []).map((x) => {
      const o = obj(x);
      return { sheet: str(o.sheet) ?? "", line: typeof o.line === "number" ? o.line : null, ref: str(o.ref) ?? "", why: str(o.why) ?? "" };
    }),
    clients: (Array.isArray(b.clients) ? b.clients : []).map((x) => {
      const o = obj(x);
      return { app: str(o.app) ?? "", clientId: str(o.client_id) ?? "", clientSecret: str(o.client_secret) };
    }),
    pending: pendingOf(body),
    approvers: b.approvers,
    effect: b.effect && typeof b.effect === "object" ? readEffect(b.effect) : null,
    notes: strings(b.notes),
    nothing: b.nothing === true,
  };
}

/** The problems a refused import carries (400 with the preview's body), or null. */
export function workbookOf(r: Read<unknown>): WorkbookResult | null {
  if (r.state !== "error" || !Array.isArray(obj(r.body).problems)) return null;
  try {
    return readWorkbook(r.body);
  } catch {
    return null;
  }
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** `GET /api/authz/workbook/template` (iam): the blank workbook to fill in, under the name the service gives it. */
export function downloadWorkbookTemplate(): Promise<Read<Download>> {
  const door = AUTHZ.workbookTemplate;
  const url = doorUrl(door);
  return sendFile(door, url, () => getBlob(url));
}

/** Preview the workbook (`dryRun`), or send it for a second administrator's approval. */
export async function sendWorkbook(file: Blob, opts: { dryRun: boolean; reason?: string }): Promise<Read<WorkbookResult>> {
  const door = opts.dryRun ? AUTHZ.workbookPreview : AUTHZ.workbookImport;
  const url = doorUrl(door, {}, { reason: opts.reason?.trim() || undefined });
  const sent = await sendFile(door, url, () => sendText("POST", url, file, XLSX));
  return sent.state === "ok" ? mapped(door, { state: "answered", body: sent.data }, readWorkbook) : sent;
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
  const said = str(obj(r.body).error);
  return said ? plainPermission(said) : r.message;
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
  return call("fieldChange", answered, { params: { id }, body });
};
export const deleteField = (id: string, opts: { dropValues?: boolean; reason?: string }) =>
  call("fieldDelete", answered, { params: { id }, query: { drop_values: opts.dropValues ? "true" : undefined, reason: opts.reason?.trim() || undefined } });
/** Send a CSV for a dry run (`dryRun`) or to apply it all at once. A refused apply keeps its per-row diff in `body`. */
export async function importRows(table: string, csv: string, opts: { dryRun: boolean; reason?: string }): Promise<Read<ImportResult>> {
  const door = AUTHZ.tableImport;
  const url = doorUrl(door, { table }, { dry_run: opts.dryRun ? "true" : "false", reason: opts.reason?.trim() || undefined });
  const sent = await sendFile(door, url, () => sendText("POST", url, csv, "text/csv"));
  return sent.state === "ok" ? mapped(door, { state: "answered", body: sent.data }, readImport) : sent;
}

/** Fetch a table's CSV. A refusal is read as any other answer, so a failed export never downloads an error page. */
export async function exportRows(table: string, q: Pick<RowQuery, "filters" | "q" | "retired" | "sort"> = {}): Promise<Read<Blob>> {
  const door = AUTHZ.tableExport;
  const url = doorUrl(door, { table }, rowsQuery(q));
  const sent = await sendFile(door, url, () => getBlob(url));
  return sent.state === "ok" ? { state: "ok", data: sent.data.blob } : sent;
}

/**
 * `GET /api/datasets/{id}/file` (view): the file with the name its Content-Disposition gives, or the refusal in the service's
 * words (a changed file answers 409 `dataset_checksum_mismatch`), never an error page saved as the file.
 */
export function downloadDatasetFile(id: string): Promise<Read<Download>> {
  const door: AuthzDoor = { method: "GET", path: "/api/datasets/{id}/file" };
  const url = `/api/datasets/${encodeURIComponent(id)}/file`;
  return sendFile(door, url, () => getBlob(url));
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
const who = (v: unknown): { sub: string; email: string; name: string } | null => {
  if (!v || typeof v !== "object") return null;
  const o = v as Obj;
  const email = txt(o.email);
  return email ? { sub: txt(o.sub), email, name: txt(o.name) } : null;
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
  /** `sub` is the uploader's sign-in subject, the key the service matches the approver against (empty when not recorded). */
  uploadedBy: { sub: string; email: string; name: string } | null;
  uploadedAt: string | null;
  /** The approver; "migration 0203" for a dataset on record before versions were kept. */
  approvedBy: { sub: string; email: string; name: string } | null;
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

/** `PUT /api/datasets/{id}/grants` (permission configure): the workloads that may read it, `["*"]` for any; answers the grants in force. */
export const putDatasetGrants = (id: string, workloads: string[]) =>
  sendDoor("PUT", "/api/datasets/{id}/grants", `/api/datasets/${encodeURIComponent(id)}/grants`, { workloads }, (b): string[] => {
    const g = (b as { grants?: unknown } | null)?.grants;
    if (!Array.isArray(g)) throw new Error("no grants");
    return g.filter((x): x is string => typeof x === "string");
  });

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

/* ═══════════════════ content withheld from a reader (contracts/16 §8) ═══════════════════ */

const isMarker = (v: unknown): boolean => Boolean(v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && typeof (v as Obj).withheld === "string");

/**
 * A raw answer with every `{"withheld": "needs replay.read"}` marker replaced by "" before a mapper reads it, and whether
 * there was one. The shared mappers write a field with `String(v)`, which turns the marker into "[object Object]"; taking
 * it out first keeps every field text, and the screen says once that content needs the permission.
 */
export function withheldOut<T>(body: T): { body: T; withheld: boolean } {
  let withheld = false;
  const walk = (v: unknown): unknown => {
    if (isMarker(v)) {
      withheld = true;
      return "";
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Obj).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  const out = walk(body) as T;
  return { body: out, withheld };
}

const withQuery = (path: string, q: Record<string, string | number | undefined>): string => {
  const qs = new URLSearchParams(Object.entries(q).filter((e): e is [string, string | number] => e[1] !== undefined && e[1] !== "").map(([k, v]) => [k, String(v)])).toString();
  return qs ? `${path}?${qs}` : path;
};

/** `GET /api/observability/health` (view) as platform health shows it: its figures, and whether a failure's or an alert's content was withheld. */
export async function readShownHealth(q: { hours?: number; dependencies?: boolean } = {}): Promise<{ health: PlatformHealth; withheld: boolean }> {
  const { body, withheld } = withheldOut(await getJson(withQuery("/api/observability/health", { hours: q.hours, dependencies: q.dependencies ? 1 : undefined })));
  return { health: healthOf(body), withheld };
}

/** `GET /api/evidence` (audit.read) as the evidence page shows it: the pack, and whether firings' detail or gate notes were withheld. */
export async function readShownEvidence(q: EvidenceQuery): Promise<{ pack: EvidencePack; withheld: boolean; scoped: boolean }> {
  const { body, withheld } = withheldOut(await getJson(withQuery("/api/evidence", { ...q })));
  return { pack: evidencePackOf(body), withheld, scoped: scopedOf(body) };
}

/* ═══════════════════ lists the service filtered by the reader's scopes (contracts/16 §6) ═══════════════════ */

/** Whether a list answer says it was cut to the reader's scopes (`"scoped": true`); absent or anything else is not. */
export const scopedOf = (body: unknown): boolean => obj(body).scoped === true;

/** `GET /api/knowledge?namespaces=1` (view, scoped): the knowledge stores this person may see, and whether the list was cut. */
export const readVisibleStores = () =>
  readDoor("/api/knowledge?namespaces=1", "/api/knowledge?namespaces=1", (b) => {
    const names = obj(b).namespaces;
    if (!Array.isArray(names)) throw new Error("no namespaces list");
    return { namespaces: names.filter((n): n is string => typeof n === "string"), scoped: scopedOf(b) };
  });

/**
 * What the knowledge page does when the store it opened answers 404 (a store this person may not see reads as missing):
 * "none" when the scoped list is empty ("None you can see."), "switch" to the first store they may see when the opened one
 * is not among them, else "missing" (the 404 is about the store itself).
 */
export function afterMissingStore(list: { namespaces: string[]; scoped: boolean }, opened: string): { state: "none" } | { state: "switch"; to: string } | { state: "missing" } {
  if (list.namespaces.length === 0) return list.scoped ? { state: "none" } : { state: "missing" };
  return list.namespaces.includes(opened) ? { state: "missing" } : { state: "switch", to: list.namespaces[0] };
}

/* ═══════════════════ the audit trail (api/observability.md `GET /api/audit/events`, permission audit.read) ═══════════════════ */

export interface AuditEvent {
  id: number;
  at: string;
  action: string;
  allowed: boolean;
  /** Who acted: their address, else their subject. */
  actor: string;
  subject: string;
  method: string;
  path: string;
  permission: string;
  requestId: string;
  detail: Record<string, unknown>;
  /** What the change replaced and what it left; null when the event records none. */
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
}

export function auditEventOf(v: unknown): AuditEvent {
  const o = obj(v);
  if (typeof o.id !== "number") throw new Error("an audit event without id");
  const a = obj(o.actor);
  const s = obj(o.subject);
  return {
    id: o.id, at: txt(o.at), action: txt(o.action), allowed: o.allowed === true, actor: txt(a.email) || txt(a.sub) || "Not recorded", subject: [txt(s.kind), txt(s.id)].filter(Boolean).join(" "),
    method: txt(o.method), path: txt(o.path), permission: txt(o.permission), requestId: txt(o.request_id), detail: obj(o.detail), before: o.before ? obj(o.before) : null, after: o.after ? obj(o.after) : null,
  };
}

export const readAuditEvents = ({ refused, before }: { refused?: boolean; before?: string }) => {
  const q = new URLSearchParams({ limit: "100", ...(refused ? { allowed: "false" } : {}), ...(before ? { before } : {}) });
  return readDoor("/api/audit/events", `/api/audit/events?${q}`, (b) => {
    const o = obj(b);
    if (!Array.isArray(o.events)) throw new Error("no events");
    return { events: o.events.map(auditEventOf), next: strOrNull(o.next), count: num(o.count) };
  });
};

/* ═══════════════════ the Entra directory sync (api/directory.md, W3-access-ui-36) ═══════════════════ */

/** Who started a sync round: the chore (`"service"`) or a person. */
export type DirectoryActor = "service" | { user_id: string; name: string };

/** One sync round (`Run` in api/directory.md). Unknown is null. */
export interface DirectoryRun {
  id: number;
  trigger: "schedule" | "run_now";
  actor: DirectoryActor;
  outcome: "running" | "ok" | "failed" | "stopped";
  counts: { seen: number; created: number; updated: number; disabled: number; flagged: number; skipped: number; conflicts: number };
  reason: string | null;
  resync: "first" | "expired" | "mapping" | null;
  started_at: string | null;
  finished_at: string | null;
  throttled_wait_s: number | null;
}

/** `GET /api/directory/status`: configured or not, the schedule, the last round, when the next is due. Never a secret. */
export interface DirectoryStatus {
  configured: boolean;
  schedule_minutes: number | null;
  /** Whether anything on the deployment runs the sync; false (or unsaid) means no round starts, on the schedule or on Run now. */
  scheduled: boolean;
  tenant_id: string | null;
  client_id: string | null;
  credential: "google-workload-identity" | "secret" | null;
  reason: string | null;
  proven_against: string | null;
  last_run: DirectoryRun | null;
  last_success_at: string | null;
  stale: boolean | null;
  running: boolean;
  run_requested_at: string | null;
  next_due_at: string | null;
  /** The user id of the last platform admin Entra shows leaving, kept active while nobody else can administer (RW-98); else null. */
  last_admin_kept: string | null;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function directoryRunOf(v: unknown): DirectoryRun {
  if (!v || typeof v !== "object") throw new Error("no run");
  const o = v as Obj;
  if (typeof o.id !== "number" || typeof o.outcome !== "string") throw new Error("a run without id or outcome");
  const c = (o.counts ?? {}) as Obj;
  const actor: DirectoryActor =
    o.actor && typeof o.actor === "object" ? { user_id: txt((o.actor as Obj).user_id), name: txt((o.actor as Obj).name) } : "service";
  const result = (o.result ?? {}) as Obj;
  return {
    id: o.id,
    trigger: o.trigger === "run_now" ? "run_now" : "schedule",
    actor,
    outcome: o.outcome as DirectoryRun["outcome"],
    counts: { seen: num(c.seen), created: num(c.created), updated: num(c.updated), disabled: num(c.disabled), flagged: num(c.flagged), skipped: num(c.skipped), conflicts: num(c.conflicts) },
    reason: strOrNull(o.reason),
    resync: o.resync === "first" || o.resync === "expired" || o.resync === "mapping" ? o.resync : null,
    started_at: strOrNull(o.started_at),
    finished_at: strOrNull(o.finished_at),
    throttled_wait_s: typeof result.throttled_wait_s === "number" ? result.throttled_wait_s : null,
  };
}

export function directoryStatusOf(b: unknown): DirectoryStatus {
  if (!b || typeof b !== "object" || typeof (b as Obj).configured !== "boolean") throw new Error("no directory status");
  const o = b as Obj;
  return {
    configured: o.configured as boolean,
    schedule_minutes: typeof o.schedule_minutes === "number" ? o.schedule_minutes : null,
    scheduled: o.scheduled === true,
    tenant_id: strOrNull(o.tenant_id),
    client_id: strOrNull(o.client_id),
    credential: o.credential === "secret" || o.credential === "google-workload-identity" ? o.credential : null,
    reason: strOrNull(o.reason),
    proven_against: strOrNull(o.proven_against),
    last_run: o.last_run ? directoryRunOf(o.last_run) : null,
    last_success_at: strOrNull(o.last_success_at),
    stale: typeof o.stale === "boolean" ? o.stale : null,
    running: o.running === true,
    run_requested_at: strOrNull(o.run_requested_at),
    next_due_at: strOrNull(o.next_due_at),
    last_admin_kept: strOrNull(o.last_admin_kept),
  };
}

export function readDirectoryStatus(): Promise<Read<DirectoryStatus>> {
  return readDoor("/api/directory/status", "/api/directory/status", directoryStatusOf);
}

/** `POST /api/directory/run`: 202 with when the round was asked for; the round itself runs in the chore, not in the request. */
export function runDirectoryNow(reason: string): Promise<Read<{ run_requested_at: string }>> {
  return sendDoor("POST", "/api/directory/run", "/api/directory/run", reason.trim() ? { reason: reason.trim() } : {}, (b) => {
    const at = strOrNull((b as Obj | null)?.run_requested_at);
    if (!at) throw new Error("no run_requested_at");
    return { run_requested_at: at };
  });
}

/* ═══════════════════ the SSO no-access page (api/sso-oidc.md `GET /api/sso/denied-info`, W3-access-ui-35) ═══════════════════ */

/** What the service says about an app a person was refused entry to. Any signed-in person may read it; no permission. */
export interface DeniedInfo {
  app: string;
  display_name: string | null;
  /** The app's own address, as registered (https); null when none is registered. */
  home_url: string | null;
  /** How to ask for access, as the app's owner wrote it; null when none. */
  request_access: string | null;
}

/** Only an absolute http(s) address is a link; anything else (a `javascript:` or relative text) is dropped. */
export function safeLink(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function readDeniedInfo(app: string): Promise<Read<DeniedInfo>> {
  return readDoor("/api/sso/denied-info", `/api/sso/denied-info?${new URLSearchParams({ app }).toString()}`, (b) => {
    if (!b || typeof b !== "object") throw new Error("no denied-info answer");
    const o = b as Obj;
    return {
      app: typeof o.app === "string" && o.app ? o.app : app,
      display_name: strOrNull(o.display_name),
      home_url: safeLink(o.home_url),
      request_access: strOrNull(o.request_access),
    };
  });
}

/* ═══════════════════ the directory's administration (api/directory.md routes and shapes; W3-access-ui-37, -38, -39) ═══════════════════ */

/** One mapping row: a scope type filled from an Entra attribute path, its parent type, and whether a change flags a mover. */
export interface MappingEntry {
  from: string;
  parent: string | null;
  move: boolean;
}

/** `GET|PUT /api/directory/mapping`. `source` says whether the deployment's ENTRA_SYNC_MAP or a saved copy is in force. */
export interface DirectoryMapping {
  mapping: Record<string, MappingEntry>;
  source: "setting" | "stored";
  version: number;
  saved_at: string | null;
  saved_by: string | null;
}

function mappingOf(b: unknown): DirectoryMapping {
  const o = (b ?? {}) as Obj;
  if (!o.mapping || typeof o.mapping !== "object" || typeof o.version !== "number") throw new Error("no mapping");
  const mapping: Record<string, MappingEntry> = {};
  for (const [k, v] of Object.entries(o.mapping as Obj)) {
    const e = (v ?? {}) as Obj;
    mapping[k] = { from: txt(e.from), parent: strOrNull(e.parent), move: e.move === true };
  }
  return { mapping, source: o.source === "stored" ? "stored" : "setting", version: o.version, saved_at: strOrNull(o.saved_at), saved_by: strOrNull(o.saved_by) };
}

export function readDirectoryMapping(): Promise<Read<DirectoryMapping>> {
  return readDoor("/api/directory/mapping", "/api/directory/mapping", mappingOf);
}

/** The body the service takes: `parent` only when set, `move` always. */
export function mappingBody(m: Record<string, MappingEntry>): Record<string, { from: string; parent?: string; move: boolean }> {
  const out: Record<string, { from: string; parent?: string; move: boolean }> = {};
  for (const [k, e] of Object.entries(m)) out[k] = { from: e.from, ...(e.parent ? { parent: e.parent } : {}), move: e.move };
  return out;
}

export function saveDirectoryMapping(m: Record<string, MappingEntry>, expected_version: number, reason: string): Promise<Read<DirectoryMapping>> {
  const body = { mapping: mappingBody(m), expected_version, ...(reason.trim() ? { reason: reason.trim() } : {}) };
  return sendDoor("PUT", "/api/directory/mapping", "/api/directory/mapping", body, mappingOf);
}

/** One attribute in a census: how many users carry a value (null = unknown, never 0), its distinct values and the commonest few. */
export interface CensusItem {
  path: string;
  carrying: number | null;
  distinct: number | null;
  mapped_to: string | null;
  top: { value: string; count: number }[] | null;
}

export interface DirectoryCensus {
  source: "mirror" | "sample";
  users: number | null;
  items: CensusItem[];
}

const intOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function censusOf(b: unknown): DirectoryCensus {
  const o = (b ?? {}) as Obj;
  if (!Array.isArray(o.items)) throw new Error("no census");
  return {
    source: o.source === "sample" ? "sample" : "mirror",
    users: intOrNull(o.users),
    items: (o.items as Obj[]).map((i) => ({
      path: txt(i.path),
      carrying: intOrNull(i.carrying),
      distinct: intOrNull(i.distinct),
      mapped_to: strOrNull(i.mapped_to),
      top: Array.isArray(i.top) ? (i.top as Obj[]).map((t) => ({ value: txt(t.value), count: num(t.count) })) : null,
    })),
  };
}

/** `GET /api/directory/attributes`: the census over the users Saros already mirrors. */
export function readDirectoryCensus(): Promise<Read<DirectoryCensus>> {
  return readDoor("/api/directory/attributes", "/api/directory/attributes", censusOf);
}

/** `POST /api/directory/attributes/sample`: a live sample of 50 users from Graph, read with a mapping to try. */
export function sampleDirectoryCensus(m?: Record<string, MappingEntry>): Promise<Read<DirectoryCensus>> {
  return sendDoor("POST", "/api/directory/attributes/sample", "/api/directory/attributes/sample", m ? { mapping: mappingBody(m) } : {}, censusOf);
}

/** One person the sync flagged (`Move`): what moved, before and after, and the live grants a reviewer should look at. */
export interface DirectoryMove {
  id: number;
  person: { user_id: string; name: string };
  attribute: string;
  before: string | null;
  after: string | null;
  kind: "move" | "leaver" | "active_again";
  seen_at: string | null;
  state: "open" | "cleared";
  user_state: string | null;
  live_grants: string[];
}

function moveOf(v: unknown): DirectoryMove {
  const o = (v ?? {}) as Obj;
  const p = (o.person ?? {}) as Obj;
  if (typeof o.id !== "number" || !txt(p.user_id)) throw new Error("a move without id or person");
  return {
    id: o.id,
    person: { user_id: txt(p.user_id), name: txt(p.name) },
    attribute: txt(o.attribute),
    before: strOrNull(o.before),
    after: strOrNull(o.after),
    kind: o.kind === "leaver" || o.kind === "active_again" ? o.kind : "move",
    seen_at: strOrNull(o.seen_at),
    state: o.state === "cleared" ? "cleared" : "open",
    user_state: strOrNull(o.user_state),
    live_grants: Array.isArray(o.live_grants) ? (o.live_grants as unknown[]).map(txt).filter(Boolean) : [],
  };
}

export function readDirectoryMoves(state: "open" | "cleared"): Promise<Read<{ items: DirectoryMove[]; next: string | null }>> {
  return readDoor("/api/directory/moves", `/api/directory/moves?state=${state}`, (b) => {
    const o = (b ?? {}) as Obj;
    if (!Array.isArray(o.items)) throw new Error("no moves list");
    return { items: (o.items as unknown[]).map(moveOf), next: strOrNull(o.next) };
  });
}

/** `Preview` of the scope-value import: what applying would create or move. It writes nothing. */
export interface ImportPreview {
  id: string;
  digest: string;
  open: boolean;
  expires_at: string | null;
  users: number | null;
  types_new: string[];
  values_new: { type: string; value: string; ref: string; count: number; parent: string | null }[];
  ambiguous: { type: string; value: string; ref: string; count: number; parent_type: string; candidates: Record<string, number> }[];
  not_importable: { type: string; text: string; count: number; reason: string }[];
  moves: { type: string; value: string; ref: string; from: string | null; to: string | null; count: number }[];
  not_seen_in_entra: { type: string; value: string }[];
}

function previewOf(b: unknown): ImportPreview {
  const o = (b ?? {}) as Obj;
  if (!txt(o.id) || !txt(o.digest)) throw new Error("no preview");
  const list = (v: unknown): Obj[] => (Array.isArray(v) ? (v as Obj[]) : []);
  return {
    id: txt(o.id),
    digest: txt(o.digest),
    open: o.open === true,
    expires_at: strOrNull(o.expires_at),
    users: intOrNull(o.users),
    types_new: list(o.types_new).map((t) => txt(t)),
    values_new: list(o.values_new).map((v) => ({ type: txt(v.type), value: txt(v.value), ref: txt(v.ref), count: num(v.count), parent: strOrNull(v.parent) })),
    ambiguous: list(o.ambiguous).map((v) => ({
      type: txt(v.type),
      value: txt(v.value),
      ref: txt(v.ref),
      count: num(v.count),
      parent_type: txt(v.parent_type),
      candidates: Object.fromEntries(Object.entries((v.candidates ?? {}) as Obj).map(([k, n]) => [k, num(n)])),
    })),
    not_importable: list(o.not_importable).map((v) => ({ type: txt(v.type), text: txt(v.text), count: num(v.count), reason: txt(v.reason) })),
    moves: list(o.moves).map((v) => ({ type: txt(v.type), value: txt(v.value), ref: txt(v.ref), from: strOrNull(v.from), to: strOrNull(v.to), count: num(v.count) })),
    not_seen_in_entra: list(o.not_seen_in_entra).map((v) => ({ type: txt(v.type), value: txt(v.value) })),
  };
}

export function previewDirectoryImport(): Promise<Read<ImportPreview>> {
  return sendDoor("POST", "/api/directory/import/preview", "/api/directory/import/preview", {}, previewOf);
}

export interface ImportChoices {
  parents: Record<string, string>;
  keys: Record<string, string>;
  moves: string[];
}

export interface ImportApplied {
  types_created: string[];
  created: string[];
  moved: string[];
  left_out: { ref: string; reason: string }[];
}

/** `POST /api/directory/import/apply` against the preview's digest; only the chosen moves move, and nothing is ever deleted. */
export function applyDirectoryImport(p: ImportPreview, choices: ImportChoices, reason: string): Promise<Read<ImportApplied>> {
  const body = {
    preview_id: p.id,
    expected_digest: p.digest,
    choices: {
      ...(Object.keys(choices.parents).length ? { parents: choices.parents } : {}),
      ...(Object.keys(choices.keys).length ? { keys: choices.keys } : {}),
      ...(choices.moves.length ? { moves: choices.moves } : {}),
    },
    ...(reason.trim() ? { reason: reason.trim() } : {}),
  };
  return sendDoor("POST", "/api/directory/import/apply", "/api/directory/import/apply", body, (b) => {
    const o = (b ?? {}) as Obj;
    if (!Array.isArray(o.created)) throw new Error("no apply answer");
    const strs = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).map(txt) : []);
    return {
      types_created: strs(o.types_created),
      created: strs(o.created),
      moved: strs(o.moved),
      left_out: Array.isArray(o.left_out) ? (o.left_out as Obj[]).map((x) => ({ ref: txt(x.ref), reason: txt(x.reason) })) : [],
    };
  });
}

/** One line of Check connection, as both checks answer it (directory: `{name, ok, said, fix}`; sign-in: the same fields). */
export interface CheckLine {
  name: string;
  ok: boolean;
  said: string;
  fix: string | null;
}

export function checkLinesOf(v: unknown): CheckLine[] {
  if (!Array.isArray(v)) throw new Error("no check lines");
  return (v as Obj[]).map((l) => ({ name: txt(l.name), ok: l.ok === true, said: txt(l.said), fix: strOrNull(l.fix) }));
}

/** `POST /api/directory/check`: settings, credential, Graph permission and clock, each with what to fix. */
export function checkDirectory(): Promise<Read<{ ok: boolean; lines: CheckLine[] }>> {
  return sendDoor("POST", "/api/directory/check", "/api/directory/check", {}, (b) => {
    const o = (b ?? {}) as Obj;
    return { ok: o.ok === true, lines: checkLinesOf(o.checks) };
  });
}

/* ═══════════════════ where roles come from ═══════════════════ */

/** One Saros role Google Cloud IAM gives a person, and the binding behind it: to them (`iam`), to a group they are in, or to their domain. */
export interface IamBinding {
  role: string;
  source: "iam" | "group" | "domain";
  /** The custom role's full name, `projects/P/roles/agentFactoryOperator`. */
  via: string;
  /** The binding's member, `group:eng@example.com`. */
  member: string;
}

/** How the last read of the project's IAM policy went: `live` (read), `stale` (Google not reachable, an older read in use), `unread`. */
export type IamReadState = "live" | "stale" | "unread";

/** `GET /api/authz/role-source`: the role map alone (`map`), or Google Cloud IAM besides (`iam`, with how it was read). */
export interface RoleSource {
  mode: "map" | "iam";
  iam: {
    project: string;
    /** Each Saros role and the IAM custom role that gives it. */
    roles: { role: string; iamRole: string }[];
    state: IamReadState;
    ageS: number | null;
    error: string | null;
    ignoredConditional: number;
    everRead: boolean;
    /** Google Cloud's IAM page for the project; null when the answer's address is not one. */
    changeUrl: string | null;
  } | null;
}

/** `GET /api/authz/users/{id}/role-source`: the Google Cloud IAM roles of one person, or why none is read for them. */
export interface PersonRoleSource {
  mode: "map" | "iam";
  iam: {
    /** `read` (roles listed, maybe none), `unread` (the policy could not be read: `why`) or `not_applicable` (IAM gives them nothing by rule: `why`). */
    state: "read" | "unread" | "not_applicable";
    readState: IamReadState | null;
    ageS: number | null;
    roles: IamBinding[] | null;
    why: string | null;
    changeUrl: string | null;
  } | null;
}

/** Google Cloud's IAM page, kept only when it is one (https, console.cloud.google.com). */
function googleConsole(x: unknown): string | null {
  const v = safeLink(x);
  return v && new URL(v).protocol === "https:" && new URL(v).host === "console.cloud.google.com" ? v : null;
}

const mode = (x: unknown): "map" | "iam" => {
  if (x === "map" || x === "iam") return x;
  throw new Error(`mode is ${JSON.stringify(x)}, not map or iam`);
};

const ageOf = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

export function readRoleSource(x: unknown): RoleSource {
  const o = obj(x);
  const m = mode(o.mode);
  if (m === "map" || o.iam === null || o.iam === undefined) {
    if (m === "iam") throw new Error("mode is iam but the answer has no iam");
    return { mode: m, iam: null };
  }
  const i = obj(o.iam);
  const state = i.state;
  if (state !== "live" && state !== "stale" && state !== "unread") throw new Error(`iam.state is ${JSON.stringify(state)}`);
  if (!Array.isArray(i.roles)) throw new Error("iam.roles is not a list");
  return {
    mode: m,
    iam: {
      project: need(i, "iam", "project"),
      roles: i.roles.map((r) => ({ role: need(obj(r), "iam role", "role"), iamRole: need(obj(r), "iam role", "iam_role") })),
      state,
      ageS: ageOf(i.age_s),
      error: str(i.error),
      ignoredConditional: typeof i.ignored_conditional === "number" ? i.ignored_conditional : 0,
      everRead: i.ever_read === true,
      changeUrl: googleConsole(i.change_url),
    },
  };
}

export function readPersonRoleSource(x: unknown): PersonRoleSource {
  const o = obj(x);
  const m = mode(o.mode);
  if (m === "map" || o.iam === null || o.iam === undefined) {
    if (m === "iam") throw new Error("mode is iam but the answer has no iam");
    return { mode: m, iam: null };
  }
  const i = obj(o.iam);
  const state = i.state;
  if (state !== "read" && state !== "unread" && state !== "not_applicable") throw new Error(`iam.state is ${JSON.stringify(state)}`);
  let roles: IamBinding[] | null = null;
  if (state === "read") {
    if (!Array.isArray(i.roles)) throw new Error("iam.roles is not a list");
    roles = i.roles.map((r) => {
      const b = obj(r);
      const source = b.source;
      if (source !== "iam" && source !== "group" && source !== "domain") throw new Error(`a role's source is ${JSON.stringify(source)}`);
      return { role: need(b, "iam role", "role"), source, via: str(b.via) ?? "", member: str(b.member) ?? "" };
    });
  }
  const rs = i.read_state;
  return {
    mode: m,
    iam: {
      state,
      readState: rs === "live" || rs === "stale" || rs === "unread" ? rs : null,
      ageS: ageOf(i.age_s),
      roles,
      why: str(i.why),
      changeUrl: googleConsole(i.change_url),
    },
  };
}

export const readRoleSourceOf = () => call("roleSource", readRoleSource);
export const readUserRoleSource = (id: string) => call("userRoleSource", readPersonRoleSource, { params: { id } });

/* ═══════════════════ IAM -> Apps: single sign-on for the use-case apps (api/sso-oidc.md §2, §4; api/sso-saml.md §5) ═══════════════════ */

/** What the app's team pastes into its OpenID Connect library, as the service built it from its own settings (never the browser's address). */
export interface ForTheAppTeam {
  discovery_url: string;
  issuer: string;
  client_id: string;
  auth_method: string;
  redirect_uris: string[];
  post_logout_redirect_uris: string[];
  scopes: string;
  pkce: string;
}

/** A change of a live sign-in that waits for a second admin: who asked for it, or null when none waits. */
const askedByOf = (v: unknown): { asked_by: string } | null => (v && typeof v === "object" ? { asked_by: txt((v as Obj).asked_by) } : null);
export const changeWaitsText = (w: { asked_by: string } | null | undefined, what = "sign-in"): string => (w ? `A change of this ${what} waits for a second admin${w.asked_by ? `, asked by ${w.asked_by}` : ""}.` : "");

/** An OIDC client as the administration answers it: never the secret nor its hash (`secret_set` says whether one exists). */
export interface SsoClient {
  client_id: string;
  app: string;
  name: string;
  kind: "confidential" | "public";
  auth_method: "client_secret_basic" | "client_secret_post" | "private_key_jwt" | "none";
  redirect_uris: string[];
  post_logout_redirect_uris: string[];
  backchannel_logout_uri: string | null;
  home_url: string | null;
  request_access: string | null;
  jwks_uri: string | null;
  secret_set: boolean;
  /** When the last replaced secret stops working; null when none works. */
  old_secret_stops_at?: string | null;
  /** How many replaced secrets still work. */
  old_secrets?: number;
  state: "active" | "pending" | "retired";
  version: number;
  change_id: string | null;
  change_waits?: { asked_by: string } | null;
  last_sign_in_at: string | null;
  for_the_app_team: ForTheAppTeam | null;
  /** The service's sentence when SSO is not configured (no issuer): the values for the app team cannot be built yet. */
  not_configured: string | null;
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === "string") : []);

/** A client from an answer. Any `client_secret` in the answer is never copied into it (see `ssoWriteOf`). */
export function ssoClientOf(v: unknown): SsoClient {
  const o = (v ?? {}) as Obj;
  if (!txt(o.client_id)) throw new Error("a client without client_id");
  const t = o.for_the_app_team && typeof o.for_the_app_team === "object" ? (o.for_the_app_team as Obj) : null;
  return {
    client_id: txt(o.client_id),
    app: txt(o.app),
    name: txt(o.name),
    kind: o.kind === "public" ? "public" : "confidential",
    auth_method: (["client_secret_basic", "client_secret_post", "private_key_jwt", "none"].includes(txt(o.auth_method)) ? txt(o.auth_method) : "none") as SsoClient["auth_method"],
    redirect_uris: strs(o.redirect_uris),
    post_logout_redirect_uris: strs(o.post_logout_redirect_uris),
    backchannel_logout_uri: strOrNull(o.backchannel_logout_uri),
    home_url: strOrNull(o.home_url),
    request_access: strOrNull(o.request_access),
    jwks_uri: strOrNull(o.jwks_uri),
    old_secret_stops_at: strOrNull(o.old_secret_stops_at),
    old_secrets: (Array.isArray(o.secrets) ? (o.secrets as Obj[]) : []).filter((x) => x?.which === "old").length,
    secret_set: o.secret_set === true,
    state: o.state === "pending" || o.state === "retired" ? o.state : "active",
    version: num(o.version),
    change_id: strOrNull(o.change_id),
    change_waits: askedByOf(o.change_waits),
    last_sign_in_at: strOrNull(o.last_sign_in_at),
    for_the_app_team: t
      ? {
          discovery_url: txt(t.discovery_url),
          issuer: txt(t.issuer),
          client_id: txt(t.client_id),
          auth_method: txt(t.auth_method),
          redirect_uris: strs(t.redirect_uris),
          post_logout_redirect_uris: strs(t.post_logout_redirect_uris),
          scopes: txt(t.scopes),
          pkce: txt(t.pkce),
        }
      : null,
    not_configured: strOrNull(o.not_configured),
  };
}

/**
 * The outcome of a client write: the client (without any secret), the secret apart from it when this answer is the one time it
 * is shown (create, rotate), and the second-person request when the change waits.
 */
export interface SsoWrite {
  client: SsoClient;
  secret: string | null;
  /** After a replacement: when the secret it replaced stops working. */
  oldSecretStopsAt?: string;
  waiting: { id: string; summary: string } | null;
}

export function ssoWriteOf(b: unknown): SsoWrite {
  const o = (b ?? {}) as Obj;
  const change = o.change && typeof o.change === "object" ? (o.change as Obj) : null;
  const raw = (change ? o.client : o) as Obj;
  return {
    client: ssoClientOf(raw),
    secret: typeof raw?.client_secret === "string" && raw.client_secret ? raw.client_secret : null,
    ...(typeof raw?.old_stops_at === "string" && raw.old_stops_at ? { oldSecretStopsAt: raw.old_stops_at } : {}),
    waiting: change ? { id: txt(change.id ?? change.request_id), summary: txt(change.summary) || "Waiting for a second person" } : null,
  };
}

const ssoBase = (app: string) => `/api/authz/apps/${encodeURIComponent(app)}/sso-clients`;

export function readSsoClients(app: string, retired = false): Promise<Read<{ items: SsoClient[]; status_line: string | null }>> {
  return readDoor("/api/authz/apps/{app}/sso-clients", ssoBase(app) + (retired ? "?retired=1" : ""), (b) => {
    const o = (b ?? {}) as Obj;
    if (!Array.isArray(o.items)) throw new Error("no clients list");
    return { items: (o.items as unknown[]).map(ssoClientOf), status_line: strOrNull(o.status_line) };
  });
}

/** The fields an administrator fills in to register a client (api/sso-oidc.md §4). */
export interface SsoClientForm {
  name: string;
  kind: "confidential" | "public";
  auth_method: SsoClient["auth_method"];
  redirect_uris: string[];
  post_logout_redirect_uris: string[];
  backchannel_logout_uri: string;
  home_url: string;
  request_access: string;
  jwks_uri: string;
}

/** The body the service takes: empty optional fields left out, address lists without blank lines. */
export function ssoClientBody(f: SsoClientForm, reason = ""): Record<string, unknown> {
  const lines = (v: string[]) => v.map((x) => x.trim()).filter(Boolean);
  return {
    name: f.name.trim(),
    kind: f.kind,
    auth_method: f.kind === "public" ? "none" : f.auth_method,
    redirect_uris: lines(f.redirect_uris),
    ...(lines(f.post_logout_redirect_uris).length ? { post_logout_redirect_uris: lines(f.post_logout_redirect_uris) } : {}),
    ...(f.backchannel_logout_uri.trim() ? { backchannel_logout_uri: f.backchannel_logout_uri.trim() } : {}),
    ...(f.home_url.trim() ? { home_url: f.home_url.trim() } : {}),
    ...(f.request_access.trim() ? { request_access: f.request_access.trim() } : {}),
    ...(f.kind === "confidential" && f.auth_method === "private_key_jwt" && f.jwks_uri.trim() ? { jwks_uri: f.jwks_uri.trim() } : {}),
    ...(reason.trim() ? { reason: reason.trim() } : {}),
  };
}

/** One problem the service found, with the sentence create would answer. */
export interface SsoProblem {
  field: string;
  index: number | null;
  sentence: string;
}

/** `POST .../sso-clients/validate`: the service's own checks, writing nothing (inline validation never re-implements its rules). */
export function validateSsoClient(app: string, f: SsoClientForm): Promise<Read<{ ok: boolean; problems: SsoProblem[] }>> {
  return sendDoor("POST", "/api/authz/apps/{app}/sso-clients/validate", ssoBase(app) + "/validate", ssoClientBody(f), (b) => {
    const o = (b ?? {}) as Obj;
    const problems = Array.isArray(o.problems) ? (o.problems as Obj[]).map((p) => ({ field: txt(p.field), index: typeof p.index === "number" ? p.index : null, sentence: txt(p.sentence) })) : [];
    return { ok: o.ok === true, problems };
  });
}

export function createSsoClient(app: string, f: SsoClientForm, reason: string): Promise<Read<SsoWrite>> {
  return sendDoor("POST", "/api/authz/apps/{app}/sso-clients", ssoBase(app), ssoClientBody(f, reason), ssoWriteOf);
}

export function patchSsoClient(app: string, c: SsoClient, patch: Partial<Pick<SsoClientForm, "name" | "redirect_uris" | "post_logout_redirect_uris" | "backchannel_logout_uri" | "home_url" | "request_access" | "jwks_uri">>, reason: string): Promise<Read<SsoWrite>> {
  const body = { ...patch, expected_version: c.version, ...(reason.trim() ? { reason: reason.trim() } : {}) };
  return sendDoor("PATCH", "/api/authz/apps/{app}/sso-clients/{client_id}", `${ssoBase(app)}/${encodeURIComponent(c.client_id)}`, body, ssoWriteOf);
}

export function retireSsoClient(app: string, c: SsoClient, reason: string): Promise<Read<SsoClient>> {
  const q = new URLSearchParams({ expected_version: String(c.version), reason: reason.trim() });
  return sendDoor("DELETE", "/api/authz/apps/{app}/sso-clients/{client_id}", `${ssoBase(app)}/${encodeURIComponent(c.client_id)}?${q.toString()}`, undefined, ssoClientOf);
}

/** `POST .../rotate-secret`: the new secret, shown once; the old one works for a day more. */
export function rotateSsoSecret(app: string, c: SsoClient, reason: string): Promise<Read<SsoWrite>> {
  return sendDoor("POST", "/api/authz/apps/{app}/sso-clients/{client_id}/rotate-secret", `${ssoBase(app)}/${encodeURIComponent(c.client_id)}/rotate-secret`, reason.trim() ? { reason: reason.trim() } : {}, ssoWriteOf);
}

/** A SAML service provider as the administration answers it (api/sso-saml.md §5). `name_id_format` on the wire is `persistent` or `email`. */
export interface SamlSp {
  app: string;
  entity_id: string;
  acs_urls: string[];
  sp_cert: string | null;
  cert_subject: string | null;
  cert_expires_at: string | null;
  name_id_format: "persistent" | "email";
  slo_url: string | null;
  /** The SP's SOAP single logout address: where Saros sends a LogoutRequest when a Saros session ends. */
  slo_backchannel_url: string | null;
  /** A private back-channel address a second person approved reaching, or one waiting for that approval. */
  private_address_approved: boolean;
  private_address_waiting: boolean;
  change_waits?: { asked_by: string } | null;
  metadata_url: string | null;
  retired_at: string | null;
}

export function samlSpOf(v: unknown): SamlSp {
  const o = (v ?? {}) as Obj;
  if (!txt(o.entity_id)) throw new Error("an SP without entity_id");
  return {
    app: txt(o.app),
    entity_id: txt(o.entity_id),
    acs_urls: strs(o.acs_urls),
    sp_cert: strOrNull(o.sp_cert),
    cert_subject: strOrNull(o.cert_subject),
    cert_expires_at: strOrNull(o.cert_expires_at),
    name_id_format: o.name_id_format === "email" ? "email" : "persistent",
    slo_url: strOrNull(o.slo_url),
    slo_backchannel_url: strOrNull(o.slo_backchannel_url),
    private_address_approved: o.private_address_approved === true,
    private_address_waiting: o.private_address_waiting === true,
    change_waits: askedByOf(o.change_waits),
    metadata_url: strOrNull(o.metadata_url),
    retired_at: strOrNull(o.retired_at),
  };
}

const samlBase = (app: string) => `/api/authz/apps/${encodeURIComponent(app)}/saml-sp`;

/** The app's SP; null when none is registered (the service's 404 for this app, which is an answer, not "not available"). */
export async function readSamlSp(app: string): Promise<Read<SamlSp | null>> {
  const r = await readDoor("/api/authz/apps/{app}/saml-sp", samlBase(app), samlSpOf);
  if (r.state === "error" && r.status === 404 && r.body && /no SAML service provider/.test(txt((r.body as Obj).error))) return { state: "ok", data: null };
  return r;
}

export interface SamlSpForm {
  entity_id: string;
  acs_urls: string[];
  sp_cert: string;
  name_id_format: "persistent" | "email";
  slo_url: string;
  slo_backchannel_url: string;
}

export function samlSpBody(f: SamlSpForm): Record<string, unknown> {
  const acs = f.acs_urls.map((x) => x.trim()).filter(Boolean);
  return {
    entity_id: f.entity_id.trim(),
    acs_urls: acs,
    ...(f.sp_cert.trim() ? { sp_cert: f.sp_cert.trim() } : {}),
    name_id_format: f.name_id_format,
    ...(f.slo_url.trim() ? { slo_url: f.slo_url.trim() } : {}),
    ...(f.slo_backchannel_url.trim() ? { slo_backchannel_url: f.slo_backchannel_url.trim() } : {}),
  };
}

/** `PUT .../saml-sp` (replaces; 201 created, 200 changed, 202 waiting for a second person). */
export function putSamlSp(app: string, f: SamlSpForm): Promise<Read<{ sp: SamlSp | null; waiting: { id: string; summary: string } | null }>> {
  return sendDoor("PUT", "/api/authz/apps/{app}/saml-sp", samlBase(app), samlSpBody(f), (b) => {
    const o = (b ?? {}) as Obj;
    if (o.change && typeof o.change === "object") return { sp: null, waiting: { id: txt((o.change as Obj).request_id), summary: txt(o.summary) || "Waiting for a second person" } };
    return { sp: samlSpOf(o), waiting: null };
  });
}

export function retireSamlSp(app: string): Promise<Read<{ waiting: { id: string; summary: string } | null }>> {
  return sendDoor("DELETE", "/api/authz/apps/{app}/saml-sp", samlBase(app), undefined, (b) => {
    const o = (b ?? {}) as Obj;
    return { waiting: o.change && typeof o.change === "object" ? { id: txt((o.change as Obj).request_id), summary: txt(o.summary) || "Waiting for a second person" } : null };
  });
}

/** The IdP metadata as a file, through the console's own backend (`GET .../saml-sp/metadata`, attachment). */
export function downloadSamlMetadata(app: string): Promise<Read<Download>> {
  const door: AuthzDoor = { method: "GET", path: "/api/authz/apps/{app}/saml-sp/metadata" };
  const url = samlBase(app) + "/metadata";
  return sendFile(door, url, () => getBlob(url));
}

/** The app's one-page integration sheet: OIDC (`GET .../integration-sheet`) or SAML (`GET .../saml-sp/sheet`), as the service wrote it. */
export function downloadIntegrationSheet(app: string, which: "oidc" | "saml", format: "markdown" | "html" = "markdown"): Promise<Read<Download>> {
  const door: AuthzDoor = which === "oidc" ? { method: "GET", path: "/api/authz/apps/{app}/integration-sheet" } : { method: "GET", path: "/api/authz/apps/{app}/saml-sp/sheet" };
  const url = which === "oidc" ? `/api/authz/apps/${encodeURIComponent(app)}/integration-sheet${format === "html" ? "?format=html" : ""}` : samlBase(app) + "/sheet";
  return sendFile(door, url, () => getBlob(url));
}

/* ═══════════════════ IAM -> Sign-in: Saros's own Entra sign-in (addenda/sso-broker.md §9, §10; authz session routes) ═══════════════════ */

/** A stored sign-in configuration. The client secret is never answered: only whether one is stored. */
export interface SignInConfig {
  id: string;
  state: string;
  tenant_id: string;
  client_id: string;
  issuer: string;
  credential: "secret" | "google-workload-identity" | string;
  secret_set: boolean;
  /**
   * The service's own record (a draft only): whether a test sign-in of this exact draft by the person asking passed. Null or absent
   * when the service does not say (W3-access-ui-V2-04, patch request to authz); the page then goes by the test it started itself.
   */
  tested_by_you?: boolean | null;
}

export interface SignInPermission {
  api: string;
  permission: string;
  type: string;
  consent: string;
  why: string;
}

/** The values to add in Entra, computed by the service from its own settings (never the browser's address). */
export interface SignInPaste {
  redirect_uri: string;
  logout_url: string;
  permissions: SignInPermission[];
  federated_credential: { issuer: string; subject: string; audience: string } | null;
}

export interface SignInStatus {
  path: string;
  active: SignInConfig | null;
  draft: SignInConfig | null;
  previous: SignInConfig | null;
  environment: { on: boolean; source: string };
  locked: Record<string, { value: string; source: string; setting: string }>;
  paste: SignInPaste;
  recovery: string;
  recovery_available: boolean;
  proven: string;
}

const signInConfigOf = (v: unknown): SignInConfig | null => {
  if (!v || typeof v !== "object") return null;
  const o = v as Obj;
  if (typeof o.id !== "string") throw new Error("a sign-in configuration has no id");
  return {
    id: o.id,
    state: txt(o.state),
    tenant_id: txt(o.tenant_id),
    client_id: txt(o.client_id),
    issuer: txt(o.issuer),
    credential: txt(o.credential),
    secret_set: o.secret_set === true,
    tested_by_you: typeof o.tested_by_you === "boolean" ? o.tested_by_you : null,
  };
};

export function signInPasteOf(v: unknown): SignInPaste {
  const o = (v ?? {}) as Obj;
  const fed = o.federated_credential && typeof o.federated_credential === "object" ? (o.federated_credential as Obj) : null;
  return {
    redirect_uri: txt(o.redirect_uri),
    logout_url: txt(o.logout_url),
    permissions: Array.isArray(o.permissions) ? (o.permissions as Obj[]).map((p) => ({ api: txt(p.api), permission: txt(p.permission), type: txt(p.type), consent: txt(p.consent), why: txt(p.why) })) : [],
    federated_credential: fed ? { issuer: txt(fed.issuer), subject: txt(fed.subject), audience: txt(fed.audience) } : null,
  };
}

export function signInStatusOf(b: unknown): SignInStatus {
  const o = (b ?? {}) as Obj;
  if (!o.paste || typeof o.paste !== "object") throw new Error("no values to paste");
  const env = (o.environment ?? {}) as Obj;
  const locked: SignInStatus["locked"] = {};
  for (const [k, v] of Object.entries((o.locked ?? {}) as Record<string, Obj>)) locked[k] = { value: txt(v?.value), source: txt(v?.source), setting: txt(v?.setting) };
  return {
    path: txt(o.path),
    active: signInConfigOf(o.active),
    draft: signInConfigOf(o.draft),
    previous: signInConfigOf(o.previous),
    environment: { on: env.on === true, source: txt(env.source) },
    locked,
    paste: signInPasteOf(o.paste),
    recovery: txt(o.recovery),
    recovery_available: o.recovery_available === true,
    proven: txt(o.proven),
  };
}

/** `GET /api/auth/signin` (identity): the active, draft and previous configurations, the locked fields and the values to paste. */
export function readSignIn(): Promise<Read<SignInStatus>> {
  return readDoor("/api/auth/signin", "/api/auth/signin", signInStatusOf);
}

export interface SignInForm {
  tenant_id: string;
  client_id: string;
  credential: "secret" | "google-workload-identity";
  client_secret: string;
}

/**
 * The draft's body. A locked client id is sent as the deployment sets it (the service takes its own value and refuses another
 * with 409 `locked`); the secret only with a secret credential and when typed.
 */
export function signInDraftBody(f: SignInForm, locked: SignInStatus["locked"]): Record<string, string> {
  const body: Record<string, string> = { tenant_id: f.tenant_id.trim(), client_id: locked.client_id ? locked.client_id.value : f.client_id.trim(), credential: f.credential };
  if (f.credential === "secret" && f.client_secret) body.client_secret = f.client_secret;
  return body;
}

/** `POST /api/auth/signin/draft` (iam): 201 `{draft, paste}`; 400 names its `field`; 409 `locked`. */
export function saveSignInDraft(f: SignInForm, locked: SignInStatus["locked"]): Promise<Read<{ draft: SignInConfig; paste: SignInPaste }>> {
  return sendDoor("POST", "/api/auth/signin/draft", "/api/auth/signin/draft", signInDraftBody(f, locked), (b) => {
    const o = (b ?? {}) as Obj;
    const draft = signInConfigOf(o.draft);
    if (!draft) throw new Error("no draft");
    return { draft, paste: signInPasteOf(o.paste) };
  });
}

export type SignInActivated = { kind: "active"; active: SignInConfig } | { kind: "pending"; request_id: string; reason: string };

/** `POST /api/auth/signin/draft/{id}/activate` (iam): 200 the new state; 202 waits for a second administrator; 409 `not_tested` and others. */
export function activateSignIn(id: string): Promise<Read<SignInActivated>> {
  return sendDoor("POST", "/api/auth/signin/draft/{id}/activate", `/api/auth/signin/draft/${encodeURIComponent(id)}/activate`, {}, (b) => {
    const o = (b ?? {}) as Obj;
    if (o.pending === true) return { kind: "pending", request_id: txt(o.request_id), reason: txt(o.reason) };
    const active = signInConfigOf(o.active);
    if (!active) throw new Error("no active configuration");
    return { kind: "active", active };
  });
}

/** `POST /api/auth/signin/revert` (iam): back to the previous configuration; 409 `nothing_to_revert`. */
export function revertSignIn(): Promise<Read<SignInConfig>> {
  return sendDoor("POST", "/api/auth/signin/revert", "/api/auth/signin/revert", {}, (b) => {
    const active = signInConfigOf(((b ?? {}) as Obj).active);
    if (!active) throw new Error("no active configuration");
    return active;
  });
}

/** `GET /api/auth/signin/check?config=active|draft` (iam, people only): discovery, credential, Graph permission, clock, redirect URI. */
export function checkSignIn(config: "active" | "draft"): Promise<Read<{ ok: boolean; lines: CheckLine[]; proven: string }>> {
  return readDoor("/api/auth/signin/check", `/api/auth/signin/check?config=${config}`, (b) => {
    const o = (b ?? {}) as Obj;
    if (!Array.isArray(o.lines)) throw new Error("no check lines");
    return { ok: o.ok === true, lines: (o.lines as Obj[]).map((l) => ({ name: txt(l.name), ok: l.ok === true, said: txt(l.message), fix: strOrNull(l.fix) })), proven: txt(o.proven) };
  });
}

/** The test sign-in for a draft, opened in a window; on success the service sends that window to `/iam/sign-in?tested=ok`. */
export const signInTestPath = (draftId: string): string => `/api/auth/login?test=${encodeURIComponent(draftId)}`;
/** The recovery sign-in with the deployment's own settings, for the administrators the deployment names. */
export const SIGNIN_RECOVERY_PATH = "/api/auth/login?bootstrap=1&next=%2Fiam%2Fsign-in";

/* ═══════════════════ Bill of materials over the register (W3-access-ui-21; api/workloads.md §10.13, workloads' inventory doors) ═══════════════════ */

/** A row of `GET /api/workloads/register`, as the BOM pick needs it. */
export interface RegisteredWorkload {
  id: string;
  kind: string;
  name: string;
  state: string;
}

export interface WorkloadBomModel {
  model: string;
  /** Whether the deployment offers it; null when the answer does not say. */
  offered: boolean | null;
  endpoint: string;
  cleared_for: string[];
}

export interface WorkloadBomTool {
  name: string;
  server: string;
  risk: string;
  registered: boolean | null;
}

export interface WorkloadBomServer {
  id: string;
  label: string;
  builtin: boolean;
  registered: boolean | null;
  status: string;
  url: string;
  version: string;
  /** The pinned tool-list digest; empty for a built-in server, which has no list to pin. */
  tool_list_digest: string;
  pinned_at: string | null;
  tools: string[];
}

/** `GET /api/workloads/register/{id}/bom`: one approved version of a registered agent or application. */
export interface WorkloadBom {
  workload: string;
  kind: string;
  name: string;
  owner: string | null;
  team: string | null;
  version: number | null;
  digest: string;
  approved_at: string | null;
  approved_by: string | null;
  data_class: string | null;
  models: WorkloadBomModel[];
  tools: WorkloadBomTool[];
  servers: WorkloadBomServer[];
  knowledge: string[];
  prompt_digest: string | null;
  documents: unknown[];
  digests: Record<string, unknown>;
  not_built: string[];
}

/** One connected source of a workload: `live` is read as it stands when used, `file` is a copy taken once. */
export interface ConnectedSource {
  kind: string;
  id: string;
  name: string;
  store: string | null;
  where: string | null;
  mode: string;
  why: string;
}

export interface WorkloadSources {
  sources: ConnectedSource[];
  counts: { live: number; file: number };
}

const count = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : 0);

export function registeredWorkloadOf(v: unknown): RegisteredWorkload {
  const o = obj(v);
  return { id: need(o, "workload", "id"), kind: str(o.kind) ?? "unknown", name: str(o.name) ?? need(o, "workload", "id"), state: str(o.state) ?? "unknown" };
}

export function workloadBomOf(b: unknown): WorkloadBom {
  const o = obj(b);
  const workload = need(o, "bill of materials", "workload");
  return {
    workload,
    kind: str(o.kind) ?? "unknown",
    name: str(o.name) ?? workload,
    owner: str(o.owner),
    team: str(o.team),
    version: typeof o.version === "number" ? o.version : null,
    digest: need(o, "bill of materials", "digest"),
    approved_at: str(o.approved_at),
    approved_by: str(o.approved_by),
    data_class: str(o.data_class),
    models: rows(o, "models").map((m) => {
      const r = obj(m);
      return { model: need(r, "model", "model"), offered: bool(r.offered), endpoint: str(r.endpoint) ?? "", cleared_for: strings(r.cleared_for) };
    }),
    tools: rows(o, "tools").map((t) => {
      const r = obj(t);
      return { name: need(r, "tool", "name"), server: str(r.server) ?? "", risk: str(r.risk) ?? "", registered: bool(r.registered) };
    }),
    servers: rows(o, "servers").map((s) => {
      const r = obj(s);
      return {
        id: need(r, "server", "id"),
        label: str(r.label) ?? need(r, "server", "id"),
        builtin: r.builtin === true,
        registered: bool(r.registered),
        status: str(r.status) ?? "unknown",
        url: str(r.url) ?? "",
        version: str(r.version) ?? "",
        tool_list_digest: str(r.tool_list_digest) ?? "",
        pinned_at: str(r.pinned_at),
        tools: strings(r.tools),
      };
    }),
    knowledge: strings(o.knowledge),
    prompt_digest: str(o.prompt_digest),
    documents: Array.isArray(o.documents) ? o.documents : [],
    digests: obj(o.digests),
    not_built: strings(o.not_built),
  };
}

export function workloadSourcesOf(b: unknown): WorkloadSources {
  const o = obj(b);
  const c = obj(o.counts);
  return {
    sources: rows(o, "sources").map((s) => {
      const r = obj(s);
      return { kind: str(r.kind) ?? "unknown", id: need(r, "source", "id"), name: str(r.name) ?? need(r, "source", "id"), store: str(r.store), where: str(r.where), mode: str(r.mode) ?? "unknown", why: str(r.why) ?? "" };
    }),
    counts: { live: count(c.live), file: count(c.file) },
  };
}

const registerBase = (id: string) => `/api/workloads/register/${encodeURIComponent(id)}`;
const versionQuery = (version?: number) => (version === undefined ? "" : `version=${version}`);

/** `GET /api/workloads/register`: every workload the caller may see, for the BOM pick. */
export const readRegister = () => readDoor("/api/workloads/register", "/api/workloads/register", (b) => rows(b, "workloads").map(registeredWorkloadOf));

/** `GET /api/workloads/register/{id}/bom` (`?version=`, the newest approved by default). A declared workload answers its 404 sentence. */
export const readWorkloadBom = (id: string, version?: number) =>
  readDoor("/api/workloads/register/{id}/bom", `${registerBase(id)}/bom${version === undefined ? "" : `?${versionQuery(version)}`}`, workloadBomOf);

/** `GET /api/workloads/register/{id}/sources`: the workload's connected sources, each live or file. */
export const readWorkloadSources = (id: string) => readDoor("/api/workloads/register/{id}/sources", `${registerBase(id)}/sources`, workloadSourcesOf);

/** The same bill of materials as a CycloneDX 1.6 JSON document, through `getBlob` on the console's own backend path. */
export function downloadWorkloadCycloneDx(id: string, version?: number): Promise<Read<Download>> {
  const url = `${registerBase(id)}/bom?format=cyclonedx${version === undefined ? "" : `&${versionQuery(version)}`}`;
  return sendFile({ method: "GET", path: "/api/workloads/register/{id}/bom?format=cyclonedx" }, url, () => getBlob(url));
}

/**
 * `GET /api/agents/{agent}/bom` (inventory.py): a saved agent's bill of materials, for the saved agent's own BOM tab. Read through
 * readDoor, so the router's 404 reads not available (W3-access-ui-V1-05) instead of an error.
 */
export const readSavedAgentBom = <T,>(agent: string, version: number | undefined, map: (b: unknown) => T) =>
  readDoor("/api/agents/{agent}/bom", `/api/agents/${encodeURIComponent(agent)}/bom${version === undefined ? "" : `?${versionQuery(version)}`}`, map);
