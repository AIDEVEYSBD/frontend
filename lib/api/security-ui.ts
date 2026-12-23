import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { doorUrl, type Door } from "./pending";
import { ApiError, getJson, sendJson } from "./shell";

/* ═══════════════════ dollars ═══════════════════ */

/**
 * A non-zero amount too small for the six places the service records, in words ("under $0.000001"); null for 0 or any
 * amount six places can show. Every dollar figure on this team's pages goes through it, so none rounds to a false $0.
 */
export function tooSmallUsd(v: number): string | null {
  if (v === 0 || Math.abs(v) >= 0.0000005) return null;
  return v < 0 ? "−(under $0.000001)" : "under $0.000001";
}

/** Dollars as the API states them: below $100 every priced digit is kept (to six places, zeros past the cents dropped), so $0.015 never reads as $0.01. */
export const fmtUsd = (c: number): string => {
  if (c === 0) return "$0.00";
  // The sign goes before the dollar sign ("−$0.50"); an amount too small for six places is said to be so, never "$0.00".
  const sign = c < 0 ? "−" : "";
  const a = Math.abs(c);
  const small = tooSmallUsd(c);
  if (small) return small;
  if (a >= 100) return `${sign}$${Math.round(a).toLocaleString("en-GB")}`;
  const [whole, frac] = a.toFixed(6).split(".");
  return `${sign}$${whole}.${frac.replace(/0+$/, "").padEnd(2, "0")}`;
};

/** Dollars to the millionth, trailing zeros dropped ("$0.002", "−$1.5"); 0 is "$0"; an amount below six places says so. */
export function exactUsd(v: number): string {
  const small = tooSmallUsd(v);
  if (small) return small;
  return `${v < 0 ? "−" : ""}$${Number(Math.abs(v).toFixed(6)).toString()}`;
}

/**
 * The Security area's addresses and readers (board api/screening.md): detections, detection counts, alerts, alert
 * rules, the workload register's screening mode, and the run-journal watch.
 *
 * Reads and writes go through the shell's one data layer (lib/api/shell.ts `getJson` / `sendJson`, read on a page by
 * `useResource`), so every failure is an `ApiError` and "not available on this service yet" is the shell's one rule
 * (`ApiError.unavailable`: the service's own 501, or its router's 404 whose sentence is "this service has no address
 * ..."). A 404 about a record ("no alert alr_…") is a real failure with the service's sentence, never "unavailable". A
 * screen draws the unavailable state for the second, never a stand-in record.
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
  screenerHealth: { method: "GET", path: "/api/screener/health", purpose: "Whether the deployment's screener answers now", rows: [] },
  workloadControls: { method: "GET", path: "/api/controls/workload/{id}", purpose: "The controls in force for one workload and where each value comes from", rows: [] },
  policyTargets: { method: "GET", path: "/api/policy/targets", purpose: "What a policy change may target, and its fields", rows: [] },
  workloadRules: { method: "GET", path: "/api/alerts/rules/workload/{id}", purpose: "Each family's alert rule for one workload, with its override", rows: [] },
  workloadRulesSave: { method: "PUT", path: "/api/alerts/rules/workload/{id}", purpose: "Changing one workload's alert-rule overrides", rows: [] },
} as const satisfies Record<string, Door>;

export type SecurityDoorId = keyof typeof SECURITY_DOORS;

/** A query with its empty values left out, in the shape `doorUrl` takes. */
function queryOf(query: Record<string, string | number | undefined | null>): Record<string, string | number> {
  return Object.fromEntries(Object.entries(query).filter((e): e is [string, string | number] => e[1] !== undefined && e[1] !== null && e[1] !== ""));
}

/** One door's address, its `{id}` filled and its empty query values left out: what `useResource` and `getJson` ask. */
export function securityPath(id: SecurityDoorId, opts: { params?: Record<string, string>; query?: Record<string, string | number | undefined | null> } = {}): string {
  return doorUrl(SECURITY_DOORS[id], opts.params, queryOf(opts.query ?? {}));
}

/** A write to one door through the shell's `sendJson`: resolves with the answer, rejects with the service's `ApiError`. */
export function sendTo<T = unknown>(id: SecurityDoorId, opts: { params?: Record<string, string>; body?: unknown } = {}): Promise<T> {
  const door = SECURITY_DOORS[id];
  return sendJson<T>(door.method as "POST" | "PUT" | "PATCH" | "DELETE", securityPath(id, { params: opts.params }), opts.body);
}

/**
 * A reader for `useResource` that refuses an answer of the wrong shape with a plain sentence naming the address,
 * instead of drawing nothing: `readOr(detectionPageOf, "GET /api/detections", "a list of detections")`.
 */
export function readOr<T>(read: (body: unknown) => T | null, at: string, what: string): (body: unknown) => T {
  return (body) => {
    const got = read(body);
    if (got === null) throw new Error(`${at} answered without ${what}`);
    return got;
  };
}

/** One line for a failed write, as a dialog shows it: the unavailable state names the address; any other failure is the service's sentence. */
export function failureLine(e: ApiError): string {
  return e.unavailable ? `Not available on this service yet (${e.method} ${e.path.split("?")[0]} answered ${e.status}).` : e.text;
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
  service_model_calls: "Saros's own model call",
  authz_decisions: "Authorization decision",
};

export const sourceLabel = (source: string | null): string => (source ? SOURCE_LABEL[source] ?? source : "not stated");

/**
 * Every detection and alert family the service names (api/screening.md section 1, migration 0131, and the families
 * 0132 adds: the outside controls of W2-8, write tools, routing, datasets, placement, and the alert-only families),
 * in words. An answer's own `label` wins wherever it gives one, and a family not listed here is shown by its own
 * name, never dropped.
 */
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
  vertex_floor: "Vertex AI floor settings (outside Saros)",
  vertex_inline_armor: "Model Armor inline on Vertex AI (outside Saros)",
  vertex_safety: "Vertex AI safety filters (outside Saros)",
  llm_firewall: "LLM firewall (outside Saros)",
  write_tools: "Write tools refused",
  routing_denied: "Refused by a routing rule",
  dataset: "Dataset not approved",
  wrong_placement: "Wrong environment",
  extraction: "Extraction and probing",
  authorization: "Authorization refusals",
  budget: "Budget and limit refusals",
  budget_near: "80% of the spending limit used",
  budget_unseen: "Calls the spending limit cannot count",
  child_safety_unchecked: "Child safety not checked",
  model_clearance: "Model not cleared",
  routing_drift: "Routing drift",
  evidence_tamper: "Evidence tampering",
  privileged_use: "Privileged use (break-glass)",
  source_concentration: "Source concentration",
  loop: "Repeated calls (loop)",
  outside_control: "Blocked outside Saros",
  routing: "Routing rule refusals",
  placement: "Wrong placement",
  build: "Undeclared or changed build",
  access: "Authorization refusals",
  validation: "Failed schema validations",
  config_drift: "Controls differ from their recorded version",
  workload_drift: "Calls drifted from the approved baseline",
};
export const FAMILIES = Object.keys(FAMILY_LABEL);

export const familyLabel = (family: string, said?: string | null): string => said || FAMILY_LABEL[family] || family;

/** The families to offer in a filter: every family the console knows, then any the service named that it does not, by name. */
export function familyOptions(named: readonly string[]): string[] {
  return [...FAMILIES, ...[...new Set(named.filter((f) => f && !(f in FAMILY_LABEL)))].sort()];
}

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
      return { label: "went through, flagged", tone: "queue" };
    default:
      return { label: action || "not stated", tone: "neutral" };
  }
}

