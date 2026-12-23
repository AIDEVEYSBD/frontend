import { isPlatformAdmin, type Permission } from "./permissions";
import type { AttentionItem, EscalationStep, FormAnswer, Gate, GateField, VerdictItem, VerdictsAnswer } from "./api/l5";

/**
 * What the console decides about a gate before the backend does: whether a
 * form is complete and typed, which verdicts an item may still take, who may
 * press Submit, and in what order the attention queue reads. Pure, so
 * tests/gates.test.ts and tests/attention.test.ts hold every rule without a
 * browser. The backend validates again on resume (`AnswerError`); this is
 * the first reading, not the last.
 */

/* ═══════════════════ forms ═══════════════════ */

/**
 * A form's working state, as the inputs hold it: text for string, number
 * and object (raw JSON), a boolean or nothing for bool, a value or nothing
 * for choice, a list of strings for list.
 */
export type FormState = Record<string, string | boolean | string[] | undefined>;

export interface FormCheck {
  ok: boolean;
  /** Field name → why it does not pass. */
  errors: Record<string, string>;
  /** The typed answer, complete only when `ok`. */
  answer: FormAnswer;
}

/** The empty working state for a form: nothing typed, nothing chosen. */
export function emptyForm(fields: GateField[]): FormState {
  const s: FormState = {};
  for (const f of fields) s[f.name] = f.kind === "list" ? [] : f.kind === "bool" || f.kind === "choice" ? undefined : "";
  return s;
}

/** Validate one field of a form, by kind; the typed value when it passes. */
export function checkField(f: GateField, raw: FormState[string]): { error?: string; value?: unknown } {
  const label = f.label ?? f.name;
  switch (f.kind) {
    case "string": {
      const v = typeof raw === "string" ? raw.trim() : "";
      if (!v) return f.required ? { error: `${label} is required` } : {};
      return { value: v };
    }
    case "number": {
      const v = typeof raw === "string" ? raw.trim() : "";
      if (!v) return f.required ? { error: `${label} is required` } : {};
      const n = Number(v);
      if (!Number.isFinite(n)) return { error: `${label} must be a number` };
      return { value: n };
    }
    case "bool": {
      if (typeof raw !== "boolean") return f.required ? { error: `${label} needs a yes or a no` } : {};
      return { value: raw };
    }
    case "choice": {
      const v = typeof raw === "string" ? raw : "";
      if (!v) return f.required ? { error: `${label} needs a choice` } : {};
      const choices = f.choices ?? [];
      if (choices.length && !choices.includes(v)) return { error: `${label} must be one of ${choices.join(", ")}` };
      return { value: v };
    }
    case "list": {
      const v = Array.isArray(raw) ? raw.map((x) => x.trim()).filter(Boolean) : [];
      if (!v.length) return f.required ? { error: `${label} needs at least one entry` } : { value: [] };
      return { value: v };
    }
    case "object": {
      const v = typeof raw === "string" ? raw.trim() : "";
      if (!v) return f.required ? { error: `${label} is required` } : {};
      let parsed: unknown;
      try {
        parsed = JSON.parse(v);
      } catch {
        return { error: `${label} is not valid JSON` };
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: `${label} must be a JSON object` };
      if (f.required && Object.keys(parsed as object).length === 0) return { error: `${label} must not be empty` };
      return { value: parsed };
    }
  }
}

/** Validate a whole form. Optional fields left blank are omitted from the answer, never sent as empty strings. */
export function validateForm(fields: GateField[], state: FormState): FormCheck {
  const errors: Record<string, string> = {};
  const answer: FormAnswer = {};
  for (const f of fields) {
    const r = checkField(f, state[f.name]);
    if (r.error) errors[f.name] = r.error;
    else if (r.value !== undefined) answer[f.name] = r.value;
  }
  return { ok: Object.keys(errors).length === 0, errors, answer };
}

/* ═══════════════════ verdicts ═══════════════════ */

/**
 * The verdicts an item may take now. With no verdict yet, any of the gate's
 * verdicts. With one, `transitions[current]` lists where it may move, and
 * staying put is always allowed; a verdict with no entry is unconstrained
 * (the spec limits only the moves it names), and an entry that is an empty
 * list is terminal.
 */
export function allowedVerdicts(current: string | null, verdicts: string[], transitions: Record<string, string[]>): string[] {
  if (!current) return verdicts;
  const next = transitions[current];
  if (next === undefined) return verdicts.includes(current) ? verdicts : [current, ...verdicts];
  const out = [current];
  for (const v of next) if (!out.includes(v) && verdicts.includes(v)) out.push(v);
  return out;
}

