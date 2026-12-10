import { doorUrl, type Door } from "./pending";

/**
 * The Security area's reads and writes (board api/screening.md): detections, detection counts, alerts, alert rules,
 * the workload register's screening mode, and the run-journal watch.
 *
 * Every call goes through `serve`, which tells three answers apart (board api/console-ia.md section 4, the rule the
 * shell's `ApiError.unavailable` follows):
 *   ok           the service answered with a body
 *   unavailable  the service does not serve this address yet: its own 501, or its router's 404 whose sentence is
 *                "this service has no address ..."
 *   error        any other refusal or fault, with the service's own sentence, the status and the address. A 404 about
 *                a record ("no alert alr_…") is an error, not "unavailable".
 * A screen draws "not available on this service yet" for the second, never a stand-in record.
 *
 * Mode changes are not here: they go through the console's existing `setAttachedPolicy` (lib/api/l2.ts) and
 * `proposePolicyChange` (lib/api/l9.ts), so one agent-policy change has one code path.
 *
 * The readers take each answer defensively: a field the answer leaves out is null (unknown), never a zero.
 */

export type { Door };

export const SECURITY_DOORS = {
  detections: { method: "GET", path: "/api/detections", purpose: "Every screening verdict and tool refusal on record", rows: [] },
  detectionCounts: { method: "GET", path: "/api/detections/counts", purpose: "Detections counted by family and by workload", rows: [] },
  alerts: { method: "GET", path: "/api/alerts", purpose: "Alerts by state", rows: [] },
  alert: { method: "GET", path: "/api/alerts/{id}", purpose: "One alert with its history and counted detections", rows: [] },
  alertAcknowledge: { method: "POST", path: "/api/alerts/{id}/acknowledge", purpose: "Acknowledging an alert", rows: [] },
  alertResolve: { method: "POST", path: "/api/alerts/{id}/resolve", purpose: "Resolving an alert", rows: [] },
  alertRules: { method: "GET", path: "/api/alerts/rules", purpose: "The alert rule of each family", rows: [] },
  alertRulesSave: { method: "PUT", path: "/api/alerts/rules", purpose: "Changing alert rules", rows: [] },
  alertsEvaluate: { method: "POST", path: "/api/alerts/evaluate", purpose: "Checking the alert rules now", rows: [] },
  register: { method: "GET", path: "/api/workloads/register", purpose: "Every agent and application with its screening mode", rows: [] },
  registerOne: { method: "GET", path: "/api/workloads/register/{id}", purpose: "One workload with its screening mode", rows: [] },
  guardrails: { method: "GET", path: "/api/guardrails", purpose: "The injection and exfiltration watch from the run journals", rows: [] },
} as const satisfies Record<string, Door>;

export type SecurityDoorId = keyof typeof SECURITY_DOORS;

export type Served<T> =
  | { state: "ok"; data: T }
  | { state: "unavailable"; door: Door; status: number }
  | { state: "error"; message: string; status?: number; body?: unknown };

const NO_ADDRESS = /^this service has no address /;

/** Whether an answer means "this service does not serve the address", from its status and body only. */
export function isUnavailable(status: number, body: unknown): boolean {
  if (status === 501) return true;
  return status === 404 && NO_ADDRESS.test(saidOf(body));
}

/** The service's own sentence from an error body: `error`, else the framework's `detail` (a string, or `{error}` inside it). */
export function saidOf(body: unknown): string {
  const o = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  if (!o) return "";
  if (typeof o.error === "string") return o.error;
  if (typeof o.detail === "string") return o.detail;
  const d = o.detail && typeof o.detail === "object" ? (o.detail as Record<string, unknown>) : null;
  return d && typeof d.error === "string" ? d.error : "";
}

/** A query with its empty values left out, in the shape `doorUrl` takes. */
function queryOf(query: Record<string, string | number | undefined | null>): Record<string, string | number> {
  return Object.fromEntries(Object.entries(query).filter((e): e is [string, string | number] => e[1] !== undefined && e[1] !== null && e[1] !== ""));
}

