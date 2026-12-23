import { request } from "./shell";
import { errorText } from "./client";

/**
 * Model connections, a model's access check, and the attached agents'
 * screening controls: the doors of brief 66, called by hand (they are ahead
 * of lib/api/backend.d.ts) and read defensively.
 *
 *   GET    /api/models/connections               view       {connections, vault: {ok, store, reason}}
 *   POST   /api/models/connections               configure  {kind, label, ...} -> {connection} (proposed)
 *   POST   /api/models/connections/{id}/approve  configure, never the proposer -> {connection}
 *   POST   /api/models/connections/{id}/reject   configure  {reason?} -> {connection}
 *   DELETE /api/models/connections/{id}          configure  -> {connection} (removal proposed)
 *   POST   /api/models/connections/{id}/check    configure  -> {ok, models, error, checked_at}
 *   POST   /api/models/check                     configure  {model, connection?} -> {model, connection, ok, status, said, latency_ms}
 *   GET    /api/attached/screening-controls      view       [{control, label, where, softenable}] (+ presets)
 *   GET    /api/controls/settings                view       {controls, updated_at, updated_by}
 *   POST   /api/controls/settings                configure  {<key>: value, ...} -> the same answer; applied at once
 *
 * A connection's id is the endpoint id the rest of the service names it by:
 * an offered model's `provider`, and `connection` in a model check. A key is
 * written to the vault by the service; a connection carries only the vault
 * name (`secret`), never the value. Unknown is null, never a made-up value.
 */

export type ConnectionKind = "vertex" | "openai" | "anthropic";
export type ConnectionState = "active" | "proposed" | "removal_proposed" | "rejected";
export type ConnectionAuth = "bearer" | "api-key" | "none";

export interface Connection {
  id: string;
  kind: ConnectionKind | string;
  label: string;
  source: "deployment" | "console";
  state: ConnectionState | string;
  project: string | null;
  location: string | null;
  publishers: string[];
  base_url: string | null;
  auth: string | null;
  /** The vault name holding its key; never the value. */
  secret: string | null;
  model_names: string[];
  proposed_by: string | null;
  proposed_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  /** On a `removal_proposed` row: who proposed the removal (they cannot approve it), and when. */
  removal_proposed_by: string | null;
  removal_proposed_at: string | null;
  rejected_by: string | null;
  reason: string | null;
  /**
   * The connection's egress as the service stores it (extra header rows, the firewall rule; api/catalogue.md); null when
   * it has none. `connectionOf` always sets it; optional so a row built by hand without it still types.
   */
  egress?: Record<string, unknown> | null;
}

export interface VaultState {
  ok: boolean;
  store: string | null;
  reason: string | null;
}

export interface ConnectionsAnswer {
  connections: Connection[];
  vault: VaultState;
}

export interface ConnectionProposal {
  kind: ConnectionKind;
  label: string;
  project?: string;
  location?: string;
  publishers?: string[];
  base_url?: string;
  auth?: ConnectionAuth;
  secret_value?: string;
  model_names?: string[];
  /** Extra header rows and the firewall rule only; the service's save check refuses anything that decides where the call goes (400 `field: "egress"`). */
  egress?: Record<string, unknown>;
}

export interface ConnectionCheck {
  ok: boolean;
  models: string[];
  error: string | null;
  checked_at: string | null;
}

export interface ModelCheck {
  model: string;
  connection: string | null;
  ok: boolean;
  /** The provider's HTTP status when it refused; null when it answered or was not reached. */
  status: number | null;
  /** The provider's own sentence. */
  said: string;
  latency_ms: number | null;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);

/** A person as a door names them: a plain string, or {email|name|sub}. */
function who(v: unknown): string | null {
  if (typeof v === "string") return v || null;
  const o = obj(v);
  return strOrNull(o.email) ?? strOrNull(o.name) ?? strOrNull(o.sub);
}