export interface VerdictCheck {
  ok: boolean;
  /** Item id → why it does not pass. */
  errors: Record<string, string>;
  answer: VerdictsAnswer;
}

/** Every item needs a verdict, and each must be one its current verdict allows. */
export function validateVerdicts(items: VerdictItem[], verdicts: string[], transitions: Record<string, string[]>, chosen: Record<string, string | undefined>): VerdictCheck {
  const errors: Record<string, string> = {};
  const out: Record<string, string> = {};
  for (const it of items) {
    const v = chosen[it.id] ?? it.verdict ?? "";
    if (!v) {
      errors[it.id] = "needs a verdict";
      continue;
    }
    const allowed = allowedVerdicts(it.verdict, verdicts, transitions);
    if (!allowed.includes(v)) {
      errors[it.id] = it.verdict ? `${it.verdict} may only move to ${allowed.filter((x) => x !== it.verdict).join(", ") || "nothing"}` : `${v} is not one of ${verdicts.join(", ")}`;
      continue;
    }
    out[it.id] = v;
  }
  return { ok: Object.keys(errors).length === 0, errors, answer: { verdicts: out } };
}

/** Set every item to `verdict` where its transitions allow; the rest keep what they had. Returns the new choice map. */
export function bulkVerdict(items: VerdictItem[], verdicts: string[], transitions: Record<string, string[]>, chosen: Record<string, string | undefined>, verdict: string): Record<string, string | undefined> {
  const next = { ...chosen };
  for (const it of items) if (allowedVerdicts(it.verdict, verdicts, transitions).includes(verdict)) next[it.id] = verdict;
  return next;
}

/* ═══════════════════ the answer, as the doors read it ═══════════════════ */

/**
 * Whether a form declares its own `note` field. The approvals and answer
 * doors take the body's `note` over the answer's whenever the body's is not
 * empty, so a separate note box beside such a form would overwrite the
 * field; the field is the note.
 */
export function declaresNote(gate: Pick<Gate, "shape" | "fields">): boolean {
  return gate.shape === "form" && gate.fields.some((f) => f.name === "note");
}

/** Whether the tab is hidden: a hidden tab asks nothing (contracts/12 section 5; useGates, useAttention). */
export const tabHidden = (): boolean => typeof document !== "undefined" && document.visibilityState === "hidden";

/**
 * The field errors a refused answer marks (W3-approvals-ui-06, P-AUI-1): the service's own sentence (`error` in the 400's
 * body) under the field it names, never the client's message, which ends in " (400 from POST ...)".
 */
export function refusalFieldErrors(gate: Pick<Gate, "fields" | "items">, e: { field?: string; message: string; body: Record<string, unknown> }): Record<string, string> {
  const said = typeof e.body.error === "string" && e.body.error.trim() ? e.body.error : e.message;
  return refusalErrors(gate, e.field, said);
}

/**
 * Where a 400's `field` belongs in the dialog: a form field by its name,
 * one verdict by its item id (`verdicts.<id>`), the decision itself
 * (`approved`, shown as `decision`). The message loses its `field: `
 * prefix, which the place it is shown already says. Empty when the field
 * is none of these (the answer as a whole, `aborted`): the message is shown
 * as the dialog's failure instead.
 */
export function refusalErrors(gate: Pick<Gate, "fields" | "items">, field: string | undefined, message: string): Record<string, string> {
  if (!field) return {};
  const text = message.startsWith(`${field}: `) ? message.slice(field.length + 2) : message;
  if (field === "approved") return { decision: text };
  if (field.startsWith("verdicts.")) {
    const id = field.slice("verdicts.".length);
    return gate.items.some((i) => i.id === id) ? { [id]: text } : {};
  }
  return gate.fields.some((f) => f.name === field) ? { [field]: text } : {};
}

/* ═══════════════════ the chain ═══════════════════ */

export interface ChainPosition {
  /** The gate has walked at least once, so its first approvers were passed over. The row no longer names them: each escalation replaces the approvers. */
  passedFirst: boolean;
  /** Roles of the chain already walked past, before the current one. */
  passed: string[];
  current: string[];
  /** What the gate walks to next if this deadline passes too; empty when the chain is spent. */
  ahead: string[];
}

/**
 * Where an unanswered gate stands on its escalation chain. The backend
 * serves `chain` as the spec's `escalate_to`, never trimmed, and
 * `escalations` as the steps walked; after k steps the approvers are
 * chain[k-1] and what is ahead is the rest of the chain.
 */
