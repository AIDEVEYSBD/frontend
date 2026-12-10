/**
 * The onboarding wizard's logic, free of React and of the network: the draft a person fills in, what each step still
 * needs, the request bodies the service takes, the approvals a submission will need and who can give them, and the
 * progress of a submission read back from the service.
 *
 * Agents and applications are one flow. What differs is a capability, not a product: a workload that opens runs and
 * calls tools through the broker (an attached agent), or a chat application whose prompt the platform holds. Every
 * other step (identity, use case, models, screening, limits, review) is the same.
 */

import { DATA_CLASSES, type DataClass } from "@/lib/api/pending";
import { slugOf } from "@/lib/attached";

export type Kind = "agent" | "application";
export type ScreeningMode = "enforce" | "monitor";
export type GateAt = "" | "read" | "write" | "risky" | "destructive";
export type BudgetPeriod = "day" | "week" | "month";
export type Permission = "configure" | "approve";

export interface GateDraft {
  /** A stable identity for the editor's list (never sent). */
  uid?: string;
  name: string;
  approver_role: string;
  threshold: string;
  timeout: string;
  on_timeout: "escalate" | "stop";
  escalate_to: string;
}

export interface Draft {
  kind: Kind;
  /* identity and owner */
  name: string;
  /** An agent's id as typed; empty means the id is derived from the name. Applications are given an id by the service. */
  id: string;
  owner: string;
  /** An agent's team, stored as its attachment's owner team (applications take none). */
  team: string;
  /** Resource scope references for authorization, written `type:value` and separated by commas or spaces. */
  scopes: string;
  connect: "sdk" | "a2a";
  framework: string;
  language: string;
  cardUrl: string;
  /* use case */
  useCase: string;
  useCaseName: string;
  autonomy: string;
  ceiling: DataClass;
  gates: GateDraft[];
  /* models, in order: the first is the default */
  models: string[];
  /** An agent's fallbacks, in order: models it may name, tried when the default's endpoint fails. */
  fallbacks: string[];
  /* agents */
  grants: string[];
  gateAt: GateAt;
  /* applications */
  systemPrompt: string;
  answers: "text" | "blocks";
  stores: string[];
  /* screening */
  preset: string;
  screeningMode: ScreeningMode;
  /* limits */
  rpm: string;
  tokensPerDay: string;
  costPerDay: string;
  budget: string;
  budgetPeriod: BudgetPeriod;
}

/** A new use case is the default: a use case that already exists is picked by its id in `useCase`. */
export const NEW_USE_CASE = "";

/** The grant every agent starts with when the deployment offers it: recording a finding is the least an agent does. */
export const MINIMUM_GRANT = "finding.record";

export function emptyDraft(kind: Kind, owner = ""): Draft {
  return {
    kind,
    name: "",
    id: "",
    owner,
    team: "",
    scopes: "",
    connect: "sdk",
    framework: "langgraph",
    language: "python",
    cardUrl: "",
    useCase: NEW_USE_CASE,
    useCaseName: "",
    autonomy: "",
    ceiling: "internal",
    gates: [],
    models: [],
    fallbacks: [],
    grants: [],
    gateAt: "",
    systemPrompt: "",
    answers: "text",
    stores: [],
    preset: "",
    screeningMode: "enforce",
    rpm: "",
    tokensPerDay: "",
    costPerDay: "",
    budget: "",
    budgetPeriod: "month",
  };
}

/* ═══════════════════ steps ═══════════════════ */

export type StepId = "what" | "identity" | "usecase" | "models" | "tools" | "prompt" | "screening" | "limits" | "review";

export const STEP_LABEL: Record<StepId, string> = {
  what: "What you are onboarding",
  identity: "Identity and owner",
  usecase: "Use case",
  models: "Models",
  tools: "Tools and grants",
  prompt: "System prompt",
  screening: "Screening",
  limits: "Limits and budget",
  review: "Review",
};

/** The steps for a kind, in order: tools for an agent, the system prompt for an application. */
export function stepsOf(kind: Kind): StepId[] {
  return ["what", "identity", "usecase", "models", kind === "agent" ? "tools" : "prompt", "screening", "limits", "review"];
}