export function connectionOf(v: unknown): Connection | null {
  const o = obj(v);
  const id = str(o.id);
  if (!id) return null;
  return {
    id,
    kind: str(o.kind) || "unknown",
    label: str(o.label) || id,
    source: o.source === "deployment" ? "deployment" : "console",
    state: str(o.state) || "unknown",
    project: strOrNull(o.project),
    location: strOrNull(o.location),
    publishers: strs(o.publishers),
    base_url: strOrNull(o.base_url),
    auth: strOrNull(o.auth),
    secret: strOrNull(o.secret),
    model_names: strs(o.model_names),
    proposed_by: who(o.proposed_by),
    proposed_at: strOrNull(o.proposed_at),
    approved_by: who(o.approved_by),
    approved_at: strOrNull(o.approved_at),
    removal_proposed_by: who(o.removal_proposed_by),
    removal_proposed_at: strOrNull(o.removal_proposed_at),
    rejected_by: who(o.rejected_by),
    reason: strOrNull(o.reason),
    egress: o.egress && typeof o.egress === "object" && !Array.isArray(o.egress) ? (o.egress as Record<string, unknown>) : null,
  };
}

export function connectionsOf(v: unknown): ConnectionsAnswer {
  const o = obj(v);
  const vault = obj(o.vault);
  return {
    connections: (Array.isArray(o.connections) ? o.connections : []).map(connectionOf).filter((c): c is Connection => c !== null),
    vault: { ok: vault.ok === true, store: strOrNull(vault.store), reason: strOrNull(vault.reason) },
  };
}