export function chainOf(gate: Pick<Gate, "approvers" | "chain" | "escalations">): ChainPosition {
  const k = Math.max(0, Math.min(gate.escalations, gate.chain.length));
  return { passedFirst: k > 0, passed: gate.chain.slice(0, Math.max(0, k - 1)), current: gate.approvers, ahead: gate.chain.slice(k) };
}

export interface EscalationHistory {
  /**
   * Who the gate first waited on: the backend's `original_approvers`, else
   * the first step's `from`, else (never escalated) the approvers now.
   * Empty when the record cannot say.
   */
  first: string[];
  steps: EscalationStep[];
  /** Steps the count says were taken that the record does not carry (an older record whose journal lost them). */
  missing: number;
  /** The roles the gate has waited on, in order: the first approvers, then each step's role. */
  path: string[];
}

/**
 * The gate's walk along its chain, as the backend recorded it
 * (`original_approvers`, `escalation_history`): the approvers it opened
 * with, every step since with when, why and by whom, and what the count
 * says is missing from the record.
 */
export function historyOf(gate: Pick<Gate, "approvers" | "escalations" | "original_approvers" | "escalation_history">): EscalationHistory {
  const steps = gate.escalation_history;
  const first = gate.original_approvers.length ? gate.original_approvers : steps.length ? steps[0].from : gate.escalations === 0 ? gate.approvers : [];
  const path = [first.join(", "), ...steps.map((s) => s.to)].filter(Boolean);
  return { first, steps, missing: Math.max(0, gate.escalations - steps.length), path };
}

/** The walk in one line for an inbox row: `risk-lead → vp-risk → cro`, or "" when the gate never moved. */
export function escalationPath(gate: Pick<Gate, "approvers" | "escalations" | "original_approvers" | "escalation_history">): string {
  const h = historyOf(gate);
  if (!h.steps.length && !h.missing) return "";
  const path = h.missing && !h.steps.length ? [h.first.join(", ") || "first approvers", ...gate.approvers] : h.path;
  return path.join(" → ");
}

/** The latest step for an inbox row: ` · last moved <when>: <why>`, or "" when no step is on the record. */
export function lastMoved(gate: Pick<Gate, "escalation_history">): string {
  const last = gate.escalation_history.at(-1);
  if (!last) return "";
  const when = last.at ? new Date(last.at).toLocaleString() : "(time not recorded)";
  return ` · last moved ${when}${last.reason ? `: ${last.reason}` : ""}`;
}

/** One step as a person reads it: when, from whom to whom, why, and who moved it. */
export function stepLine(step: EscalationStep): string {
  const when = step.at ? new Date(step.at).toLocaleString() : "time not recorded";
  return `${when} · ${step.from.join(", ") || "the approvers"} → ${step.to || "the next role"}${step.reason ? ` · ${step.reason}` : ""}${step.by ? ` · by ${step.by}` : ""}`;
}

/* ═══════════════════ who may answer ═══════════════════ */

export interface Who {
  /** The roles the platform's session names for the person. */
  roles: readonly string[];
  /** The roles the person holds here; a platform admin passes every gate that is not their own. */
  appRoles: readonly string[];
  /** The identity provider's group claims, kept on the session (lib/sso-groups.ts); a gate may name a group as its approver role. */
  groups?: readonly string[];
}

export interface Access {
  ok: boolean;
  /** Why not, in a line the dialog shows beside the disabled Submit. */
  reason: string;
}

/**
 * Whether this person may answer a gate whose `approvers` are roles. A gate
 * with no approvers is anyone's. Otherwise one of the person's roles (the
 * app roles, the role claims or the group claims, as the backend's
 * `roles_of` reads them) must be named, or the person is an administrator.
 * The backend refuses the same way (403 naming the role missing); this only
 * stops the click from happening first.
 */
export function gateAccess(who: Who | null, approvers: readonly string[]): Access {
  if (!approvers.length) return { ok: true, reason: "" };
  if (!who) return { ok: false, reason: `Only ${approvers.join(", ")} may answer this gate; your roles are not known yet.` };
  if (isPlatformAdmin(who.appRoles)) return { ok: true, reason: "" };
  const mine = new Set([...who.roles, ...who.appRoles, ...(who.groups ?? [])]);
  if (approvers.some((r) => mine.has(r))) return { ok: true, reason: "" };
  const have = [...mine];
  return { ok: false, reason: `Only ${approvers.join(", ")} may answer this gate (or a platform admin). Your roles: ${have.length ? have.join(", ") : "none"}.` };
}