/** A detection let through because its app is on Monitor and alert: the call went on. */
export const letThrough = (d: { action: string }): boolean => d.action === "monitored";

/** One of those that Enforce lets through too: a page read after outside content (the service's NOTED_REASON). */
export const onlyNoted = (d: { action: string; reasons: string[] }): boolean => letThrough(d) && d.reasons.includes("Noted only.");

/** Somebody opened a page of Saros their role does not cover: on record like every refusal, and nothing out of the ordinary. */
export const noAccessToRead = (d: { action: string; source?: string | null; detail?: Record<string, unknown> }): boolean =>
  d.source === "authz_decisions" && d.action === "refused" && d.detail?.app === "saros" && d.detail?.action === "view";

/** What such a row says in place of the rule's own words, which its details keep. */
export const NO_ACCESS_TO_READ = "Opened a page their role does not cover";

/** One detection's action in words: a call let through is never said as stopped, and one nobody screened never as clean. */
export function detectionLook(d: { action: string; family: string; source?: string | null; detail?: Record<string, unknown> }): ReturnType<typeof actionLook> {
  if (noAccessToRead(d)) return { label: "no access", tone: "neutral" };
  if (letThrough(d) && d.family === "screener_unavailable") return { label: "went through, not screened", tone: "warn" };
  return actionLook(d.action);
}

/** One detection's family in words; the names that say "refused" say what was seen instead when the call went through. */
export function detectionFamily(d: { action: string; family: string }): string {
  if (letThrough(d) && d.family === "write_tools") return "Write tool used";
  return familyLabel(d.family);
}

/* ── screening mode ── */

export type ScreeningMode = "enforce" | "monitor";
export const SCREENING_MODES: readonly ScreeningMode[] = ["enforce", "monitor"];
export const MODE_LABEL: Record<ScreeningMode, string> = { enforce: "Enforce", monitor: "Monitor and alert" };

/** What each mode does, in the owner's one line (every screen that names a mode uses these). */
export const MODE_SAYS: Record<ScreeningMode, string> = {
  monitor: "Saros records, flags and alerts. It never refuses, holds or changes a call because of its content.",
  enforce: "Saros refuses, holds or masks calls that break a content or risk rule.",
};

/** What applies whichever mode is chosen. Child safety depends on the screener: components/screening-state.tsx says it beside this. */
export const MODE_ALWAYS = "In both: keys, access, limits a person set and Stop always apply.";

/**
 * The one line a screening card carries about what is screened outside Saros (W2-8): the provider's own safety filters
 * and ABB's LLM firewall can refuse a call before or after Saros sees it, and Saros records those refusals as
 * detections of their own families (vertex_safety, vertex_floor, vertex_inline_armor, llm_firewall). Monitor mode does
 * not soften them: they are not Saros's to let through.
 */
export const OUTSIDE_BLOCKS_LINE = "Also screened outside Saros: the model provider's safety filters and the LLM firewall can refuse a call in either mode; Saros records each such refusal as a detection.";

/** The owner's rule, in the one line every screen that sets a mode shows. */
export const MONITOR_RULE = "Monitor and alert: what screening finds is recorded and alerted on, and no call is stopped for its content.";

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
  /** Nobody chose a mode (its `enforcement` says so): `mode` is then only what is in effect meanwhile. */
  unchosen?: boolean;
  /** Approved: a change is a reviewed policy change. Proposed: a change applies at once. Null: not stated. */
  approved: boolean | null;
  blocked: boolean;
  retired: boolean;
  /**
   * The per-family modes the policy sets (`screening_modes`, RW-30), the families it leaves out following `mode`;
   * null when the register does not state the field (a service that does not serve it: unknown, never "none set").
   */
  modes: Record<string, ScreeningMode> | null;
}

/** The families a workload's policy may set a mode for (contracts/16 section 11.9); child safety is always enforce. */
export const SCREENING_FAMILIES = ["injection", "sensitive_data", "hidden_text", "malicious_uri", "responsible_ai", "virus", "tool_policy", "child_safety"] as const;
export const FIXED_ENFORCE: ReadonlySet<string> = new Set(["child_safety"]);

/** A `screening_modes` value as stored: family to mode; anything else left out. Null when the field is absent. */
export function modesOf(v: unknown): Record<string, ScreeningMode> | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, ScreeningMode] => modeOf(e[1]) !== null));
}

export interface FamilyModeRow {
  family: string;
  label: string;
  /** The mode this family screens in: its own, else the workload's; null when the workload's mode is not stated. */
  mode: ScreeningMode | null;
  /** The policy sets this family's mode itself (not following the workload's). */
  own: boolean;
  /** Child safety: always enforce, no switch. */
  fixed: boolean;
}

/** Each family's mode for one workload: the families the console knows, then any other the policy names, by name. */
export function familyModeRows(workloadMode: ScreeningMode | null, modes: Record<string, ScreeningMode>): FamilyModeRow[] {
  const families = [...SCREENING_FAMILIES, ...Object.keys(modes).filter((f) => !(SCREENING_FAMILIES as readonly string[]).includes(f)).sort()];
  return families.map((family) => {
    const fixed = FIXED_ENFORCE.has(family);
    const own = !fixed && family in modes;
    return { family, label: familyLabel(family), mode: fixed ? "enforce" : own ? modes[family] : workloadMode, own, fixed };
  });
}

/** Only the families whose mode the edit changed, as the body field `screening_modes` takes; child safety never sent. */
export function changedFamilyModes(stored: Record<string, ScreeningMode>, edited: Record<string, ScreeningMode>): Record<string, ScreeningMode> {
  return Object.fromEntries(Object.entries(edited).filter(([f, m]) => !FIXED_ENFORCE.has(f) && stored[f] !== m));
}

/**
 * Whether the service has a reviewed door for a policy field of a kind of workload: `GET /api/policy/targets` lists a
 * target of that kind whose fields include it. An application's screening mode has no target at I1, so its change
 * stays disabled with the reason until the service lists one.
 */
export function policyDoorFor(targets: { targets: { kind: string; fields: string[] }[] } | null | undefined, kind: "attached" | "application", field: string): boolean {
  return Boolean(targets?.targets.some((t) => t.kind === kind && t.fields.includes(field)));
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
    ...(obj(o.enforcement).chosen === false ? { unchosen: true } : {}),
    approved: state === "approved" ? true : state === "awaiting" || state === "proposed" ? false : null,
    blocked: Boolean(o.blocked),
    retired: Boolean(o.retired),
    modes: modesOf(o.screening_modes),
  };
}

export function workloadModesOf(body: unknown): WorkloadMode[] | null {
  return registerOf(body)?.workloads ?? null;
}

/** The register with whether it was narrowed to the reader's scope (W2-6 `scoped`; null when not said). */
export function registerOf(body: unknown): { workloads: WorkloadMode[]; scoped: boolean | null } | null {
  const o = obj(body);
  if (!Array.isArray(o.workloads)) return null;
  return { workloads: o.workloads.map(workloadModeOf).filter((w): w is WorkloadMode => w !== null), scoped: boolOrNull(o.scoped) };
}

/** The policy fields a screening change carries: the workload's mode, and the families whose mode it sets. */
export type ModeFields = { screening_mode?: ScreeningMode; screening_modes?: Record<string, ScreeningMode> };

/**
 * How a screening change is made, and its body. An agent awaiting approval is changed at once (`setAttachedPolicy`,
 * PATCH /api/attached). An approved agent, or one whose approval is not stated, through a reviewed policy change
 * (`proposePolicyChange`, POST /api/policy/changes), in either direction: an approved policy is bound to its approved
 * digest, so relaxing to monitor and tightening back to enforce both change what was approved. An application only
 * through review, and only when the service lists an application target that takes the field (`applicationDoor`);
 * null otherwise (no address changes an application's mode yet).
 */