/** Ask one door. Never throws. */
export async function serve<T>(
  id: SecurityDoorId,
  opts: { params?: Record<string, string>; query?: Record<string, string | number | undefined | null>; body?: unknown } = {},
): Promise<Served<T>> {
  const door: Door = SECURITY_DOORS[id];
  const init: RequestInit = { method: door.method, cache: "no-store" };
  if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body);
    init.headers = { "content-type": "application/json" };
  }
  let res: Response;
  try {
    res = await globalThis.fetch(doorUrl(door, opts.params, queryOf(opts.query ?? {})), init);
  } catch (e) {
    return { state: "error", message: (e as Error).message || "the request did not reach the server" };
  }
  let body: unknown = null;
  let parsed = true;
  try {
    body = await res.clone().json();
  } catch {
    parsed = false;
  }
  if (isUnavailable(res.status, parsed ? body : null)) return { state: "unavailable", door, status: res.status };
  const where = `${door.method} ${door.path}`;
  if (!res.ok) {
    const said = saidOf(body);
    return { state: "error", message: said ? `${said} (${res.status} from ${where})` : `the service did not answer ${where} (${res.status})`, status: res.status, body };
  }
  if (!parsed) return { state: "error", message: `${where} answered ${res.status} with a body that is not JSON`, status: res.status };
  return { state: "ok", data: body as T };
}

/* ═══════════════════ readers ═══════════════════ */

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const boolOrNull = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

/* ── vocabulary (api/screening.md section 1) ── */

export const PLACES = ["prompt", "tool_result", "reply", "tool_call", "broker_args", "broker_result", "ingest", "embedding"] as const;
export const ACTIONS = ["blocked", "flagged", "monitored", "withheld", "refused"] as const;

export const PLACE_LABEL: Record<string, string> = {
  prompt: "Prompt",
  tool_result: "Tool result",
  reply: "Reply",
  tool_call: "Tool call",
  broker_args: "Tool arguments (broker)",
  broker_result: "Tool result (broker)",
  ingest: "Knowledge ingest",
  embedding: "Embedding input",
};

/** Where the service read a detection from (`source`, api/screening.md section 3), in words. */
export const SOURCE_LABEL: Record<string, string> = {
  events: "Detection record",
  attached_completions: "Agent model call",
  application_completions: "Application model call",
  journal: "Run journal",
};

export const sourceLabel = (source: string | null): string => (source ? SOURCE_LABEL[source] ?? source : "not stated");

/** The alert families as the spec fixes them; an answer's own `label` wins wherever it gives one. */
export const FAMILY_LABEL: Record<string, string> = {
  injection: "Prompt injection and jailbreak",
  sensitive_data: "Secrets and sensitive data",
  hidden_text: "Hidden characters",
  malicious_uri: "Malicious URIs",
  responsible_ai: "Responsible AI filters",
  child_safety: "Child safety",
  virus: "Virus scan",
  screener_unavailable: "Screener could not answer",
  tool_policy: "Tool-use policy",
  other: "Other screening verdicts",
};
export const FAMILIES = Object.keys(FAMILY_LABEL);

export const familyLabel = (family: string, said?: string | null): string => said || FAMILY_LABEL[family] || family;

/** What an action means for the call, in words, and its tone. Monitored is a recorded block that was let through, not a pass. */
export function actionLook(action: string): { label: string; tone: "err" | "warn" | "queue" | "neutral" } {
  switch (action) {
    case "blocked":
      return { label: "blocked", tone: "err" };
    case "refused":
      return { label: "refused", tone: "err" };
    case "withheld":
      return { label: "withheld", tone: "warn" };
    case "flagged":
      return { label: "flagged", tone: "warn" };
    case "monitored":
      return { label: "monitored", tone: "queue" };
    default:
      return { label: action || "not stated", tone: "neutral" };
  }
}

/* ── screening mode ── */

export type ScreeningMode = "enforce" | "monitor";
export const SCREENING_MODES: readonly ScreeningMode[] = ["enforce", "monitor"];
export const MODE_LABEL: Record<ScreeningMode, string> = { enforce: "Enforce", monitor: "Monitor" };

/** The owner's rule, in the one line every screen that sets a mode shows. */
export const MONITOR_RULE = "Monitor only stops blocking: every verdict is still screened, recorded and alerted on. Child safety always blocks.";