/** An agent's id: the one typed, else the name's slug. */
export function agentId(d: Draft): string {
  return d.id.trim() || slugOf(d.name);
}

const AGENT_ID = /^[a-z][a-z0-9-]{0,62}$/;

/** A number typed in a field: null when empty, NaN when not a positive number. */
export function positive(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : Number.NaN;
}

/** The data classes at or below a ceiling, least sensitive first: what a use case with that ceiling handles. */
export function classesUpTo(ceiling: DataClass): DataClass[] {
  return DATA_CLASSES.slice(0, DATA_CLASSES.indexOf(ceiling) + 1);
}

/** A scope reference as the service takes it (api/workloads.md section 1): `type:value`, type in lower case. */
const SCOPE = /^[a-z][a-z0-9_]{0,39}:\S{1,100}$/;
const MOST_SCOPES = 20;

/** The scopes typed, split on commas and spaces, each once, in order. */
export function scopesOf(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).filter(Boolean))];
}

/** What is wrong with the scopes typed, in plain sentences; empty when they would be taken. */
export function scopeProblems(text: string): string[] {
  const scopes = scopesOf(text);
  const bad = scopes.filter((s) => !SCOPE.test(s));
  const out: string[] = [];
  if (bad.length) out.push(`A scope is written type:value, e.g. business_unit:motion (not: ${bad.join(", ")}).`);
  if (scopes.length > MOST_SCOPES) out.push(`At most ${MOST_SCOPES} scopes.`);
  return out;
}

/** A model the catalogue offers, as the wizard needs it. */
export interface CatalogueModel {
  id: string;
  label: string;
  cleared_for: DataClass[];
  price_in: number | null;
  price_out: number | null;
}

/** An existing use case, as the wizard needs it. */
export interface UseCaseChoice {
  id: string;
  name: string;
  workload: string;
  state: string;
  data_classes: DataClass[];
  autonomy: string;
}

/** The most sensitive class a use case handles: its ceiling. */
export function ceilingOf(classes: DataClass[]): DataClass | null {
  const known = DATA_CLASSES.filter((c) => classes.includes(c));
  return known.length ? known[known.length - 1] : null;
}

export interface StepContext {
  models: CatalogueModel[] | null;
  useCases: UseCaseChoice[] | null;
}

const minutes = (t: string) => (/^\d+$/.test(t.trim()) ? Number(t.trim()) : 0);

type GateField = "name" | "approver_role" | "threshold" | "timeout" | "escalate_to";

/** What each field of a gate still needs, by field; empty when the gate is complete. */
export function gateFieldProblems(g: GateDraft): Partial<Record<GateField, string>> {
  const out: Partial<Record<GateField, string>> = {};
  if (!g.name.trim()) out.name = "needs a name.";
  if (!g.approver_role.trim()) out.approver_role = "needs the role that answers it.";
  if (!g.threshold.trim()) out.threshold = "needs what sends a run to it.";
  if (minutes(g.timeout) <= 0) out.timeout = "needs a timeout in whole minutes.";
  if (g.on_timeout === "escalate" && !g.escalate_to.trim()) out.escalate_to = "needs the role it escalates to.";
  return out;
}

/** What a gate still needs, in plain sentences; empty when it is complete. */
export function gateProblems(g: GateDraft, i: number): string[] {
  return Object.values(gateFieldProblems(g)).map((p) => `Gate ${i + 1} ${p}`);
}

/** The name a new use case is registered under: the one given, or the workload's own name when it is left blank. */
export const newCaseName = (d: Draft): string => d.useCaseName.trim() || d.name.trim();