export function screeningChange(w: Pick<WorkloadMode, "id" | "kind" | "approved">, proposed: ModeFields, reason: string, applicationDoor = false):
  | { via: "now"; body: { id: string } & ModeFields }
  | { via: "review"; body: { target: { kind: "attached" | "application"; id: string }; proposed: ModeFields; effective_at: null; reason: string } }
  | null {
  if (w.kind === "application") return applicationDoor ? { via: "review", body: { target: { kind: "application", id: w.id }, proposed, effective_at: null, reason } } : null;
  if (w.approved === false) return { via: "now", body: { id: w.id, ...proposed } };
  return { via: "review", body: { target: { kind: "attached", id: w.id }, proposed, effective_at: null, reason } };
}

/** `screeningChange` for the workload's mode alone. */
export function modeChange(w: Pick<WorkloadMode, "id" | "kind" | "approved">, mode: ScreeningMode, reason: string, applicationDoor = false) {
  return screeningChange(w, { screening_mode: mode }, reason, applicationDoor);
}

/**
 * After a change the service accepted, read the workload again and say whether the mode it states now is the one asked
 * for: "" when it is, else the plain sentence. An accepted change that did not take is shown, never assumed to have.
 */
export async function modeNotApplied(id: string, asked: ScreeningMode): Promise<string> {
  let body: { screening_mode?: unknown };
  try {
    body = await getJson<{ screening_mode?: unknown }>(securityPath("registerOne", { params: { id } }));
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    if (e.unavailable) return `The change was accepted, but this service cannot show the mode it now holds (${e.method} ${SECURITY_DOORS.registerOne.path} answered ${e.status}).`;
    return `The change was accepted, but the mode could not be read back: ${e.text}`;
  }
  const now = modeOf(body?.screening_mode);
  return now === asked ? "" : `The service accepted the change but still states ${now ? MODE_LABEL[now].toLowerCase() : "no mode"} for ${id}.`;
}

/**
 * Whether a proposed policy change's diff (what the reviewer is shown) carries the screening mode. A service whose
 * attached-agent review does not know the field leaves it out of the diff while keeping it in the change, so the
 * reviewer would approve a mode change they cannot see: the console treats that as a failure, never as "proposed".
 */
export function reviewShowsMode(change: unknown, field: "screening_mode" | "screening_modes" = "screening_mode"): boolean {
  const changes = obj(obj(change).diff).changes;
  return Array.isArray(changes) && changes.some((c) => obj(c).field === field);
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
  /** `run` is null because the reader can't see the run, not because there was none. */
  runsHidden?: boolean;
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
  /** The policy or rule the verdict rests on (0132 `policy_ref`); null when the row does not name one. */
  policyRef: string | null;
  /** Where the verdict was enforced (0132 `enforcement_point`: a Saros door, or an outside control); null when not named. */
  enforcementPoint: string | null;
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
    ...(o.runs_hidden === true ? { runsHidden: true } : {}),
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
    policyRef: strOrNull(o.policy_ref),
    enforcementPoint: strOrNull(o.enforcement_point),
  };
}

export interface DetectionPage {
  detections: Detection[];
  /** How many are on this page, as the service counts them; null when it does not say. */
  count: number | null;
  /** The cursor for the next (older) page, or null when this is the last. */
  next: string | null;
  /** The list was narrowed to what the reader may see (W2-6 `scoped`); null when the answer does not say. */
  scoped: boolean | null;
}

export function detectionPageOf(body: unknown): DetectionPage | null {
  const o = obj(body);
  const list = Array.isArray(o.detections) ? o.detections : o.items;
  if (!Array.isArray(list)) return null;
  return {
    detections: list.map(detectionOf).filter((d): d is Detection => d !== null),
    count: numOrNull(o.count),
    next: strOrNull(o.next),
    scoped: boolOrNull(o.scoped),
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
  /** The counts were narrowed to what the reader may see (W2-6 `scoped`); null when the answer does not say. */
  scoped: boolean | null;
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
    scoped: boolOrNull(o.scoped),
  };
}

/**
 * One workload's detections in the counts' window. The service lists every workload with a detection, so after a good
 * read a workload it leaves out had none (0). That holds only for an answer that covers every workload: when the
 * answer says it was narrowed to what the reader may see (`scoped: true`), a workload it leaves out is unknown (null).
 */
export function workloadCount(counts: Pick<DetectionCounts, "workloads" | "scoped">, id: string): number | null {
  const row = counts.workloads.find((w) => w.workload === id);
  if (row) return row.total;
  return counts.scoped === true ? null : 0;
}

/** What an empty list says: "None you can see." when the service narrowed it to the reader's scope, else the plain line. */
export function emptyLine(scoped: boolean | null | undefined, plain: string): string {
  return scoped === true ? "None you can see." : plain;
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
  return alertListOf(body)?.alerts ?? null;
}