/** Several gates answered together must be one agent's and of one shape. */
export function batchShape(gates: readonly Gate[]): Access {
  if (gates.length < 2) return { ok: false, reason: "Select at least two gates to answer them together." };
  const agents = new Set(gates.map((g) => g.agent));
  if (agents.size > 1) return { ok: false, reason: `A batch answers one agent's gates; selected: ${[...agents].join(", ")}.` };
  const shapes = new Set(gates.map((g) => g.shape));
  if (shapes.size > 1) return { ok: false, reason: `A batch answers gates of one shape; selected: ${[...shapes].join(", ")}.` };
  return { ok: true, reason: "" };
}

/** Several gates answered together must be one agent's, of one shape, and each must be this person's to answer by their roles. */
export function batchable(gates: readonly Gate[], who: Who | null): Access {
  const shape = batchShape(gates);
  if (!shape.ok) return shape;
  for (const g of gates) {
    const a = gateAccess(who, g.approvers);
    if (!a.ok) return { ok: false, reason: `${g.run}: ${a.reason}` };
  }
  return { ok: true, reason: "" };
}

/** The service's reading of who may answer one run gate (`GET /api/inbox` item fields). */
export interface GateReadingLike {
  can_answer: boolean | null;
  why_not: string | null;
  nobody_can_answer: boolean | null;
}

/** The service's readings as the gate dialog holds them: still being read, read, or not readable (with the reason). */
export type ServedReadings = { state: "reading" } | { state: "ok"; readings: Record<string, GateReadingLike> } | { state: "failed"; message: string };

/** Whether the gate dialog's answer buttons are on, and the short lines it shows beside them. */
export interface GateAccess {
  ok: boolean;
  tone: "err" | "warn" | "neutral";
  lines: string[];
}

/**
 * Who may answer the gates in the dialog, as the service says (`can_answer`, `why_not`, `nobody_can_answer`): never the
 * console's own reading of roles. "Nobody can answer this" keeps the person's own reason as a second line. A reading
 * that cannot be had is said so and leaves the buttons on: the service checks again when the answer is sent.
 */
export function servedAccess(gates: readonly Gate[], served: ServedReadings): GateAccess {
  const lost = gates.find((g) => g.unreadable);
  if (lost) return { ok: false, tone: "err", lines: [`${gates.length > 1 ? `${lost.run}: ` : ""}${lost.unreadable}`] };
  if (gates.length > 1) {
    const shape = batchShape(gates);
    if (!shape.ok) return { ok: false, tone: "err", lines: [shape.reason] };
  }
  if (served.state === "reading") return { ok: false, tone: "neutral", lines: ["Reading who may answer…"] };
  if (served.state === "failed") return { ok: true, tone: "neutral", lines: [`Whether you may answer could not be read: ${served.message} The service checks when you answer.`] };
  const many = gates.length > 1;
  const at = (g: Gate) => (many ? `${g.run}: ` : "");
  // Bars first, over every gate: one unlisted or unread gate earlier in a batch must not switch the buttons on for a
  // later gate the service bars.
  for (const g of gates) {
    const r = served.readings[g.run];
    if (r?.nobody_can_answer === true) return { ok: false, tone: "err", lines: [`${at(g)}Nobody can answer this`, ...(r.why_not ? [r.why_not] : [])] };
    if (r?.can_answer === false) return { ok: false, tone: "warn", lines: [`${at(g)}${r.why_not || "Not yours to answer."}`] };
  }
  for (const g of gates) {
    const r = served.readings[g.run];
    if (!r) return { ok: true, tone: "neutral", lines: [`${at(g)}The service's inbox does not list this gate now; it checks when you answer.`] };
    if (r.can_answer === null) return { ok: true, tone: "neutral", lines: [`${at(g)}The service did not say whether you may answer; it checks when you do.`] };
  }
  return { ok: true, tone: "neutral", lines: [] };
}

/* ═══════════════════ a batch's sample ═══════════════════ */

/** How many of a batch's gates are shown with their evidence before one answer goes to all of them. */
export const SAMPLE_SIZE = 3;

/** Fisher–Yates on a copy, with the given source of randomness in [0, 1). */
function shuffled<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rng() * (i + 1)));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * A sample of a batch's gates to read before answering them together:
 * `size` picked at random, or every gate when the batch has `size` or fewer.
 * Runs in `avoid` (already shown) are picked only when too few others are
 * left. The sample keeps the batch's order, so it reads like the list.
 */