/** One call to a door: its JSON, or an Error in the door's own words with the status and the address. */
async function door(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await request(path, {
      method,
      credentials: "include",
      cache: "no-store",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw new Error(`${method} ${path} could not be reached: ${(e as Error).message || "the request did not reach the server"}`);
  }
  let parsed: unknown = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  if (!response.ok) throw refusal(parsed, response, method, path);
  if (parsed === null) throw new Error(`${method} ${path} answered ${response.status} with no JSON body`);
  return parsed;
}

/** A refusal's body read flat: `{error, field}`, also when wrapped in `detail` or when `error` is `{message, field}`. */
function flatRefusal(v: unknown): { error?: string; field?: string } {
  const o = obj(v);
  if (o.detail && typeof o.detail === "object") return flatRefusal(o.detail);
  if (typeof o.error === "string") return { error: o.error, field: str(o.field) || undefined };
  const e = obj(o.error);
  if (typeof e.message === "string") return { error: e.message, field: str(e.field) || str(o.field) || undefined };
  return {};
}

/**
 * A refusal from a connections door: the message is the service's sentence with the status and the address after it;
 * `said` is the service's sentence alone (for a line beside the field it names), `field` the setting it refused when it
 * says, `status` the answer's status.
 */
export type ConnectionRefusal = Error & { field?: string; said?: string; status: number };

/** The door's refusal as an Error in its own words (see `ConnectionRefusal`). */
function refusal(parsed: unknown, response: Response, method: string, path: string): ConnectionRefusal {
  const flat = flatRefusal(parsed);
  const e = Object.assign(new Error(errorText(flat.error ? flat : parsed, response, method, path)), { status: response.status }) as ConnectionRefusal;
  if (flat.field) e.field = flat.field;
  if (flat.error) e.said = flat.error;
  return e;
}

const at = (id: string, tail = "") => `/api/models/connections/${encodeURIComponent(id)}${tail}`;

function oneConnection(v: unknown, method: string, path: string): Connection {
  const c = connectionOf(obj(v).connection);
  if (!c) throw new Error(`${method} ${path} answered without a connection`);
  return c;
}

export async function listConnections(): Promise<ConnectionsAnswer> {
  const d = await door("GET", "/api/models/connections");
  if (!Array.isArray(obj(d).connections)) throw new Error("GET /api/models/connections answered without a connections list");
  return connectionsOf(d);
}

export async function proposeConnection(p: ConnectionProposal): Promise<Connection> {
  return oneConnection(await door("POST", "/api/models/connections", p), "POST", "/api/models/connections");
}

export async function approveConnection(id: string): Promise<Connection> {
  return oneConnection(await door("POST", at(id, "/approve"), {}), "POST", at(id, "/approve"));
}

export async function rejectConnection(id: string, reason: string): Promise<Connection> {
  return oneConnection(await door("POST", at(id, "/reject"), reason ? { reason } : {}), "POST", at(id, "/reject"));
}

export async function removeConnection(id: string): Promise<Connection> {
  return oneConnection(await door("DELETE", at(id)), "DELETE", at(id));
}

export async function checkConnection(id: string): Promise<ConnectionCheck> {
  const o = obj(await door("POST", at(id, "/check"), {}));
  if (typeof o.ok !== "boolean") throw new Error(`POST ${at(id, "/check")} answered without ok`);
  return { ok: o.ok, models: strs(o.models), error: strOrNull(o.error), checked_at: strOrNull(o.checked_at) };
}

/** One real call of one output token. It costs money: only ever on a click. */
export async function checkModel(model: string, connection?: string): Promise<ModelCheck> {
  const o = obj(await door("POST", "/api/models/check", connection ? { model, connection } : { model }));
  if (typeof o.ok !== "boolean") throw new Error("POST /api/models/check answered without ok");
  return {
    model: str(o.model) || model,
    connection: strOrNull(o.connection),
    ok: o.ok,
    status: numOrNull(o.status),
    said: str(o.said),
    latency_ms: numOrNull(o.latency_ms),
  };
}

/* ═══════════════════ Screening controls ═══════════════════ */

export type ScreeningAction = "block" | "flag";
export type Screening = Record<string, ScreeningAction>;

export interface ScreeningControl {
  control: string;
  label: string;
  where: "prompt" | "reply" | "tool_result" | "sink" | string;
  softenable: boolean;
}

export interface ScreeningPreset {
  name: string;
  label: string;
  /** The controls it turns to flag. */
  flags: string[];
}

export interface ScreeningControls {
  controls: ScreeningControl[];
  presets: ScreeningPreset[];
}

function controlOf(v: unknown): ScreeningControl | null {
  const o = obj(v);
  const control = str(o.control);
  if (!control) return null;
  return { control, label: str(o.label) || control, where: str(o.where), softenable: o.softenable === true };
}

/** A preset as the answer may write it: {name, label, screening: {control: "flag"}} or {name, controls: [..]}, in a list or a map by name. */
function presetOf(name: string, v: unknown): ScreeningPreset | null {
  const o = obj(v);
  const n = str(o.name) || str(o.id) || name;
  if (!n) return null;
  // A preset written as a plain list of the controls it flags.
  if (Array.isArray(v)) return strs(v).length ? { name: n, label: n, flags: strs(v) } : null;
  const map = obj(o.screening);
  const flags = Object.keys(map).length ? Object.entries(map).filter(([, a]) => a === "flag").map(([c]) => c) : strs(o.controls).length ? strs(o.controls) : strs(o.flags);
  if (!Object.keys(map).length && !flags.length && !Array.isArray(v)) {
    // A bare map of control -> action.
    const bare = Object.entries(o).filter(([, a]) => a === "flag").map(([c]) => c);
    return bare.length ? { name: n, label: n, flags: bare } : null;
  }
  // A preset that flags nothing is no preset: the button says the service named none.
  return flags.length ? { name: n, label: str(o.label) || n, flags } : null;
}

/** The answer is a list of controls, or {controls, presets}; both are read. */
export function screeningControlsOf(v: unknown): ScreeningControls {
  const list = Array.isArray(v) ? v : obj(v).controls;
  const raw = Array.isArray(v) ? undefined : obj(v).presets;
  const presets: ScreeningPreset[] = Array.isArray(raw)
    ? raw.map((p) => presetOf("", p)).filter((p): p is ScreeningPreset => p !== null)
    : Object.entries(obj(raw))
        .map(([k, p]) => presetOf(k, p))
        .filter((p): p is ScreeningPreset => p !== null);
  return { controls: (Array.isArray(list) ? list : []).map(controlOf).filter((c): c is ScreeningControl => c !== null), presets };
}

export async function listScreeningControls(): Promise<ScreeningControls> {
  const d = await door("GET", "/api/attached/screening-controls");
  if (!Array.isArray(d) && !Array.isArray(obj(d).controls)) throw new Error("GET /api/attached/screening-controls answered without a list of controls");
  return screeningControlsOf(d);
}

/** A policy's `screening`, read defensively: only block or flag, by control. */
export function screeningOf(v: unknown): Screening {
  return Object.fromEntries(Object.entries(obj(v)).filter(([, a]) => a === "block" || a === "flag")) as Screening;
}

/* ═══════════════════ Deployment controls ═══════════════════ */

/** Its own address: `GET /api/controls` is the catalogue's enforcement status (lib/controls-status.ts). */
export const DEPLOYMENT_CONTROLS_PATH = "/api/controls/settings";

export type ControlValue = string | number;

export interface DeploymentControl {
  key: string;
  label: string;
  /** One short line. */
  about: string;
  /** choice: one of `options`; number: a whole number within min and max; list: names separated by commas ("" for none). */
  kind: "choice" | "number" | "list";
  /** kind choice: the values offered, in order. */
  options: { value: string; label: string }[];
  /** kind number: the bounds and the unit ("tries", "seconds" or ""). */
  min: number | null;
  max: number | null;
  unit: string;
  default: ControlValue;
  value: ControlValue;
  /** One of the changes that can take two admins; drawn in their own panel. */
  secondAdmin?: boolean;
  /** Another setting decides this now; kept for what was written before, and not drawn. */
  replaced?: boolean;
}

export interface DeploymentControls {
  controls: DeploymentControl[];
  updated_at: string | null;
  updated_by: string;
}

const valueOf = (v: unknown, kind: "choice" | "number" | "list"): ControlValue | null =>
  kind === "number" ? numOrNull(typeof v === "string" && v.trim() !== "" ? Number(v) : v) : typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : null;

function deploymentControlOf(v: unknown): DeploymentControl | null {
  const o = obj(v);
  const key = str(o.key);
  const kind = o.kind === "number" ? "number" : o.kind === "choice" ? "choice" : o.kind === "list" ? "list" : null;
  if (!key || !kind) return null;
  const options = (Array.isArray(o.options) ? o.options : [])
    .map((x) => {
      const p = obj(x);
      const value = valueOf(p.value, "choice") as string | null;
      return value === null ? null : { value, label: str(p.label) || value };
    })
    .filter((x): x is { value: string; label: string } => x !== null);
  const value = valueOf(o.value, kind);
  const fallback = valueOf(o.default, kind);
  // A row with no value to show, or a choice with nothing to pick, is not drawn as if it were set.
  if (value === null || fallback === null || (kind === "choice" && options.length === 0)) return null;
  return { key, label: str(o.label) || key, about: str(o.about), kind, options, min: numOrNull(o.min), max: numOrNull(o.max), unit: str(o.unit), default: fallback, value, ...(o.second_admin === true ? { secondAdmin: true } : {}), ...(o.replaced === true ? { replaced: true } : {}) };
}

export function deploymentControlsOf(v: unknown): DeploymentControls {
  const o = obj(v);
  return {
    controls: (Array.isArray(o.controls) ? o.controls : []).map(deploymentControlOf).filter((c): c is DeploymentControl => c !== null),
    updated_at: strOrNull(o.updated_at),
    updated_by: str(o.updated_by) || (who(o.updated_by) ?? ""),
  };
}

function controlsAnswer(d: unknown, method: string): DeploymentControls {
  if (!Array.isArray(obj(d).controls)) throw new Error(`${method} ${DEPLOYMENT_CONTROLS_PATH} answered without a list of controls`);
  return deploymentControlsOf(d);
}

export async function readDeploymentControls(): Promise<DeploymentControls> {
  return controlsAnswer(await door("GET", DEPLOYMENT_CONTROLS_PATH), "GET");
}

/** Only the keys that changed; applied at once and written to the audit trail. A refusal carries `field`. */
export async function saveDeploymentControls(changed: Record<string, ControlValue>): Promise<DeploymentControls> {
  return controlsAnswer(await door("POST", DEPLOYMENT_CONTROLS_PATH, changed), "POST");
}