/** The alerts answer with whether it was narrowed to the reader's scope (W2-6 `scoped`; null when not said). */
export function alertListOf(body: unknown): { alerts: Alert[]; scoped: boolean | null } | null {
  const o = obj(body);
  const list = Array.isArray(o.alerts) ? o.alerts : o.items;
  if (!Array.isArray(list)) return null;
  return { alerts: list.map(alertOf).filter((a): a is Alert => a !== null), scoped: boolOrNull(o.scoped) };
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
    history: arr(o.history).map(obj).map((h) => ({ at: strOrNull(h.at), action: str(h.action), by: str(h.by_email) || str(h.by_sub), note: str(h.note) || str(obj(h.detail).says) })),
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

/* ── controls in force for one workload (contracts/16 section 11.20, GET /api/controls/workload/{id}) ── */

/** Where a control's value for one workload comes from, as the service names it. */
export const VALUE_SOURCE_LABEL: Record<string, string> = {
  code_default: "code default",
  "code default": "code default",
  code: "code default",
  control_defaults: "deployment default (CONTROL_DEFAULTS)",
  CONTROL_DEFAULTS: "deployment default (CONTROL_DEFAULTS)",
  deployment: "deployment default (CONTROL_DEFAULTS)",
  stored: "set on this deployment",
  workload_policy: "this workload's policy",
  "workload policy": "this workload's policy",
  "workload mode": "follows the workload's mode",
  "code (always enforced)": "always enforced",
};

export interface WorkloadControl {
  key: string;
  label: string;
  /** The value in force, as the service states it; null when it does not state one. */
  value: string | null;
  /** Where the value comes from (VALUE_SOURCE_LABEL keys); null when not stated. */
  source: string | null;
}

/** Turn any stated value into the words a row shows: text as it is, numbers, true/false, lists and objects as JSON. */
function valueText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

/** The answer of GET /api/controls/workload/{id}: each control with its value and source; null without a list. */
export function workloadControlsOf(body: unknown): { workload: string; kind: string; controls: WorkloadControl[] } | null {
  const o = obj(body);
  if (!Array.isArray(o.controls)) return null;
  // The workload's own rows first: its screening mode, each family's mode, and the policy fields its doors decide on,
  // each {value, source} as screening states them; then every deployment control.
  const stated = (key: string, label: string, v: unknown): WorkloadControl | null => {
    const e = obj(v);
    return "value" in e ? { key, label, value: valueText(e.value), source: strOrNull(e.source) } : null;
  };
  const own: WorkloadControl[] = [];
  const mode = stated("screening_mode", "Screening mode", o.screening_mode);
  if (mode) own.push(mode);
  for (const [family, v] of Object.entries(obj(o.screening_modes))) {
    const row = stated(`screening_modes.${family}`, `Screening mode: ${FAMILY_LABEL[family] ?? family}`, v);
    if (row) own.push(row);
  }
  for (const [field, v] of Object.entries(obj(o.policy))) {
    const row = stated(`policy.${field}`, `Policy: ${field.replace(/_/g, " ")}`, v);
    if (row) own.push(row);
  }
  return {
    workload: str(o.workload_id) || str(o.id),
    kind: str(o.kind),
    controls: [
      ...own,
      ...o.controls
        .map(obj)
        .filter((c) => str(c.key) || str(c.control))
        .map((c) => {
          const key = str(c.key) || str(c.control);
          return { key, label: str(c.label) || key, value: valueText(c.value), source: strOrNull(c.source) };
        }),
    ],
  };
}

export const sourceWords = (source: string | null): string => (source ? VALUE_SOURCE_LABEL[source] ?? source : "source not stated");

/* ═══════════════════ "sent for approval" (contracts/16 §7: a 202 {change}) ═══════════════════ */

/** A write that a second person must approve before it applies, as its 202 answer states it. */
export interface SentForApproval {
  /** The policy change (or request) id the approval is filed under. */
  id: string;
  /** The change's target, as "kind" or "kind id" ("control deployment", "catalogue_route r-4", "release lockdown"). */
  target: string;
  state: string;
  /** The keys or fields waiting, when the answer lists them. */
  waiting: string[];
  /** The service's own sentence, when it gave one. */
  said: string;
}

/**
 * The 202 answer of a write that waits for a second person: `{change}` (contracts/16 §7), with `waiting` and `said` when
 * the service adds them. Null when the body carries no change: then the write applied, and the caller reads it as such.
 */
export function sentForApprovalOf(body: unknown): SentForApproval | null {
  const o = obj(body);
  const raw = o.change;
  const c = typeof raw === "string" ? { id: raw } : obj(raw);
  const id = str(c.id) || str(c.change_id) || str(c.request_id);
  if (!id) return null;
  const t = obj(c.target);
  return {
    id,
    target: [str(t.kind) || str(c.target), str(t.id)].filter(Boolean).join(" "),
    state: str(c.state) || "proposed",
    waiting: Array.isArray(o.waiting) ? o.waiting.map(String) : [],
    said: str(o.said),
  };
}

/** Where a person answers the request: the approvals inbox. */
export const APPROVALS_PAGE = "/approvals";

/* ═══════════════════ policy targets, read once (GET /api/policy/targets) ═══════════════════ */

/** A target kind the targets door names but no phase has built yet: `{kind, what, why}`. */
export interface NotBuiltTarget {
  kind: string;
  what: string;
  why: string;
}

/** The answer's `not_built` list (the typed reader in lib/api/l9.ts leaves it out); null when the answer carries none. */
export function notBuiltTargetsOf(body: unknown): NotBuiltTarget[] | null {
  const o = obj(body);
  if (!Array.isArray(o.not_built)) return null;
  return o.not_built.map(obj).filter((t) => str(t.kind)).map((t) => ({ kind: str(t.kind), what: str(t.what), why: str(t.why) }));
}

/** One GET of the targets door for both what may be proposed (`read`, e.g. l9's targetKindsOf) and what is not built yet. */
export async function readPolicyTargets<T>(read: (body: unknown) => T): Promise<{ targets: T; notBuilt: NotBuiltTarget[] | null }> {
  const body = await getJson<unknown>(securityPath("policyTargets"));
  return { targets: read(body), notBuilt: notBuiltTargetsOf(body) };
}

/* ═══════════════════ model settings writes (POST /api/config) ═══════════════════ */

/** What a model-settings write did: applied (the settings as now stored) or sent for approval (nothing applied yet). */
export type ModelSettingsSaved = { applied: Record<string, unknown> & { models: unknown[] }; sent: null } | { applied: null; sent: SentForApproval };

/**
 * The answer of `POST /api/config` (catalogue, `api/routes/modelsettings.py`): 200 with the settings as now stored (`models`
 * always), or 202 `{change}` when a second person must approve (`second_person_admin` on; nothing stored). Anything else is a
 * failed write, never "saved": a `change` that names no request, or an answer without the models list.
 */
export function modelSettingsSavedOf(body: unknown): ModelSettingsSaved {
  const o = obj(body);
  if ("change" in o) {
    const sent = sentForApprovalOf(o);
    if (!sent) throw new Error("POST /api/config answered with a change that names no request, so it is not known whether anything was saved or sent for approval.");
    return { applied: null, sent };
  }
  if (!Array.isArray(o.models)) throw new Error("POST /api/config answered without the model settings, so the change is not known to be saved.");
  return { applied: o as Record<string, unknown> & { models: unknown[] }, sent: null };
}

/** Save model settings (any of `models`, `default_model`, `class_defaults`, `node_routes`): applied, or sent for approval. */
export function saveModelSettings(body: Record<string, unknown>): Promise<ModelSettingsSaved> {
  return sendJson("POST", "/api/config", body, { read: modelSettingsSavedOf });
}

/** A failed write in one line: the service's own sentence (`failureLine`) or the reader's. */
export const writeFailure = (e: unknown): string => (e instanceof ApiError ? failureLine(e) : (e as Error).message);

/* ═══════════════════ deployment controls: where each value comes from ═══════════════════ */

/** Each control's source on GET /api/controls/settings: "stored", "deployment" (CONTROL_DEFAULTS) or "code"; absent: not stated. */
export function controlSourcesOf(body: unknown): Record<string, { source: string | null; deploymentDefault: string | number | null }> {
  const out: Record<string, { source: string | null; deploymentDefault: string | number | null }> = {};
  for (const r of Array.isArray(obj(body).controls) ? (obj(body).controls as unknown[]) : []) {
    const c = obj(r);
    const key = str(c.key);
    if (!key) continue;
    const dd = c.deployment_default;
    out[key] = { source: strOrNull(c.source), deploymentDefault: typeof dd === "string" || typeof dd === "number" ? dd : null };
  }
  return out;
}

/** The six controls contracts/16 §2 adds, each with the choices it takes (default, today's behaviour, first). */
export const WAVE2_CONTROLS: Record<string, string[]> = {
  write_tools: ["allow", "refuse"],
  gate_admin_override: ["allowed", "refused"],
  guardian_judge: ["off", "on"],
  model_admission_probe: ["off", "hold"],
  application_approval: ["enforce", "record"],
  second_person_admin: ["off", "on"],
};

/* ═══════════════════ limits (contracts/05 §2.4, contracts/16 §4) ═══════════════════ */

/** One limit as `GET /api/limits` lists it, with its standing. `used` null: the service could not count it (unknown, never 0). */
export interface LimitView {
  id: string;
  scope_kind: string;
  scope_ref: string;
  /** What people call the app it is on; absent where the service names none. */
  scope_name?: string;
  metric: string;
  /** A tool budget names its tool; "" = every tool (contracts/16 §4). */
  tool: string;
  window_type: string;
  window: string;
  amount: number | null;
  action: string;
  unpriced: string;
  source: string;
  disabled: boolean;
  /** The refusal code a call over this limit gets (`over_budget`, `tool_budget`, `token_limit`, ...); "" when the answer names none. */
  code: string;
  /** Null for a disabled limit (nothing is counted against it), drawn "disabled", never "unknown" or 0. */
  standing: { used: number | null; amount: number | null; window_start: string | null; resets_at: string | null; unseen: string } | null;
  /** `used` is null because the reader can't see the runs it counts. */
  runsHidden?: boolean;
}

const numOr = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/** A spending or token limit an app's own policy holds: changed in that policy, so listed beside the stored limits. `amount` null: its policy could not be read. */
export interface PolicyLimit {
  workload: string;
  name: string;
  metric: string;
  amount: number | null;
  window: string;
  /** Null: not known, never 0. */
  used: number | null;
  runsHidden?: boolean;
}

/** `GET /api/limits`: `{items:[LimitView]}` (and `scoped`, contracts/16 §6); null without a list. */
export function limitsOf(body: unknown): { items: LimitView[]; policies: PolicyLimit[]; scoped: boolean } | null {
  const o = obj(body);
  if (!Array.isArray(o.items)) return null;
  return {
    scoped: o.scoped === true,
    policies: (Array.isArray(o.in_policies) ? o.in_policies : [])
      .map(obj)
      .filter((l) => str(l.workload_id))
      .map((l) => ({ workload: str(l.workload_id), name: str(l.name) || str(l.workload_id), metric: str(l.metric), amount: numOr(l.amount), window: str(l.window), used: numOr(l.used), ...(l.runs_hidden === true ? { runsHidden: true } : {}) })),
    items: o.items
      .map(obj)
      .filter((l) => str(l.id))
      .map((l) => {
        const st = l.standing && typeof l.standing === "object" ? obj(l.standing) : null;
        return {
          id: str(l.id),
          scope_kind: str(l.scope_kind),
          scope_ref: str(l.scope_ref),
          scope_name: str(l.scope_name) || undefined,
          metric: str(l.metric),
          tool: str(l.tool),
          window_type: str(l.window_type),
          window: str(l.window),
          amount: numOr(l.amount),
          action: str(l.action),
          unpriced: str(l.unpriced),
          source: str(l.source),
          disabled: Boolean(l.disabled_at) || l.disabled === true,
          code: str(l.code),
          standing: st ? { used: numOr(st.used), amount: numOr(st.amount), window_start: strOrNull(st.window_start), resets_at: strOrNull(st.resets_at), unseen: str(st.unseen) } : null,
          ...(l.runs_hidden === true ? { runsHidden: true } : {}),
        };
      }),
  };
}

export const LIMIT_METRIC_LABEL: Record<string, string> = {
  cost_usd: "spend (USD)",
  tokens: "tokens",
  requests: "requests",
  tool_calls: "tool calls",
  tool_cost_usd: "tool spend (USD)",
  steps: "steps",
  duration_s: "run time (s)",
  retries: "retries",
  refusals: "refusals",
};
export const LIMIT_ACTIONS = ["refuse", "hold", "stop"] as const;

/** A limit's figure in its metric's unit; null is "unknown". */
export function limitFigure(metric: string, v: number | null): string {
  if (v === null) return "unknown";
  if (metric.endsWith("usd")) return Math.abs(v) < 100 ? exactUsd(v) : `${v < 0 ? "−" : ""}$${Math.round(Math.abs(v)).toLocaleString("en-GB")}`;
  return v.toLocaleString("en-GB");
}

/** Which scope a limit covers, in words. */
export function limitScope(l: Pick<LimitView, "scope_kind" | "scope_ref" | "scope_name">): string {
  if (l.scope_kind === "workload" && l.scope_name) return l.scope_name;
  return l.scope_kind === "deployment" ? "the deployment" : (l.scope_kind.replace(/_/g, " ") + " " + l.scope_ref).trim();
}

/** The fields a limit edit sends: only what changed (PATCH /api/limits/{id} takes amount, action, unpriced, disabled). */
export function limitPatch(l: LimitView, draft: { amount: string; action: string; disabled: boolean }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const amount = Number(draft.amount);
  if (draft.amount.trim() !== "" && Number.isFinite(amount) && amount !== l.amount) out.amount = amount;
  if (draft.action && draft.action !== l.action) out.action = draft.action;
  if (draft.disabled !== l.disabled) out.disabled = draft.disabled;
  return out;
}

/* ═══════════════════ catalogue: routing rules and models (api/catalogue.md, contracts/16 §3) ═══════════════════ */

/** A routing rule with conditions, as `GET /api/catalogue/rules` lists it (in order). */
export interface RoutingRule {
  id: string;
  position: number;
  scope: string;
  conditions: Record<string, unknown>;
  action: "route" | "deny" | "deny_and_notify" | string;
  model: string | null;
  reason: string;
  version: number | null;
  updated_by: string;
}

export function routingRulesOf(body: unknown): { version: number | null; rules: RoutingRule[]; notInEffect: Record<string, string> } | null {
  const o = obj(body);
  if (!Array.isArray(o.rules)) return null;
  return {
    version: typeof o.version === "number" ? o.version : null,
    notInEffect: Object.fromEntries(Object.entries(obj(o.not_in_effect)).map(([k, v]) => [k, str(v)])),
    rules: o.rules
      .map(obj)
      .filter((r) => str(r.id))
      .map((r) => ({
        id: str(r.id),
        position: typeof r.position === "number" ? r.position : 0,
        scope: str(r.scope) || "deployment",
        conditions: obj(r.conditions),
        action: str(r.action) || "route",
        model: strOrNull(r.model),
        reason: str(r.reason),
        version: typeof r.version === "number" ? r.version : null,
        updated_by: str(r.updated_by),
      })),
  };
}

/** A rule's conditions in words: "data class confidential · use case triage"; "every call" when it has none. */
export function conditionWords(c: Record<string, unknown>): string {
  const parts = Object.entries(c)
    .filter(([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0))
    .map(([k, v]) => `${k.replace(/_/g, " ")} ${Array.isArray(v) ? v.join(", ") : String(v)}`);
  return parts.length ? parts.join(" · ") : "every call";
}

export const RULE_ACTION_LABEL: Record<string, string> = { route: "route to", deny: "refuse", deny_and_notify: "refuse and notify" };

/** `POST /api/catalogue/rules/dry-run`'s answer. */
export interface DryRun {
  days: number | null;
  calls: number | null;
  changed: number | null;
  passes: boolean | null;
  findings: { call: string | null; rule: string | null; finding: string; reason: string; workload: string }[];
  /** What the replay could not test, in the service's sentences (calls with no data class, rules a recorded call cannot match). */
  untested: string[];
}

export function dryRunOf(body: unknown): DryRun | null {
  const o = obj(body);
  if (!Array.isArray(o.findings)) return null;
  const n = (v: unknown) => (typeof v === "number" ? v : null);
  return {
    days: n(o.days),
    calls: n(o.calls),
    changed: n(o.changed),
    passes: typeof o.passes === "boolean" ? o.passes : null,
    findings: o.findings.map(obj).map((f) => ({ call: strOrNull(f.call), rule: strOrNull(f.rule), finding: str(f.finding), reason: str(f.reason), workload: str(f.workload_id) })),
    untested: arr(o.untested).filter((x): x is string => typeof x === "string" && x !== ""),
  };
}

/* ── editing a rule: its conditions, its position, and the list a dry run of the edit replays ── */

/** The conditions a rule takes (catalogue/model.py CONDITIONS), as the edit form holds them: lists as comma-separated text. */
export interface ConditionDraft {
  data_class: string[];
  use_case: string;
  task: string;
  latency_class: string;
  /** "" no condition; "class" the tag named like the call's data class (`true`); else comma-separated tags. */
  auth_tags_missing: string;
  est_cost_usd_max: string;
  retrieval: "" | "yes" | "no";
}

const listText = (v: unknown): string => (Array.isArray(v) ? v.map(String).join(", ") : typeof v === "string" ? v : "");
const listOf = (s: string): string[] => s.split(",").map((x) => x.trim()).filter(Boolean);

export function conditionDraftOf(c: Record<string, unknown>): ConditionDraft {
  return {
    data_class: Array.isArray(c.data_class) ? c.data_class.map(String) : typeof c.data_class === "string" ? [c.data_class] : [],
    use_case: listText(c.use_case),
    task: listText(c.task),
    latency_class: listText(c.latency_class),
    auth_tags_missing: c.auth_tags_missing === true ? "class" : listText(c.auth_tags_missing),
    est_cost_usd_max: typeof c.est_cost_usd_max === "number" ? String(c.est_cost_usd_max) : "",
    retrieval: c.retrieval === true ? "yes" : c.retrieval === false ? "no" : "",
  };
}

/** The conditions object a rule write and a dry run send: only the conditions set. A cost limit that is not a number is sent as typed, so the service names it. */
export function conditionsFrom(d: ConditionDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (d.data_class.length) out.data_class = d.data_class;
  for (const k of ["use_case", "task", "latency_class"] as const) if (listOf(d[k]).length) out[k] = listOf(d[k]);
  if (d.auth_tags_missing.trim() === "class") out.auth_tags_missing = true;
  else if (listOf(d.auth_tags_missing).length) out.auth_tags_missing = listOf(d.auth_tags_missing);
  if (d.est_cost_usd_max.trim() !== "") out.est_cost_usd_max = Number.isFinite(Number(d.est_cost_usd_max)) ? Number(d.est_cost_usd_max) : d.est_cost_usd_max;
  if (d.retrieval) out.retrieval = d.retrieval === "yes";
  return out;
}

/** A rule as the edit form holds it. */
export interface RuleDraft {
  position: string;
  conditions: ConditionDraft;
  action: string;
  model: string;
  reason: string;
}

export const ruleDraftOf = (r: RoutingRule): RuleDraft => ({ position: String(r.position), conditions: conditionDraftOf(r.conditions), action: r.action, model: r.model ?? "", reason: r.reason });

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The fields a rule edit sends (PATCH /api/catalogue/rules/{id} takes position, conditions, action, model, reason): only what changed. */
export function ruleChanges(r: RoutingRule, d: RuleDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const position = Number(d.position);
  if (d.position.trim() !== "" && position !== r.position) out.position = Number.isInteger(position) ? position : d.position;
  const conditions = conditionsFrom(d.conditions);
  if (!sameJson(conditions, conditionsFrom(conditionDraftOf(r.conditions)))) out.conditions = conditions;
  if (d.action !== r.action) out.action = d.action;
  const model = d.action === "route" ? d.model.trim() : "";
  if (model !== (r.model ?? "")) out.model = model || null;
  if (d.reason !== r.reason) out.reason = d.reason;
  return out;
}

/** The rule list as it would be with one rule edited, in the order the service applies it (lowest position first, then id). */
export function proposedRules(rules: readonly RoutingRule[], id: string, changes: Record<string, unknown>): RoutingRule[] {
  const next = rules.map((r) => (r.id === id ? ({ ...r, ...changes } as RoutingRule) : r));
  return next.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
}

/* ── recommendations (GET /api/catalogue/recommendations; accept is a person's audited rule change) ── */

export interface Recommendation {
  id: string;
  rule: string;
  from: string;
  to: string;
  reason: string;
  sentence: string;
  basis: string;
  notInEffect: string;
}

export function recommendationsOf(body: unknown): { version: number | null; days: number | null; recommendations: Recommendation[]; considered: number } | null {
  const o = obj(body);
  if (!Array.isArray(o.recommendations)) return null;
  return {
    version: numOrNull(o.version),
    days: numOrNull(obj(o.window).days),
    considered: arr(o.considered).length,
    recommendations: o.recommendations
      .map(obj)
      .filter((r) => str(r.id))
      .map((r) => {
        const rule = obj(r.rule);
        return {
          id: str(r.id),
          rule: [str(rule.scope), str(rule.key)].filter(Boolean).join(" "),
          from: str(r.from),
          to: str(r.to),
          reason: str(r.reason),
          sentence: str(r.sentence),
          basis: str(obj(r.evidence).basis),
          notInEffect: str(r.not_in_effect),
        };
      }),
  };
}

/* ── catalogue changes waiting for a second person (GET /api/policy/changes, targets catalogue_route and catalogue_model) ── */

export interface PendingChange {
  id: string;
  /** The catalogue door the change replays when approved (catalogue/changes.py DOORS) and what it names. */
  door: string;
  ref: string;
  reason: string;
  proposedBy: string;
  proposedAt: string | null;
  target: string;
  /** The target's kind: `catalogue_route` (rule and route changes) or `catalogue_model` (model and settings changes), or another. */
  kind: string;
}

/**
 * Where pending changes are listed: one read of every pending change, shared by the rules and the models sections (each keeps
 * its own kind), so the page asks once, not once per section (W-security-ui-55).
 */
export const PENDING_CHANGES_PATH = "/api/policy/changes?state=pending";

/** The pending changes of one kind, and how many pending changes of any kind the answer left out (its `states.pending` beyond the list). */
export interface PendingRead {
  changes: PendingChange[];
  unlisted: number;
}

/** GET /api/policy/changes?state=pending read: the list, and the pending changes it did not list (the service caps a list); null without a list. */
export function pendingReadOf(body: unknown): PendingRead | null {
  const changes = pendingChangesOf(body);
  if (!changes) return null;
  const total = numOrNull(obj(obj(body).states).pending);
  return { changes, unlisted: total === null ? 0 : Math.max(0, total - changes.length) };
}

/** One section's share of the pending changes. */
export const pendingOfKind = (read: PendingRead, kind: "catalogue_route" | "catalogue_model"): PendingRead => ({ changes: read.changes.filter((c) => c.kind === kind), unlisted: read.unlisted });

export function pendingChangesOf(body: unknown): PendingChange[] | null {
  const o = obj(body);
  if (!Array.isArray(o.changes)) return null;
  return o.changes
    .map(obj)
    .filter((c) => str(c.id) && (str(c.state) || "pending") === "pending")
    .map((c) => {
      const p = obj(c.proposed);
      const t = obj(c.target);
      return { id: str(c.id), door: str(p.door), ref: str(p.ref), reason: str(c.reason), proposedBy: str(c.proposed_by), proposedAt: strOrNull(c.proposed_at), target: [str(t.kind), str(t.id)].filter(Boolean).join(" "), kind: str(t.kind) };
    });
}

const DOOR_WORDS: Record<string, (ref: string) => string> = {
  add_rule: () => "Add a routing rule",
  edit_rule: (ref) => `Change routing rule ${ref}`,
  remove_rule: (ref) => `Remove routing rule ${ref}`,
  set_rule: () => "Set a scope route",
  class_locations: () => "Change where each data class may be served",
  accept: (ref) => `Accept recommendation ${ref}`,
  add: (ref) => `Add model ${ref}`.trim(),
  edit: (ref) => `Change model ${ref}`.trim(),
  admit: (ref) => `Record the admission of ${ref}`.trim(),
  config: () => "Change the model settings",
};

/** A pending change in words, from the door it replays: "Change routing rule r-1"; the door's own name when it is not one known here. */
export const pendingWords = (c: Pick<PendingChange, "door" | "ref">): string => (DOOR_WORDS[c.door] ? DOOR_WORDS[c.door](c.ref) : `${c.door.replace(/_/g, " ") || "A catalogue change"} ${c.ref}`.trim());

/** A pending change as the "sent for approval" modal shows it. */
export const pendingAsSent = (c: PendingChange): SentForApproval => ({ id: c.id, target: c.target, state: "pending", waiting: [], said: c.reason });

/** A catalogue model as `GET /api/catalogue` lists it, with the wave 2 fields (contracts/16 §1.3 migration 0151). */
export interface CatalogueModel {
  id: string;
  label: string;
  kind: string;
  tier: string | null;
  price_in: number | null;
  price_out: number | null;
  upstream_name: string | null;
  available_until: string | null;
  admission: string | null;
  data_terms_ref: string | null;
  state: string;
}

export function catalogueModelsOf(body: unknown): { version: number | null; models: CatalogueModel[] } | null {
  const o = obj(body);
  if (!Array.isArray(o.models)) return null;
  const price = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    version: typeof o.version === "number" ? o.version : null,
    models: o.models
      .map(obj)
      .filter((m) => str(m.id))
      .map((m) => ({
        id: str(m.id),
        label: str(m.label) || str(m.id),
        kind: str(m.kind),
        tier: strOrNull(m.tier),
        price_in: price(m.price_in),
        price_out: price(m.price_out),
        upstream_name: strOrNull(m.upstream_name),
        available_until: strOrNull(m.available_until),
        admission: strOrNull(m.admission),
        data_terms_ref: strOrNull(m.data_terms_ref),
        state: str(m.state) || "offered",
      })),
  };
}

/** Whether calls may use a model now, in words: past `available_until`, not admitted, or withdrawn reads as not offered. */
export function modelOffer(m: CatalogueModel, now: number): { offered: boolean; words: string } {
  if (m.state === "withdrawn") return { offered: false, words: "withdrawn" };
  if (m.available_until && Date.parse(m.available_until) <= now) return { offered: false, words: "no longer offered" };
  if (m.admission === "pending") return { offered: false, words: "pending admission" };
  if (m.admission === "failed") return { offered: false, words: "admission failed" };
  return { offered: true, words: m.admission === null ? "offered (admission not stated)" : "offered" };
}

/** A price per million tokens; null is "no price set", never $0. */
export const pricePerM = (v: number | null): string => (v === null ? "no price set" : exactUsd(v) + " / M");

/* ═══════════════════ a model connection's egress (catalogue providers/connections.py, settings.connection_egress_rule) ═══════════════════ */

/**
 * The egress a console connection may carry: extra header rows and a firewall rule (statuses and a plain-text pattern).
 * The base address, proxy and CA bundle are the deployment's alone (MODEL_EGRESS), so the form never offers them.
 */
export interface EgressDraft {
  headers: { name: string; value: string }[];
  /** Comma-separated HTTP statuses the LLM firewall answers a refusal with. */
  statuses: string;
  /** Plain text matched as written in the refusal's body; not a regular expression. */
  pattern: string;
}

export const EMPTY_EGRESS: EgressDraft = { headers: [], statuses: "", pattern: "" };

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

/** Why the egress cannot be sent as typed ("" when it can): a header name that is not one, a status that is not, or a 2xx status. */
export function egressProblem(d: EgressDraft): string {
  const bad = d.headers.find((h) => (h.name.trim() || h.value.trim()) && !HEADER_NAME.test(h.name.trim()));
  if (bad) return `"${bad.name.trim() || "(no name)"}" is not an HTTP header name.`;
  const statuses = listOf(d.statuses);
  const notStatus = statuses.find((x) => !/^[1-5]\d\d$/.test(x));
  if (notStatus) return `"${notStatus}" is not an HTTP status.`;
  const ok = statuses.filter((x) => x.startsWith("2"));
  if (ok.length) return `${ok.join(", ")} ${ok.length === 1 ? "is" : "are"} 2xx: a connection may not treat a successful answer as the firewall's refusal.`;
  return "";
}

/** The `egress` object a connection proposal sends, or null when nothing is set (the key is then left out). */
export function egressFrom(d: EgressDraft): Record<string, unknown> | null {
  const headers = Object.fromEntries(d.headers.filter((h) => h.name.trim()).map((h) => [h.name.trim(), h.value]));
  const statuses = listOf(d.statuses).map(Number);
  const out: Record<string, unknown> = {};
  if (Object.keys(headers).length) out.headers = headers;
  if (statuses.length || d.pattern !== "") out.firewall = { ...(statuses.length ? { status: statuses } : {}), pattern: d.pattern };
  return Object.keys(out).length ? out : null;
}

/** The refusal of a connection save that names its egress (400, `field: "egress"`): the service's sentence, else null. */
export function egressRefusal(e: unknown): string | null {
  if (!(e instanceof ApiError)) return null;
  const field = str(obj(e.body).field) || str(obj(obj(e.body).detail).field);
  return field === "egress" || field.startsWith("egress.") ? e.text : null;
}

/* ═══════════════════ tool prices and usage (board api/tools.md: GET /api/tool-budgets, GET /api/tool-budgets/usage) ═══════════════════ */

/** A tool price: `usd_per_call` for a tool or a `server.*` / `*` pattern; null when the answer states none (no price set, never $0). */
export interface ToolPrice {
  tool: string;
  usdPerCall: number | null;
  setBy: string;
  setAt: string | null;
}

/** A tool budget rule, as far as the usage list names it. */
export interface ToolBudgetRule {
  id: string;
  workload: string;
  tool: string;
  metric: string;
  window: string;
  amount: number | null;
  action: string;
}

const toolBudgetOf = (v: unknown): ToolBudgetRule => {
  const b = obj(v);
  return { id: str(b.id), workload: str(b.workload), tool: str(b.tool), metric: str(b.metric), window: str(b.window), amount: numOrNull(b.amount), action: str(b.action) };
};

/** `GET /api/tool-budgets`: `{budgets, prices}`; null without the prices list. */
export function toolPricesOf(body: unknown): { prices: ToolPrice[]; budgets: ToolBudgetRule[] } | null {
  const o = obj(body);
  if (!Array.isArray(o.prices)) return null;
  return {
    prices: o.prices.map(obj).filter((p) => str(p.tool)).map((p) => ({ tool: str(p.tool), usdPerCall: numOrNull(p.usd_per_call), setBy: str(p.set_by), setAt: strOrNull(p.set_at) })),
    budgets: arr(o.budgets).map(toolBudgetOf).filter((b) => b.id),
  };
}

/** One rule's standing for a workload: `used` null when part of it is unknown or it is not counted (never 0). */
export interface ToolUsage {
  budget: ToolBudgetRule;
  used: number | null;
  limit: number | null;
  unknown: boolean;
  counted: boolean;
  runsHidden?: boolean;
}

/** `GET /api/tool-budgets/usage?workload=`: `{workload, usage}`; null without the list. */
export function toolUsageOf(body: unknown): { workload: string; usage: ToolUsage[] } | null {
  const o = obj(body);
  if (!Array.isArray(o.usage)) return null;
  return {
    workload: str(o.workload),
    usage: o.usage.map(obj).map((u) => ({ budget: toolBudgetOf(u.budget), used: numOrNull(u.used), limit: numOrNull(u.limit), unknown: u.unknown === true, counted: u.counted !== false, ...(o.runs_hidden === true ? { runsHidden: true } : {}) })),
  };
}

/** A tool price in words: "$0.002 per call", or "no price set". */
export const toolPriceWords = (usd: number | null): string => (usd === null ? "no price set" : exactUsd(usd) + " per call");

/** What a rule holds now, in words: never 0 for unknown, and says when a rule is not counted. */
export function toolUsageWords(u: ToolUsage): string {
  if (u.runsHidden) return RUNS_HIDDEN;
  if (!u.counted) return u.budget.metric === "call_seconds" ? "a cap on each call, not counted" : "counted per run; ask with a run";
  if (u.unknown || u.used === null) return "unknown: calls with no recorded cost";
  return `${u.used.toLocaleString("en-GB")} of ${u.limit === null ? "no limit stated" : u.limit.toLocaleString("en-GB")}`;
}

/* ═══════════════════ the batch gate opener's reading (W3-security-ui-03) ═══════════════════ */

/**
 * The service's reading of one waiting run gate for this person (`GET /api/inbox?kind=run_gate` item fields): whether they
 * may answer it and why not, and `answers_as`, set when they would answer it as a platform-admin override. The same fields
 * approvals-ui's `readGateReadings` keeps, plus `answers_as`, so the control room can mark an override.
 */
export interface BatchReading {
  can_answer: boolean | null;
  why_not: string | null;
  nobody_can_answer: boolean | null;
  nobody_why: string | null;
  answers_as: string | null;
}

const textOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const flagOrNull = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

/** The run-gate readings of an inbox answer, keyed by run id. Items of other kinds are left out. */
export function batchReadingsOf(body: unknown): Record<string, BatchReading> {
  const items = body && typeof body === "object" && Array.isArray((body as { items?: unknown }).items) ? ((body as { items: unknown[] }).items as unknown[]) : [];
  const out: Record<string, BatchReading> = {};
  for (const x of items) {
    if (!x || typeof x !== "object") continue;
    const i = x as Record<string, unknown>;
    if (i.kind !== "run_gate" || typeof i.id !== "string") continue;
    out[i.id] = {
      can_answer: flagOrNull(i.can_answer),
      why_not: textOrNull(i.why_not),
      nobody_can_answer: flagOrNull(i.nobody_can_answer),
      nobody_why: textOrNull(i.nobody_why),
      answers_as: textOrNull(i.answers_as),
    };
  }
  return out;
}

/** Read the run-gate readings through shell's data layer. Throws shell's ApiError (its sentence) when they cannot be read. */
export async function readBatchReadings(): Promise<Record<string, BatchReading>> {
  return batchReadingsOf(await getJson<unknown>("/api/inbox?kind=run_gate"));
}

/* ── one workload's alert-rule overrides (W3-security-ui-A-02, api/screening.md section 8.1) ── */

/** A family's rule values as the service states them; null where the answer gives none (unknown). */
export interface RuleNow {
  threshold: number | null;
  windowS: number | null;
  enabled: boolean | null;
}

export interface WorkloadRuleRow {
  family: string;
  label: string;
  /** The family can be changed only deployment-wide and never switched off (child safety): no override is offered. */
  fixed: boolean;
  /** The workload's override; null when it follows the family's rule. */
  override: (RuleNow & { changedBy: string; changedAt: string | null }) | null;
  /** The rule that applies to this workload: the override, else the family's rule. */
  applies: RuleNow;
}

export interface WorkloadRules {
  workload: string;
  /** Whether a loosening waits for a second administrator (second_person_admin and second_person on); null when not stated. */
  reviewed: boolean | null;
  rules: WorkloadRuleRow[];
}

const ruleNowOf = (v: unknown): RuleNow => {
  const o = obj(v);
  return { threshold: numOrNull(o.threshold), windowS: numOrNull(o.window_s), enabled: typeof o.enabled === "boolean" ? o.enabled : null };
};

/** `GET /api/alerts/rules/workload/{id}` (and the PUT's answer); null when the answer carries no list of rules. */
export function workloadRulesOf(body: unknown): WorkloadRules | null {
  const o = obj(body);
  if (!Array.isArray(o.rules)) return null;
  return {
    workload: str(o.workload),
    reviewed: typeof o.reviewed === "boolean" ? o.reviewed : null,
    rules: o.rules
      .map(obj)
      .filter((r) => str(r.family))
      .map((r) => {
        const over = r.override && typeof r.override === "object" ? obj(r.override) : null;
        return {
          family: str(r.family),
          label: familyLabel(str(r.family)),
          fixed: r.fixed === true,
          override: over ? { ...ruleNowOf(over), changedBy: str(over.changed_by), changedAt: strOrNull(over.changed_at) } : null,
          applies: ruleNowOf(r.applies),
        };
      }),
  };
}

/** A rule's values in words: "3 in 10 min", "off", or "unknown" for a value the answer left out. */
export function ruleNowText(r: RuleNow): string {
  if (r.enabled === false) return "off";
  if (r.threshold === null || r.windowS === null) return "unknown";
  const w = r.windowS % 3600 === 0 ? `${r.windowS / 3600} h` : r.windowS % 60 === 0 ? `${r.windowS / 60} min` : `${r.windowS} s`;
  return `${r.threshold} in ${w}`;
}

/** An override as edited: whether the rule alerts, the count and the window in minutes (as typed; null when not a number). */
export interface OverrideDraft {
  enabled: boolean;
  threshold: number | null;
  windowMin: number | null;
}

/** The first problem with a draft as the service checks it (1..10000 detections, 60..604800 s), or "" when it may be sent. */
export function overrideProblem(d: OverrideDraft): string {
  if (d.threshold === null || !Number.isInteger(d.threshold) || d.threshold < 1 || d.threshold > 10000) return "The count must be a whole number from 1 to 10000.";
  if (d.windowMin === null || !Number.isInteger(d.windowMin) || d.windowMin < 1 || d.windowMin > 10080) return "The window must be a whole number of minutes from 1 to 10080 (a week).";
  return "";
}

/** A window in the whole minutes the service's alert evaluator counts over (at least one). */
export const wholeMinutes = (seconds: number): number => Math.max(1, Math.floor(seconds / 60));

/**
 * Whether a draft loosens what applies now, as the service decides it (screening's `alerts/workload_rules.py` `_looser`):
 * switching off, a higher count, or a shorter window. An alert opens at the count within the window, so a shorter window
 * opens fewer alerts. Windows are compared in the evaluator's whole minutes.
 */
export function overrideLoosens(now: RuleNow, d: OverrideDraft): boolean {
  if (now.enabled !== false && !d.enabled) return true;
  if (now.threshold !== null && d.threshold !== null && d.threshold > now.threshold) return true;
  return now.windowS !== null && d.windowMin !== null && d.windowMin < wholeMinutes(now.windowS);
}

/**
 * Whether removing a workload's override loosens its rule: the family's deployment rule (`GET /api/alerts/rules`) applies
 * again, judged against what applies now, as the service judges it. Null when the family's rule is not known.
 */
export function removalLoosens(now: RuleNow, family: Pick<AlertRule, "enabled" | "threshold" | "windowMin"> | null | undefined): boolean | null {
  if (!family || family.enabled === null || family.threshold === null || family.windowMin === null) return null;
  return overrideLoosens(now, { enabled: family.enabled, threshold: family.threshold, windowMin: family.windowMin });
}

/** The PUT body for one family: the draft, or null to remove the override. */
export const overrideBody = (family: string, d: OverrideDraft | null): Record<string, { threshold: number; window_s: number; enabled: boolean } | null> => ({
  [family]: d === null ? null : { threshold: d.threshold ?? 0, window_s: (d.windowMin ?? 0) * 60, enabled: d.enabled },
});

/**
 * `PUT /api/alerts/rules/workload/{id}`: the rules as they stand after a write that applied, or the request filed when the
 * service answers 202 `{change}` (a loosening waiting for a second administrator). A refusal (400, 403, 409 `needs_target`
 * while review is on and the reviewed path is not offered) rejects with the service's `ApiError` and its sentence.
 */
export async function saveWorkloadRules(workload: string, body: Record<string, unknown>): Promise<{ rules: WorkloadRules | null; sent: SentForApproval | null }> {
  const answer = await sendTo<unknown>("workloadRulesSave", { params: { id: workload }, body });
  return { rules: workloadRulesOf(answer), sent: sentForApprovalOf(answer) };
}