export function modeOf(v: unknown): ScreeningMode | null {
  return v === "enforce" || v === "monitor" ? v : null;
}

/**
 * One workload's screening mode as the register states it (GET /api/workloads/register, `screening_mode`, resolved by
 * the service from the policy). Null means the workload's kind has no screening mode on this service yet
 * (applications until their policy carries one): it is shown as not stated, never as enforce.
 */
export interface WorkloadMode {
  id: string;
  name: string;
  kind: "agent" | "application";
  mode: ScreeningMode | null;
  /** Approved: a change is a reviewed policy change. Proposed: a change applies at once. Null: not stated. */
  approved: boolean | null;
  blocked: boolean;
  retired: boolean;
}

export function workloadModeOf(v: unknown): WorkloadMode | null {
  const o = obj(v);
  const id = str(o.id);
  const kind = str(o.kind);
  // A declared workload is run by another workload (its runner); its screening is the runner's.
  if (!id || (kind !== "agent" && kind !== "application")) return null;
  const state = str(obj(o.approval).state) || str(o.state);
  return {
    id,
    name: str(o.name) || id,
    kind,
    mode: modeOf(o.screening_mode),
    approved: state === "approved" ? true : state === "awaiting" || state === "proposed" ? false : null,
    blocked: Boolean(o.blocked),
    retired: Boolean(o.retired),
  };
}

export function workloadModesOf(body: unknown): WorkloadMode[] | null {
  const list = obj(body).workloads;
  if (!Array.isArray(list)) return null;
  return list.map(workloadModeOf).filter((w): w is WorkloadMode => w !== null);
}

/**
 * How a mode change is made, and its body: an agent awaiting approval is changed at once (`setAttachedPolicy`, PATCH
 * /api/attached); an approved one, or one whose approval is not stated, through a reviewed policy change
 * (`proposePolicyChange`, POST /api/policy/changes). Null for an application: this service has no address that
 * changes an application's mode yet.
 */
export function modeChange(w: Pick<WorkloadMode, "id" | "kind" | "approved">, mode: ScreeningMode, reason: string):
  | { via: "now"; body: { id: string; screening_mode: ScreeningMode } }
  | { via: "review"; body: { target: { kind: "attached"; id: string }; proposed: { screening_mode: ScreeningMode }; effective_at: null; reason: string } }
  | null {
  if (w.kind !== "agent") return null;
  if (w.approved === false) return { via: "now", body: { id: w.id, screening_mode: mode } };
  return { via: "review", body: { target: { kind: "attached", id: w.id }, proposed: { screening_mode: mode }, effective_at: null, reason } };
}

/**
 * After a change the service accepted, read the workload again and say whether the mode it states now is the one asked
 * for: "" when it is, else the plain sentence. An accepted change that did not take is shown, never assumed to have.
 */
export async function modeNotApplied(id: string, asked: ScreeningMode): Promise<string> {
  const got = await serve<{ screening_mode?: unknown }>("registerOne", { params: { id } });
  if (got.state === "unavailable") return `The change was accepted, but this service cannot show the mode it now holds (${got.door.method} ${got.door.path} answered ${got.status}).`;
  if (got.state === "error") return `The change was accepted, but the mode could not be read back: ${got.message}`;
  const now = modeOf(got.data?.screening_mode);
  return now === asked ? "" : `The service accepted the change but still states ${now ? MODE_LABEL[now].toLowerCase() : "no mode"} for ${id}.`;
}

/**
 * Whether a proposed policy change's diff (what the reviewer is shown) carries the screening mode. A service whose
 * attached-agent review does not know the field leaves it out of the diff while keeping it in the change, so the
 * reviewer would approve a mode change they cannot see: the console treats that as a failure, never as "proposed".
 */
export function reviewShowsMode(change: unknown): boolean {
  const changes = obj(obj(change).diff).changes;
  return Array.isArray(changes) && changes.some((c) => obj(c).field === "screening_mode");
}

/** The sentence for a mode change the reviewer would not see. */
export const MODE_HIDDEN_FROM_REVIEW =
  "This service's review does not show the screening mode to the reviewer, so the change was not counted as proposed. Reject it on Policy.";

/* ── detections ── */