export function sampleGates(runs: readonly string[], size: number = SAMPLE_SIZE, rng: () => number = Math.random, avoid: readonly string[] = []): string[] {
  const n = Math.max(0, Math.floor(size));
  if (runs.length <= n) return [...runs];
  const picked = new Set([...shuffled(runs.filter((r) => !avoid.includes(r)), rng), ...shuffled(runs.filter((r) => avoid.includes(r)), rng)].slice(0, n));
  return runs.filter((r) => picked.has(r));
}

/**
 * "Show another": a new sample that prefers gates not shown yet in this
 * batch, and once every gate has been shown starts a new round that avoids
 * the ones on screen. `seen` grows with each sample. A batch of `size` or
 * fewer has nothing else to show: the sample is the whole batch.
 */
export function nextSample(runs: readonly string[], current: readonly string[], seen: readonly string[], size: number = SAMPLE_SIZE, rng: () => number = Math.random): { sample: string[]; seen: string[] } {
  if (runs.length <= size) return { sample: [...runs], seen: [...runs] };
  const inBatch = new Set(runs);
  let shown = [...new Set([...seen, ...current])].filter((r) => inBatch.has(r));
  if (runs.every((r) => shown.includes(r))) shown = current.filter((r) => inBatch.has(r));
  const sample = sampleGates(runs, size, rng, shown);
  return { sample, seen: [...new Set([...shown, ...sample])] };
}

export interface BatchCount {
  /** Gates in the batch. */
  total: number;
  /** Gates the shared answer goes to: every one not answered on its own. */
  shared: number;
  /** Gates answered on their own (the per-item override). */
  own: number;
  /** Gates in the sample on screen. */
  sampled: number;
  /** Distinct gates shown in any sample of this batch so far. */
  seen: number;
}

/** What the batch dialog says it is about to do: how many gates, how many take the shared answer, and how many a person has read. */
export function batchCount(runs: readonly string[], ownRuns: readonly string[], sample: readonly string[], seen: readonly string[] = sample): BatchCount {
  const inBatch = new Set(runs);
  const own = new Set(ownRuns.filter((r) => inBatch.has(r))).size;
  return { total: runs.length, shared: runs.length - own, own, sampled: sample.filter((r) => inBatch.has(r)).length, seen: new Set([...seen, ...sample].filter((r) => inBatch.has(r))).size };
}

/* ═══════════════════ time ═══════════════════ */