/** What a step still needs before the person moves on, in plain sentences; empty when it is complete. */
export function stepProblems(step: StepId, d: Draft, ctx: StepContext): string[] {
  const out: string[] = [];
  switch (step) {
    case "identity":
      if (!d.name.trim()) out.push("Give it a name.");
      if (!d.owner.trim()) out.push("Name the person or team who answers for it.");
      if (d.kind === "agent" && d.name.trim() && !AGENT_ID.test(agentId(d))) out.push("The id starts with a letter and holds lower-case letters, digits and '-' (63 at most).");
      if (d.kind === "agent" && d.connect === "a2a" && d.cardUrl.trim() && !/^https?:\/\//.test(d.cardUrl.trim())) out.push("The agent card URL starts with https:// or http://.");
      if (d.team.trim().length > 200) out.push("The team is 200 characters at most.");
      out.push(...scopeProblems(d.scopes));
      break;
    case "usecase":
      if (d.useCase === NEW_USE_CASE) {
        if (!newCaseName(d)) out.push("Name the use case.");
        if (!d.autonomy) out.push("Choose an autonomy level.");
        d.gates.forEach((g, i) => out.push(...gateProblems(g, i)));
      } else if (ctx.useCases && !ctx.useCases.some((u) => u.id === d.useCase)) {
        out.push("The use case picked is no longer registered.");
      }
      break;
    case "models": {
      if (!d.models.length) out.push("Pick at least one model.");
      const uncleared = d.models.filter((id) => {
        const m = ctx.models?.find((x) => x.id === id);
        return m && !m.cleared_for.includes(d.ceiling);
      });
      if (uncleared.length) out.push(`Not cleared for ${d.ceiling} data: ${uncleared.join(", ")}.`);
      const stray = d.fallbacks.filter((id) => !d.models.slice(1).includes(id));
      if (stray.length) out.push(`A fallback is one of the agent's other models: ${stray.join(", ")}.`);
      break;
    }
    case "prompt":
      if (d.systemPrompt.length > 20000) out.push("The system prompt is longer than 20,000 characters.");
      break;
    case "limits":
      for (const [label, v] of [["Requests a minute", d.rpm], [d.kind === "agent" ? "Tokens a day" : "", d.tokensPerDay], [d.kind === "agent" ? "Dollars a day" : "Budget", d.kind === "agent" ? d.costPerDay : d.budget]] as const) {
        if (label && Number.isNaN(positive(v))) out.push(`${label} is a number above zero, or empty for none.`);
      }
      if (d.rpm.trim() && !Number.isInteger(positive(d.rpm))) out.push("Requests a minute is a whole number.");
      break;
    default:
      break;
  }
  return out;
}

/** Models that cost nothing the platform can count: with a budget, calls on them are refused. */
export function unpriced(d: Draft, models: CatalogueModel[] | null): string[] {
  return d.models.filter((id) => {
    const m = models?.find((x) => x.id === id);
    return m && (m.price_in === null || m.price_out === null);
  });
}

/* ═══════════════════ request bodies ═══════════════════ */

/** The screening fields of a policy: the preset's softened controls and, only when monitor is chosen, the mode (stored only when set). */
export function screeningFields(d: Draft, presets: { name: string; screening: Record<string, "flag" | "block"> }[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const preset = presets.find((p) => p.name === d.preset);
  if (preset) out.screening = preset.screening;
  if (d.screeningMode === "monitor") out.screening_mode = "monitor";
  return out;
}

/** `POST /api/attached`: the agent with its whole policy. */
export function attachBody(d: Draft, presets: { name: string; screening: Record<string, "flag" | "block"> }[]): Record<string, unknown> {
  const limits: Record<string, number> = {};
  const rpm = positive(d.rpm);
  const tokens = positive(d.tokensPerDay);
  const cost = positive(d.costPerDay);
  if (rpm) limits.requests_per_minute = rpm;
  if (tokens) limits.tokens_per_day = tokens;
  if (cost) limits.cost_per_day_usd = cost;
  return {
    id: agentId(d),
    name: d.name.trim(),
    mode: d.connect,
    framework: d.framework,
    language: d.connect === "sdk" ? d.language : "",
    // The attachment's owner is a team; with none typed, the person who answers for it.
    owner: d.team.trim() || d.owner.trim(),
    card_url: d.connect === "a2a" ? d.cardUrl.trim() : "",
    data_class: d.ceiling,
    model: d.models[0] ?? "",
    models: d.models,
    ...(d.fallbacks.length ? { fallbacks: d.fallbacks } : {}),
    grants: d.grants,
    gate_at: d.gateAt,
    limits,
    ...screeningFields(d, presets),
  };
}

/** `POST /api/applications`: a chatbot, or a RAG app when it reads knowledge stores, with its policy. */
export function applicationBody(d: Draft): Record<string, unknown> {
  const rag = d.stores.length > 0;
  const budget = positive(d.budget);
  const policy: Record<string, unknown> = {
    models: d.models,
    data_class: d.ceiling,
    rate_per_minute: positive(d.rpm),
    budget: budget ? { amount_usd: budget, period: d.budgetPeriod } : null,
    // Presets soften an agent's controls; an application's policy takes none. The mode is sent only when monitor is
    // chosen, so the service, not the console, says whether it takes one.
    ...(d.screeningMode === "monitor" ? { screening_mode: "monitor" } : {}),
  };
  if (rag) policy.knowledge_stores = d.stores;
  else {
    policy.system_prompt = d.systemPrompt.trim();
    policy.answers = d.answers;
  }
  return { name: d.name.trim(), class: rag ? "rag" : "chatbot", owner: d.owner.trim(), autonomy: d.autonomy || null, policy };
}

/** The step of the wizard each policy field is asked at (agents and applications share the names they share). */
const POLICY_STEP: Record<string, StepId> = {
  data_class: "usecase",
  model: "models",
  models: "models",
  fallbacks: "models",
  grants: "tools",
  gate_at: "tools",
  system_prompt: "prompt",
  answers: "prompt",
  knowledge_stores: "prompt",
  screening: "screening",
  screening_mode: "screening",
  limits: "limits",
  rate_per_minute: "limits",
  budget: "limits",
};

/** Whether step `s` comes at or before step `upTo` in a kind's order. */
function reached(kind: Kind, s: StepId, upTo: StepId): boolean {
  const order = stepsOf(kind);
  return order.indexOf(s) <= order.indexOf(upTo);
}

/**
 * The step a field the service names belongs to (`problems[].field` of a dry run, e.g. `workload.id`, `use_case.name`,
 * `policy.models`, `limits.budget`), so a refusal is shown at the step that asks for it. A field no step asks for is the
 * review's.
 */
export function fieldStep(kind: Kind, field: string): StepId {
  const [head, sub = ""] = field.split(".");
  if (head === "owner" || head === "scopes") return "identity";
  if (head === "workload") return sub === "kind" ? "what" : sub === "autonomy" ? "usecase" : "identity";
  if (head === "use_case") return "usecase";
  if (head === "limits") return "limits";
  if (head === "policy") {
    const s = POLICY_STEP[sub];
    if (s === "tools" || s === "prompt") return kind === "agent" ? "tools" : "prompt";
    return s ?? "review";
  }
  return "review";
}

/**
 * `POST /api/onboarding` (abb-tools/rebuild/api/workloads.md section 6): the whole submission as one bundle, written
 * in one transaction. The same fields as the separate addresses, split into workload, policy, limits and use case;
 * `owner` is the one owner field for both. A use case picked from the register is sent by its id (offered only when
 * the service takes one: `joinRefusal`).
 *
 * `upTo` sends only what the steps up to it ask for, so a dry run on "Next" checks what has been filled in and the
 * service's defaults stand in for the rest: the use case is left out before its step (a bundle may hold none), and so
 * are policy fields and limits not asked yet.
 */
export function bundleBody(
  d: Draft,
  presets: { name: string; screening: Record<string, "flag" | "block"> }[],
  clientKey: string,
  dryRun: boolean,
  upTo: StepId = "review",
): Record<string, unknown> {
  const uc = registrationBody(d, "");
  const useCase = d.useCase === NEW_USE_CASE ? { name: uc.name, data_classes: uc.data_classes, autonomy: uc.autonomy, gates: uc.gates } : { id: d.useCase };
  const asked = (field: string) => reached(d.kind, POLICY_STEP[field] ?? "review", upTo);
  const base: Record<string, unknown> = { client_key: clientKey, dry_run: dryRun, owner: d.owner.trim(), scopes: scopesOf(d.scopes) };
  if (reached(d.kind, "usecase", upTo)) base.use_case = useCase;
  const limitsAsked = reached(d.kind, "limits", upTo);
  if (d.kind === "agent") {
    const a = attachBody(d, presets);
    const workload: Record<string, unknown> = Object.fromEntries(["id", "name", "mode", "framework", "language", "card_url"].map((k) => [k, a[k]]));
    if (d.team.trim()) workload.team = d.team.trim();
    const policy = Object.fromEntries(Object.entries(a).filter(([k]) => !(k in workload) && k !== "owner" && k !== "limits" && asked(k)));
    return { ...base, workload: { kind: "agent", ...workload }, policy, ...(limitsAsked ? { limits: a.limits } : {}) };
  }
  const app = applicationBody(d);
  const own = app.policy as Record<string, unknown>;
  const policy = Object.fromEntries(Object.entries(own).filter(([k]) => k !== "rate_per_minute" && k !== "budget" && asked(k)));
  const limits: Record<string, unknown> = {};
  if (own.rate_per_minute !== null) limits.requests_per_minute = own.rate_per_minute;
  if (own.budget !== null) limits.budget = own.budget;
  const workload: Record<string, unknown> = { kind: "application", class: app.class, name: app.name };
  if (reached(d.kind, "usecase", upTo)) workload.autonomy = app.autonomy;
  return { ...base, workload, policy, ...(limitsAsked ? { limits } : {}) };
}

/** A problem of the service's dry run, as `problems[]` names it. */
export interface Problem {
  field: string;
  error: string;
}

/**
 * The problems that stop "Next" on a step: those the service names for that step or an earlier one. A problem of a
 * later step waits for that step (its fields still hold the defaults).
 */
export function problemsAt(kind: Kind, step: StepId, problems: Problem[]): Problem[] {
  return problems.filter((p) => reached(kind, fieldStep(kind, p.field), step));
}

/**
 * Whether the service takes a picked use case in a bundle, from its dry run of a bundle naming one by id: its own
 * sentence when it refuses the field (`use_case.id`, or `use_case` itself), "" when it takes it.
 */
export function joinRefusal(problems: Problem[]): string {
  return problems.find((p) => p.field === "use_case.id" || p.field === "use_case")?.error ?? "";
}

/** The service's sentence when a dry run refuses the field a probe sent, else "" (it takes the field). */
export function fieldRefusal(problems: Problem[], field: string): string {
  return problems.find((p) => p.field === field)?.error ?? "";
}

/** `POST /api/use-cases`: the use case bound to the workload just created. */
export function registrationBody(d: Draft, workload: string): Record<string, unknown> {
  return {
    name: d.useCaseName.trim(),
    owner: d.owner.trim(),
    data_classes: classesUpTo(d.ceiling),
    autonomy: d.autonomy,
    workload,
    gates: gatesBody(d.gates),
  };
}

/** Gates as the use-case address takes them. */
export function gatesBody(gates: GateDraft[]): UseCaseGateWire[] {
  return gates.map((g) => ({
    name: g.name.trim(),
    approver_role: g.approver_role.trim(),
    threshold: g.threshold.trim(),
    timeout_minutes: minutes(g.timeout),
    on_timeout: g.on_timeout,
    ...(g.on_timeout === "escalate" ? { escalate_to: g.escalate_to.trim() } : {}),
  }));
}

export interface UseCaseGateWire {
  name: string;
  approver_role: string;
  threshold: string;
  timeout_minutes: number;
  on_timeout: "escalate" | "stop";
  escalate_to?: string;
}

/* ═══════════════════ approvals and who can give them ═══════════════════ */

export interface Person {
  email: string;
  name: string;
  permissions: string[];
  disabled: boolean;
}

export interface ApprovalNeed {
  what: string;
  permission: Permission;
  /** The rule on who may give it, in one line. */
  rule: string;
  /** False when the service approves it as it is made (the second-person control is off) or does not ask for one. */
  needed: boolean;
}

/**
 * Every approval the submission will need, as the service enforces them today: the agent's attachment (configure,
 * someone other than whoever attached it) and the use case (approve, someone other than whoever registered it). An
 * application registered on this service has no approval of its own; that is said, not hidden. With the deployment's
 * second-person control off, the service approves an attachment as it is made and lets one person approve a use case.
 */
export function approvalsNeeded(d: Draft, secondPerson: boolean | null): ApprovalNeed[] {
  const second = secondPerson !== false;
  const other = second ? "someone other than you" : "anyone with it, you included (second-person control is off)";
  const out: ApprovalNeed[] = [];
  if (d.kind === "agent") {
    out.push({
      what: "Attachment of the agent at its policy digest",
      permission: "configure",
      rule: second ? `${other}; its key works from then` : "approved as it is made (second-person control is off)",
      needed: second,
    });
  } else {
    out.push({ what: "Registration of the application", permission: "configure", rule: "this service asks no approval: its key works once registered", needed: false });
  }
  if (d.useCase === NEW_USE_CASE) out.push({ what: "Use case, sent for approval", permission: "approve", rule: `${other}; runs wait until then`, needed: true });
  return out;
}

/** Who can give an approval: people seen here who hold the permission and are not held out, without the proposer while a second person is required. */
export function eligible(people: Person[], permission: Permission, proposer: string, secondPerson: boolean | null): Person[] {
  const me = proposer.toLowerCase();
  return people.filter((p) => !p.disabled && p.permissions.includes(permission) && (secondPerson === false || p.email.toLowerCase() !== me));
}

/* ═══════════════════ the service's answers ═══════════════════ */

/**
 * Whether an answer says the address is not served by this service at all (as opposed to a refusal by a served one):
 * 501 (not built), 405 (no such method there), or a 404 that is the router's own answer ("this service has no
 * address ...", or a bare "Not Found") rather than the platform's sentence about a record it could not find.
 */
export function isNotServed(status: number, body: unknown): boolean {
  if (status === 501 || status === 405) return true;
  if (status !== 404) return false;
  if (!body || typeof body !== "object") return true;
  const b = body as { error?: unknown; detail?: unknown };
  if (typeof b.error === "string") return b.error.startsWith("this service has no address");
  return b.detail === undefined || b.detail === "Not Found";
}

/* ═══════════════════ progress of a submission ═══════════════════ */

export type StepState = "done" | "waiting" | "failed" | "not_needed";

export interface ProgressRow {
  what: string;
  state: StepState;
  /** Who did it, or who may do it, or why it is not needed: one line. */
  line: string;
  /** The chip's word when the state's own word would mislead (a step whose record changed after submission). */
  word?: string;
  /** The approval step the row reports (`workload_approval`, `use_case_approval`), so a change request can be shown on it. */
  step?: string;
}

/** A service time (`...Z`) as the console shows it: minutes, marked UTC. */
export const utc = (t: string | null | undefined): string => (t ? `${t.slice(0, 16).replace("T", " ")} UTC` : "");

/**
 * An onboarded workload's approval as the service answers it: from the workload register when served (both kinds), else
 * from the attachment (agents) or the application, whose service asks no approval (`asked: false`).
 */
export interface WorkloadRead {
  id: string;
  name: string;
  owner: string;
  blocked: boolean;
  key_prefix: string | null;
  policy_digest: string | null;
  /** Whether the service asks for an approval of this workload at all. */
  asked: boolean;
  /** Where an approval is given: the register's address, or the attachment's. */
  approve_path: string;
  /** Awaiting: `{state: "awaiting", digest, proposed_by}`; approved: `{state: "approved", by, at, digest}`. */
  approval: { state: string; digest?: string | null; by?: { email?: string; name?: string; sub?: string } | null; at?: string | null; proposed_by?: string[] } | null;
}

export interface UseCaseRead {
  id: string;
  name: string;
  state: string;
  workload: string;
  owner: { email?: string; name?: string; sub?: string } | null;
  registered_by: { email?: string; name?: string; sub?: string } | null;
  approved_by: { email?: string; name?: string; sub?: string } | null;
}

const who = (p: { email?: string; name?: string; sub?: string } | null | undefined): string => (p ? p.name || p.email || p.sub || "" : "");

/** The approval progress of an onboarded workload, from the rows the service answers now. */
export function progressOf(kind: Kind, workload: WorkloadRead | null, useCase: UseCaseRead | null): ProgressRow[] {
  const rows: ProgressRow[] = [];
  const noun = kind === "agent" ? "Agent" : "Application";
  if (!workload) {
    rows.push({ what: `${noun} ${kind === "agent" ? "attached" : "registered"}`, state: "failed", line: "not found on this service" });
  } else if (!workload.asked) {
    rows.push({ what: `${noun} registered`, state: "done", line: "" });
    rows.push({ what: `${noun} approval`, state: "not_needed", line: "this service asks none: the key works once registered" });
  } else {
    const approved = workload.approval?.state === "approved";
    const proposers = workload.approval?.proposed_by ?? [];
    rows.push({ what: `${noun} proposed`, state: "done", line: proposers.length ? `by ${proposers.join(", ")}` : "" });
    rows.push({
      what: `${noun} approved`,
      state: approved ? "done" : "waiting",
      line: approved ? [who(workload.approval?.by) ? `by ${who(workload.approval?.by)}` : "", utc(workload.approval?.at)].filter(Boolean).join(" · ") : "waits for someone with configure who did not propose it",
      step: "workload_approval",
    });
  }
  if (!useCase) {
    rows.push({ what: "Use case registered", state: "failed", line: "no use case names this workload" });
    return rows;
  }
  rows.push({ what: "Use case registered", state: "done", line: [useCase.name, who(useCase.owner) ? `owner ${who(useCase.owner)}` : ""].filter(Boolean).join(" · ") });
  rows.push({ what: "Use case sent for approval", state: useCase.state === "draft" ? "waiting" : "done", line: useCase.state === "draft" ? "still a draft" : "" });
  rows.push({
    what: "Use case approved",
    state: useCase.state === "approved" ? "done" : "waiting",
    line: useCase.state === "approved" ? (who(useCase.approved_by) ? `by ${who(useCase.approved_by)}` : "") : "waits for someone with approve who did not register it",
    step: "use_case_approval",
  });
  return rows;
}

/* ═══════════════════ progress of a bundle (when the service serves the onboarding bundle) ═══════════════════ */

/** One approval step of a bundle as the service reads it now (api/workloads.md section 6). */
export interface BundleStep {
  step: "workload_approval" | "use_case_approval" | string;
  what: string;
  permission: string;
  second_person: boolean;
  /** Who may not take the step (the proposer, while a second person is required). */
  not: string[];
  /** People who have signed in and could take it now; empty means nobody can yet. */
  eligible: string[];
  blocked_by: string;
  /** `awaiting`, `approved`, or `changed` (the record changed after submission). */
  state: string;
  /** The address the step is taken at, as `METHOD /path`, and the body it takes. */
  address: string;
  body: Record<string, unknown>;
}

export interface BundleRead {
  bundle_id: string;
  workload_id: string;
  use_case_id: string | null;
  proposed_by: { sub?: string; email?: string; kind?: string };
  created_at: string;
  state: string;
  workload_state: string;
  key_prefix: string | null;
  steps: BundleStep[];
}

/** A step a person could take from the status page, and why this person may not when the service says so. */
export interface BundleAction {
  step: BundleStep;
  title: string;
  /** Why the signed-in person may not take it (the service's `not` list names them), else "". */
  barred: string;
  /** The inbox kind a change request goes to (`workload` for an agent or an application, CONTRACTS section 2.8). */
  changeKind: "workload" | "use_case" | "";
}

const STEP_TITLE: Record<string, (kind: Kind) => string> = {
  workload_approval: (kind) => (kind === "agent" ? "Attachment approved" : "Application approved"),
  use_case_approval: () => "Use case approved",
};

/** The service names a step whose record changed after submission `changed` (as served) or `changes_requested` (as its spec words it). */
const STEP_STATE: Record<string, StepState> = { approved: "done", awaiting: "waiting", changed: "failed", changes_requested: "failed" };

/**
 * The rows of a bundle's progress, read from the steps the service answers: who did each, or who may. `by` names who
 * gave a step that is done, per step, when the records say so (the bundle itself does not).
 */
export function bundleProgress(kind: Kind, b: BundleRead, by: Record<string, string> = {}): ProgressRow[] {
  const rows: ProgressRow[] = [{ what: kind === "agent" ? "Agent proposed" : "Application proposed", state: "done", line: [b.proposed_by.email || b.proposed_by.sub, utc(b.created_at)].filter(Boolean).join(" · ") }];
  for (const s of b.steps) {
    const state = STEP_STATE[s.state] ?? "waiting";
    const line =
      state === "done"
        ? by[s.step] || "approved"
        : state === "failed"
          ? "changed since it was submitted: the submitted version can no longer be approved"
          : s.eligible.length
            ? `can be given by ${s.eligible.join(", ")}`
            : s.blocked_by || "nobody can give it yet";
    rows.push({ what: (STEP_TITLE[s.step] ?? (() => s.what))(kind), state, line, step: s.step, ...(state === "failed" ? { word: "changed" } : {}) });
  }
  return rows;
}

/** The steps still waiting, as actions for the signed-in person. */
export function bundleActions(kind: Kind, b: BundleRead, me: string): BundleAction[] {
  const mine = me.toLowerCase();
  return b.steps
    .filter((s) => s.state === "awaiting")
    .map((s) => {
      const barred = mine && s.not.some((n) => (n || "").toLowerCase() === mine) ? "You proposed this, so someone else approves it" : "";
      const changeKind = s.step === "use_case_approval" ? "use_case" : s.step === "workload_approval" ? "workload" : "";
      return { step: s, title: (STEP_TITLE[s.step] ?? (() => s.what))(kind).replace(/ approved$/, ""), barred, changeKind };
    });
}

/** The address a step is taken at, split: `{method, path}`; null when the service named none it could be taken at. */
export function stepAddress(s: BundleStep): { method: string; path: string } | null {
  const m = /^(POST|PATCH|PUT) (\/api\/\S+)$/.exec(s.address.trim());
  if (!m || m[2].includes("{")) return null;
  return { method: m[1], path: m[2] };
}

/* ═══════════════════ the draft kept in the browser tab ═══════════════════ */

/** Where the unsent draft is kept (session storage: this tab only, gone when it closes). */
export const DRAFT_STORE = "saros.onboarding.draft";

/** What is kept: the draft, the step reached and the bundle's idempotency key, so a reload then Submit is a replay. */
export interface Kept {
  draft: Draft;
  at: number;
  clientKey: string;
}

/** The kept draft read back; null when there is none or it is not one this wizard wrote (missing fields take their defaults). */
export function keptOf(raw: string | null): Kept | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  const d = o?.draft && typeof o.draft === "object" ? (o.draft as Partial<Draft>) : null;
  if (!o || !d || (d.kind !== "agent" && d.kind !== "application") || typeof o.clientKey !== "string" || typeof o.at !== "number") return null;
  return { draft: { ...emptyDraft(d.kind), ...d }, at: Math.max(0, Math.floor(o.at)), clientKey: o.clientKey };
}

/**
 * What a kept draft becomes on arrival. A draft of the kind the link asked for (or any draft, when the link asked for
 * none) is restored. A draft of the other kind is set aside, not restored and not dropped: the wizard offers it back
 * until the person starts writing the new one.
 */
export function arrival(kept: Kept | null, asked: Kind | undefined): { restore: Kept | null; aside: Kept | null } {
  if (!kept) return { restore: null, aside: null };
  if (asked && kept.draft.kind !== asked) return { restore: null, aside: kept };
  return { restore: kept, aside: null };
}

/** One line: how many controls flag instead of blocking, and at which stages. */
export function presetHint(flags: string[]): string {
  if (flags.length === 0) return "Flags instead of blocking: nothing.";
  const stages = [...new Set(flags.map((f) => f.split(":")[0]))];
  return `Flags instead of blocking: ${flags.length} control${flags.length === 1 ? "" : "s"}, at ${stages.join(", ")}.`;
}