export interface Detection {
  id: string;
  at: string | null;
  source: string | null;
  workload: string;
  run: string | null;
  completion: string | null;
  place: string;
  control: string;
  family: string;
  action: string;
  /** Null: a legacy row that did not record the mode. */
  mode: ScreeningMode | null;
  softened: boolean | null;
  reasons: string[];
  detail: Record<string, unknown>;
}

export function detectionOf(v: unknown): Detection | null {
  const o = obj(v);
  const id = typeof o.id === "number" ? String(o.id) : str(o.id);
  const control = str(o.control);
  if (!id || !control) return null;
  return {
    id,
    at: strOrNull(o.at),
    source: strOrNull(o.source),
    workload: str(o.workload_id) || str(o.workload),
    run: strOrNull(o.run_id),
    completion: strOrNull(o.completion_id),
    place: str(o.place),
    control,
    family: str(o.family),
    action: str(o.action),
    mode: modeOf(o.mode),
    softened: boolOrNull(o.softened),
    reasons: arr(o.reasons).filter((r): r is string => typeof r === "string" && r !== ""),
    detail: obj(o.detail),
  };
}

export interface DetectionPage {
  detections: Detection[];
  /** How many are on this page, as the service counts them; null when it does not say. */
  count: number | null;
  /** The cursor for the next (older) page, or null when this is the last. */
  next: string | null;
}

export function detectionPageOf(body: unknown): DetectionPage | null {
  const o = obj(body);
  const list = Array.isArray(o.detections) ? o.detections : o.items;
  if (!Array.isArray(list)) return null;
  return {
    detections: list.map(detectionOf).filter((d): d is Detection => d !== null),
    count: numOrNull(o.count),
    next: strOrNull(o.next),
  };
}