/** A deadline as a countdown: `2d 4h`, `3h 12m`, `8m`, `40s`, or `overdue 2h`. Null deadline reads as "no deadline". */
export function countdown(deadline: string | null, now: number): { text: string; overdue: boolean; soon: boolean } {
  if (!deadline) return { text: "no deadline", overdue: false, soon: false };
  const at = Date.parse(deadline);
  if (Number.isNaN(at)) return { text: "no deadline", overdue: false, soon: false };
  const left = at - now;
  const span = (ms: number) => {
    const s = Math.floor(Math.abs(ms) / 1000);
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ${m % 60}m`;
    const d = Math.floor(h / 24);
    return `${d}d ${h % 24}h`;
  };
  if (left <= 0) return { text: `overdue ${span(left)}`, overdue: true, soon: true };
  return { text: span(left), overdue: false, soon: left < 3_600_000 };
}

/* ═══════════════════ attention ═══════════════════ */

/**
 * A row's kind as the queue reads it. Screening removed `injection` and raises `alert` (an alert of its alert core:
 * family, count, threshold, scope); lib/api/l5.ts still parses the kinds it knows (patch request to add `alert`), so
 * the table is keyed by the kind's name and an unknown kind reads as its own words.
 */
export const ATTENTION_LABEL: Record<string, string> = {
  gate: "gate",
  run: "run",
  fleet: "agent held",
  lockdown: "lockdown",
  refusal: "refusal",
  budget: "budget",
  dead_letter: "dead letter",
  health: "health",
  drift: "drift",
  guardian: "guardian",
  side_channel: "side channel",
  breaker: "breaker",
  override: "override",
  rollback: "rollback",
  policy_rollback: "Policy rollback",
  attestation: "Attestation",
  alert: "Alert",
  retrieval: "Refused retrievals",
};

export const attentionLabel = (kind: string): string => ATTENTION_LABEL[kind] ?? kind.replace(/_/g, " ");

/**
 * Whose a row is: the agent or workload it names. An alert says its scope: "no workload" for detections tied to no
 * workload (scope `no_workload`, or a null `workload_id`), "the deployment" for a deployment-wide one; never empty.
 */
export function attentionWorkload(item: Pick<AttentionItem, "kind" | "agent" | "data">): string {
  if ((item.kind as string) !== "alert") return item.agent;
  const d = item.data ?? {};
  if (d.scope === "deployment") return "the deployment";
  if (d.scope === "no_workload" || d.workload_id === null || (!d.workload_id && !item.agent)) return "no workload";
  return typeof d.workload_id === "string" && d.workload_id ? d.workload_id : item.agent;
}

export const ACTION_LABEL: Record<AttentionItem["action"]["kind"], string> = {
  answer: "Answer",
  replay: "Replay",
  check: "Re-check",
  open: "Open",
  kill: "Kill…",
  hold: "Hold",
  close: "Close breaker",
  pause: "Pause agent…",
  redirect: "Redirect…",
  resume: "Resume…",
  lift: "Lift…",
};

/**
 * The severity (1 to 10) from which a row reads as urgent. The platform's
 * scale: a gate past its deadline 10, a gate due within the hour 9, the
 * lockdown 9, an open breaker 8, any other gate 6, a failed run 5, a paused
 * agent 5, a draining agent 4, a stopped run 3.
 */
export const URGENT_SEVERITY = 8;

/** What a gate stands in front of (`holds`), as its tag reads. */
export const HOLDS_LABEL: Record<string, string> = { sink: "holds a sink", destructive: "destructive call", risky: "risky call", write: "write call" };

/**
 * The order the queue reads in: the platform's rank (severity first, then age) first,
 * the nearer deadline next among equals, then the older row, then the id so
 * the order is total. Rows arrive ranked; this holds the order when a row
 * is added or aged between reads.
 */
export function orderAttention(items: readonly AttentionItem[]): AttentionItem[] {
  const deadline = (x: AttentionItem) => (x.deadline ? Date.parse(x.deadline) : Number.POSITIVE_INFINITY);
  return [...items].sort((a, b) => b.rank - a.rank || deadline(a) - deadline(b) || b.age_s - a.age_s || a.id.localeCompare(b.id));
}

/** The one verb that clears a row, as the button reads. */
export function attentionVerb(item: AttentionItem): string {
  // An alert's door is `POST /api/alerts/{id}/acknowledge` or `/resolve`: the verb is the door's.
  if ((item.kind as string) === "alert" && /\/api\/alerts\/[^/]+\/(acknowledge|resolve)$/.test(item.action.path)) return item.action.path.endsWith("/resolve") ? "Resolve" : "Acknowledge";
  if (clearsHere(item)) return item.action.path.endsWith("/dismiss") ? "Dismiss" : item.action.path.endsWith("/recheck") ? "Check again" : "Clear";
  return ACTION_LABEL[item.action.kind];
}

/** Whether pressing the row calls the queue's own door for it: an alert's step, a reviewed block, a delivery, the screener's check. */
export function clearsHere(item: Pick<AttentionItem, "action">): boolean {
  return item.action.method === "POST" && /^\/api\/(attention\/.+\/(dismiss|clear|recheck)|alerts\/[^/]+\/(acknowledge|resolve))$/.test(item.action.path);
}

/** The row's other door, where the service names one: an ended run is opened to read it, and dismissed once read. */
export function dismissalOf(item: AttentionItem): AttentionItem | null {
  const path = item.data?.dismiss;
  if (item.kind !== "run" || typeof path !== "string") return null;
  const other = { ...item, action: { ...item.action, kind: "open" as const, method: "POST", path, body: null, href: undefined } };
  return clearsHere(other) ? other : null;
}

/** What a row's button asks of the person, as its door does; undefined where it only opens or reads something. */
export function attentionPermission(item: AttentionItem): Permission | undefined {
  if ((item.kind as string) === "alert" || clearsHere(item)) return "approve";
  const k = item.action.kind;
  if (k === "answer") return "approve";
  if (k === "close" || k === "lift") return "configure";
  return k === "replay" || k === "kill" || k === "hold" || k === "pause" || k === "redirect" || k === "resume" ? "run" : undefined;
}

/** Whether that door also takes the right held at some scopes only: one run, one gate or one alert. The fleet, lockdown and breaker doors do not. */
export const attentionScoped = (item: AttentionItem): boolean => (item.kind as string) === "alert" || ["answer", "kill", "hold", "redirect"].includes(item.action.kind);

/** One end of a side channel: the agent, the record it ran in, and the in-process sub-run inside that record when the read or write happened there. */
export interface ChannelEnd {
  agent: string;
  run: string;
  sub_run: string | null;
}

export interface SideChannel {
  writer: ChannelEnd;
  reader: ChannelEnd;
  /** Every sub-run involved, at most 20. */
  sub_runs: string[];
  reads: number;
  refused: number;
  /** A tainted value crossed. */
  tainted: boolean;
  keys: string[];
  both_ways: boolean;
}

const s_ = (v: unknown): string => (typeof v === "string" ? v : "");
const n_ = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const o_ = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const end = (v: unknown): ChannelEnd => {
  const e = o_(v);
  return { agent: s_(e.agent), run: s_(e.run), sub_run: s_(e.sub_run) || null };
};

/** A side channel's two ends and what crossed, from the item's `data`; null for any other kind. */
export function sideChannelOf(item: Pick<AttentionItem, "kind" | "data">): SideChannel | null {
  if (item.kind !== "side_channel" || !item.data) return null;
  const d = item.data;
  return {
    writer: end(d.writer),
    reader: end(d.reader),
    sub_runs: Array.isArray(d.sub_runs) ? d.sub_runs.map(s_).filter(Boolean) : [],
    reads: n_(d.reads),
    refused: n_(d.refused),
    tainted: d.tainted === true,
    keys: Array.isArray(d.keys) ? d.keys.map(s_).filter(Boolean) : [],
    both_ways: d.both_ways === true,
  };
}

/** When a drift was first seen (the item ages from then); null for any other kind, or a backend that does not say. */
export function driftFirstSeen(item: Pick<AttentionItem, "kind" | "data">): string | null {
  if (item.kind !== "drift") return null;
  return s_(item.data?.first_seen) || null;
}

/* ═══════════════════ the L8 kinds ═══════════════════ */

/** The eval a drift item was read against (L8: `data.benchmark`), when the recent window moved past the benchmark of what production runs. */
export interface DriftBenchmark {
  id: string;
  digest: string;
  version: number | null;
  set: string;
  at: string;
  cases: number;
  labeled: boolean;
}

/** A drift item's benchmark, or null for any other kind or a drift read only against the trailing baseline. */
export function driftBenchmarkOf(item: Pick<AttentionItem, "kind" | "data">): DriftBenchmark | null {
  if (item.kind !== "drift" || !item.data) return null;
  const b = o_(item.data.benchmark);
  if (!s_(b.id)) return null;
  return { id: s_(b.id), digest: s_(b.digest), version: typeof b.version === "number" ? b.version : null, set: s_(b.set), at: s_(b.at), cases: n_(b.cases), labeled: b.labeled === true };
}

/** The benchmark in a line: `against the benchmark ev-… (version 1, triage-bench, 3 cases, labeled)`. */
export function driftBenchmarkLine(b: DriftBenchmark): string {
  const parts = [b.version !== null ? `version ${b.version}` : b.digest.slice(0, 8), b.set, `${b.cases} case${b.cases === 1 ? "" : "s"}`, b.labeled ? "labeled" : ""].filter(Boolean);
  return `against the benchmark ${b.id} (${parts.join(", ")})`;
}

/** What a drift item's pause sends to the fleet door: the agents and the backend's reason. Null for any other row. */
export function pauseOf(item: Pick<AttentionItem, "action" | "agent">): { agents: string[]; reason: string } | null {
  if (item.action.kind !== "pause") return null;
  const b = item.action.body ?? {};
  const agents = Array.isArray(b.agents) ? b.agents.map(s_).filter(Boolean) : item.agent ? [item.agent] : [];
  return agents.length ? { agents, reason: s_(b.reason) } : null;
}

/** The guidance a redirect the guardian could not make would send. "" for any other row. */
export function redirectGuidanceOf(item: Pick<AttentionItem, "action">): string {
  return item.action.kind === "redirect" ? s_(item.action.body?.guidance) : "";
}

/** An override item's record (`data.override`): who passed what, and why. Null for any other kind. */
export function overrideOfAttention(item: Pick<AttentionItem, "kind" | "data">): { reason: string; by: string; passed: string[]; version: number | null; environment: string } | null {
  if (item.kind !== "override" || !item.data) return null;
  const o = o_(item.data.override);
  return {
    reason: s_(o.reason),
    by: s_(o.by),
    passed: Array.isArray(o.passed) ? o.passed.map(s_).filter(Boolean) : [],
    version: typeof item.data.version === "number" ? item.data.version : null,
    environment: s_(item.data.environment) || "production",
  };
}

/** A rollback item's from and to, and the runs it flagged. Null for any other kind. */
export function rollbackOfAttention(item: Pick<AttentionItem, "kind" | "data" | "runs">): { from: number | null; to: number | null; reason: string; flagged: string[] } | null {
  if (item.kind !== "rollback" || !item.data) return null;
  const v = (x: unknown) => (typeof o_(x).version === "number" ? (o_(x).version as number) : null);
  const flagged = Array.isArray(item.data.flagged) ? item.data.flagged.map(s_).filter(Boolean) : item.runs;
  return { from: v(item.data.from), to: v(item.data.to), reason: s_(item.data.reason), flagged };
}

/**
 * What a gate's deadline does on this deployment, in one place: every screen
 * that speaks of a gate's timeout or escalation says it through these. Each
 * worker checks for passed deadlines every 30 seconds (backend:
 * engine/gates.py `expire_due`): a gate set to escalate moves to the next
 * role on its chain with a new deadline; otherwise, or when the chain is
 * spent, the run is aborted and fails naming the gate. A gate never proceeds
 * by itself.
 */
export const GATE_TIMEOUT_LINE = "Unanswered in time, a gate escalates if set to, else the run fails.";

/** What a passed timeout does, in a few words, for a field or a line beside one gate. */
export const GATE_TIMEOUT_SHORT = "Then it escalates if set to, else the run fails";

/** One gate's deadline, as the inbox and the run record state it. */
export function gateDeadlineLine(deadline: string | null | undefined, when: (iso: string) => string = (iso) => iso): string {
  if (!deadline) return "Waits until answered; no deadline.";
  return `Deadline ${when(deadline)}: then escalates if set to, else the run fails.`;
}

/* ═══════════════════ content withheld from a reader (W3-approvals-ui-05) ═══════════════════ */

/**
 * The words for a field the service withheld (`{"withheld": "needs replay.read"}`, governance/runs.py `withheld_gate`), or
 * null when the value is not withheld. Reads the marker itself, its JSON text, the Python text the inbox title carries
 * while approvals builds it with `str()` (`{'withheld': 'needs replay.read'}`), and the "[object Object]" a reader that
 * passed the marker through `String()` left behind (then without its reason).
 */
export function withheldText(v: unknown): string | null {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o);
    return keys.length === 1 && keys[0] === "withheld" ? `Content withheld${typeof o.withheld === "string" && o.withheld.trim() ? `: ${o.withheld.trim()}` : ""}` : null;
  }
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (t === "[object Object]") return "Content withheld";
  const m = /^\{\s*["']withheld["']\s*:\s*["']([^"']*)["']\s*\}$/.exec(t);
  return m ? `Content withheld${m[1].trim() ? `: ${m[1].trim()}` : ""}` : null;
}

/** A text field shown as the service sent it, or as withheld; never "[object Object]". */
export const shownText = (v: unknown): string => withheldText(v) ?? (typeof v === "string" ? v : v === null || v === undefined ? "" : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v));

/**
 * A gate as the dialog draws it when the service withheld its content: what it asks, each item, its trail's details and
 * summaries read as one short withheld line; what it presents and decides emptied, with the same line as the gate's
 * warning. Who, when, the approvers and the shape stay as served. A gate with nothing withheld comes back unchanged.
 */
export function clearWithheld(g: Gate): Gate {
  let reason = "";
  const take = (v: unknown): string | null => {
    const w = withheldText(v);
    if (w && (!reason || w.length > reason.length)) reason = w;
    return w;
  };
  const decided = take(g.decided) !== null;
  const evDecided = take(g.evidence.decided) !== null;
  const presented = take(g.evidence.presented) !== null;
  // The shell's decoder (I3, lib/api/l5.ts `withheld`) serves a withheld `asks` as "" with its reason in `withheld`: that
  // reason makes the line too, or a reader without replay.read would see an empty request and no word of why.
  const own = (g as { withheld?: unknown }).withheld;
  const ownLine = typeof own === "string" ? take({ withheld: own }) : null;
  const asks = take(g.asks) ?? (ownLine !== null && !g.asks ? ownLine : null);
  const HELD = "\u0000withheld";
  const items = g.items.map((it) => (take(it.fields) !== null || take(it.title) !== null ? { ...it, title: HELD, fields: {} as Record<string, unknown> } : it));
  const trail = g.evidence.trail.map((e) => ({ ...e, detail: take(e.detail) !== null ? HELD : e.detail, summary: take(e.summary) !== null ? "" : e.summary }));
  if (!reason) return g;
  return {
    ...g,
    asks: asks !== null ? reason : g.asks,
    items: items.map((it) => (it.title === HELD ? { ...it, title: reason } : it)),
    decided: decided ? {} : g.decided,
    evidence: { ...g.evidence, decided: evDecided ? {} : g.evidence.decided, presented: presented ? {} : g.evidence.presented, trail: trail.map((e) => (e.detail === HELD ? { ...e, detail: reason } : e)) },
    warning: g.warning || reason,
  };
}