export const FILTER_KEYS = ["family", "place", "control", "action", "workload", "mode"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type DetectionFilters = Record<FilterKey, string>;
export const NO_FILTERS: DetectionFilters = { family: "", place: "", control: "", action: "", workload: "", mode: "" };

/** The filters as the query the service reads; an empty filter is left out. */
export function filterQuery(f: DetectionFilters, before?: string | null): Record<string, string> {
  const q: Record<string, string> = {};
  for (const k of FILTER_KEYS) if (f[k].trim()) q[k] = f[k].trim();
  if (before) q.before = before;
  return q;
}

/** The filters read back from an address's query; unknown keys ignored. */
export function filtersFromSearch(search: string): DetectionFilters {
  const p = new URLSearchParams(search);
  return Object.fromEntries(FILTER_KEYS.map((k) => [k, p.get(k) ?? ""])) as DetectionFilters;
}

/** How many filters are set. */
export const filterCount = (f: DetectionFilters): number => FILTER_KEYS.filter((k) => f[k].trim()).length;

/** Values to offer for a free filter: what is on screen and what is known elsewhere, the chosen one always kept. */
export function optionsFrom(values: readonly string[], chosen: string): string[] {
  return [...new Set([...values, chosen].filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/* ── detection counts ── */

export interface FamilyCount {
  family: string;
  label: string;
  blocked: number | null;
  flagged: number | null;
  monitored: number | null;
  withheld: number | null;
  refused: number | null;
  total: number | null;
}

export interface DetectionCounts {
  since: string | null;
  until: string | null;
  families: FamilyCount[];
  workloads: { workload: string; total: number | null; byFamily: Record<string, number> }[];
}

export function detectionCountsOf(body: unknown): DetectionCounts | null {
  const o = obj(body);
  if (!Array.isArray(o.families)) return null;
  return {
    since: strOrNull(o.since),
    until: strOrNull(o.until),
    families: o.families
      .map(obj)
      .filter((f) => str(f.family))
      .map((f) => ({
        family: str(f.family),
        label: familyLabel(str(f.family), strOrNull(f.label)),
        blocked: numOrNull(f.blocked),
        flagged: numOrNull(f.flagged),
        monitored: numOrNull(f.monitored),
        withheld: numOrNull(f.withheld),
        refused: numOrNull(f.refused),
        total: numOrNull(f.total),
      })),
    workloads: arr(o.workloads)
      .map(obj)
      .filter((w) => str(w.workload_id))
      .map((w) => ({
        workload: str(w.workload_id),
        total: numOrNull(w.total),
        byFamily: Object.fromEntries(Object.entries(obj(w.by_family)).filter((e): e is [string, number] => typeof e[1] === "number")),
      })),
  };
}

/* ── alerts ── */

export type AlertState = "open" | "acknowledged" | "resolved";
export const ALERT_STATES: readonly AlertState[] = ["open", "acknowledged", "resolved"];
const ALERT_STATE_SET = new Set<string>(ALERT_STATES);

export interface AlertAct {
  by: string;
  at: string | null;
  note: string;
}

export interface Alert {
  id: string;
  family: string;
  label: string;
  workload: string | null;
  /** Who the alert is about, in words: the workload, every workload (a deployment-wide rule), or no workload. */
  whom: string;
  state: AlertState | null;
  severity: string | null;
  threshold: number | null;
  windowMin: number | null;
  count: number | null;
  firstAt: string | null;
  lastAt: string | null;
  openedAt: string | null;
  acknowledged: AlertAct | null;
  resolved: AlertAct | null;
}

function actOf(v: unknown): AlertAct | null {
  if (!v || typeof v !== "object") return null;
  const o = obj(v);
  return { by: str(o.by_email) || str(o.by_name) || str(o.by_sub) || "not stated", at: strOrNull(o.at), note: str(o.note) };
}

/** An alert's subject in words (api/screening.md section 6: `scope` is workload, deployment or no_workload). */
export function alertWhom(workload: string | null, scope: string): string {
  if (workload) return workload;
  if (scope === "no_workload") return "no workload (the service's own calls)";
  if (scope === "deployment") return "every workload";
  return "workload not stated";
}

/** A detection's workload in words: null on the service means a verdict tied to no workload. */
export const detectionWhom = (workload: string): string => workload || "no workload";

export function alertOf(v: unknown): Alert | null {
  const o = obj(v);
  const id = str(o.id);
  if (!id) return null;
  const state = str(o.state);
  const family = str(o.family);
  return {
    id,
    family,
    label: familyLabel(family, strOrNull(o.label)),
    workload: strOrNull(o.workload_id),
    whom: alertWhom(strOrNull(o.workload_id), str(o.scope)),
    state: ALERT_STATE_SET.has(state) ? (state as AlertState) : null,
    severity: strOrNull(o.severity),
    threshold: numOrNull(o.threshold),
    windowMin: numOrNull(o.window_min),
    count: numOrNull(o.count),
    firstAt: strOrNull(o.first_at),
    lastAt: strOrNull(o.last_at),
    openedAt: strOrNull(o.opened_at),
    acknowledged: actOf(o.acknowledged),
    resolved: actOf(o.resolved),
  };
}

export function alertsOf(body: unknown): Alert[] | null {
  const o = obj(body);
  const list = Array.isArray(o.alerts) ? o.alerts : o.items;
  if (!Array.isArray(list)) return null;
  return list.map(alertOf).filter((a): a is Alert => a !== null);
}

export interface AlertDetail extends Alert {
  history: { at: string | null; action: string; by: string; note: string }[];
  detections: Detection[];
}

export function alertDetailOf(body: unknown): AlertDetail | null {
  const a = alertOf(body);
  if (!a) return null;
  const o = obj(body);
  return {
    ...a,
    history: arr(o.history).map(obj).map((h) => ({ at: strOrNull(h.at), action: str(h.action), by: str(h.by_email) || str(h.by_sub), note: str(h.note) })),
    detections: arr(o.detections).map(detectionOf).filter((d): d is Detection => d !== null),
  };
}

/** The acts a person may take on an alert in its state: acknowledge an open one, resolve one not yet resolved. */
export function alertActs(state: AlertState | null): { acknowledge: boolean; resolve: boolean } {
  return { acknowledge: state === "open", resolve: state === "open" || state === "acknowledged" };
}

export const SEVERITY_TONE: Record<string, "err" | "warn" | "neutral"> = { critical: "err", error: "err", warning: "warn" };

/** What a sweep (POST /api/alerts/evaluate) did, in one line: skipped when another sweep held the lock. */
export function sweepLine(opened: number | null, updated: number | null, skipped: string): string {
  if (skipped) return `Not checked: ${skipped}.`;
  return opened === null || updated === null ? "Checked." : `Checked: ${opened} opened, ${updated} updated.`;
}

/** The longest note the service takes on an acknowledge or a resolve. */
export const NOTE_MAX = 500;

/* ── alert rules ── */

export const SEVERITIES = ["warning", "error", "critical"] as const;
export const RULE_SCOPES = ["workload", "deployment"] as const;

export interface RuleValues {
  enabled: boolean | null;
  threshold: number | null;
  windowMin: number | null;
  severity: string | null;
  per: string | null;
}

export interface AlertRule extends RuleValues {
  family: string;
  label: string;
  defaults: RuleValues | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

function valuesOf(o: Record<string, unknown>): RuleValues {
  return { enabled: boolOrNull(o.enabled), threshold: numOrNull(o.threshold), windowMin: numOrNull(o.window_min), severity: strOrNull(o.severity), per: strOrNull(o.per) };
}

export function alertRuleOf(v: unknown): AlertRule | null {
  const o = obj(v);
  const family = str(o.family);
  if (!family) return null;
  return {
    family,
    label: familyLabel(family, strOrNull(o.label)),
    ...valuesOf(o),
    defaults: o.default && typeof o.default === "object" ? valuesOf(obj(o.default)) : null,
    updatedAt: strOrNull(o.updated_at),
    updatedBy: strOrNull(o.updated_by),
  };
}

export function alertRulesOf(body: unknown): AlertRule[] | null {
  const list = obj(body).rules;
  if (!Array.isArray(list)) return null;
  return list.map(alertRuleOf).filter((r): r is AlertRule => r !== null);
}

/**
 * Families whose rule cannot be turned off: child safety (contracts/06 section 6, invariant 4: it blocks in every mode,
 * and its alert rule cannot be disabled). The console never offers or sends `enabled: false` for them.
 */
export const ALWAYS_ON_FAMILIES: ReadonlySet<string> = new Set(["child_safety"]);

/** A rule as edited, checked as the service will: the first problem in words, or "" when it may be saved. */
export function ruleProblem(r: Pick<RuleValues, "threshold" | "windowMin">): string {
  if (r.threshold === null || !Number.isInteger(r.threshold) || r.threshold < 1 || r.threshold > 1000) return "The count must be a whole number from 1 to 1000.";
  if (r.windowMin === null || !Number.isInteger(r.windowMin) || r.windowMin < 1 || r.windowMin > 1440) return "The window must be a whole number of minutes from 1 to 1440.";
  return "";
}

type RuleBody = Partial<{ enabled: boolean; threshold: number; window_min: number; severity: string; per: string }>;

/** Only what changed, as the body PUT /api/alerts/rules takes ({"<family>": {key: value}}); empty when nothing did. */
export function changedRules(edited: readonly AlertRule[], stored: readonly AlertRule[]): Record<string, RuleBody> {
  const was = new Map(stored.map((r) => [r.family, r]));
  const out: Record<string, RuleBody> = {};
  for (const r of edited) {
    const s = was.get(r.family);
    if (!s) continue;
    const c: RuleBody = {};
    if (r.enabled !== null && r.enabled !== s.enabled && !(r.enabled === false && ALWAYS_ON_FAMILIES.has(r.family))) c.enabled = r.enabled;
    if (r.threshold !== null && r.threshold !== s.threshold) c.threshold = r.threshold;
    if (r.windowMin !== null && r.windowMin !== s.windowMin) c.window_min = r.windowMin;
    if (r.severity !== null && r.severity !== s.severity) c.severity = r.severity;
    if (r.per !== null && r.per !== s.per) c.per = r.per;
    if (Object.keys(c).length) out[r.family] = c;
  }
  return out;
}

/** A rule put back to the service's default values (only those it states). */
export function resetRule(r: AlertRule): AlertRule {
  if (!r.defaults) return r;
  const d = r.defaults;
  return {
    ...r,
    enabled: d.enabled ?? r.enabled,
    threshold: d.threshold ?? r.threshold,
    windowMin: d.windowMin ?? r.windowMin,
    severity: d.severity ?? r.severity,
    per: d.per ?? r.per,
  };
}
