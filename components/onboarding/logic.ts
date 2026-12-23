/**
 * The onboarding wizard's logic, free of React and of the network: the draft a person fills in, what each step still
 * needs, the request bodies the service takes, the approvals a submission will need and who can give them, and the
 * progress of a submission read back from the service.
 *
 * Agents and applications are one flow. What differs is a capability, not a product: a workload that opens runs and
 * calls tools through the broker (an attached agent), or a chat application whose prompt the platform holds. Every
 * other step (identity, use case, models, screening, limits, review) is the same.
 */

import type { ToolChanges } from "@/lib/tool-changes";
import { DATA_CLASSES, type DataClass } from "@/lib/api/pending";
import { slugOf } from "@/lib/attached";
import { stamp } from "@/lib/when";

export type Kind = "agent" | "application";
export type ScreeningMode = "enforce" | "monitor";
export type GateAt = "" | "read" | "write" | "risky" | "destructive";
export type BudgetPeriod = "day" | "week" | "month";
export type RiskTier = "unset" | "high" | "low";
export type Environment = "high" | "low";

/**
 * One worker of a workload (RW-25): the workload issuer registered at Access that signs its token (an authorization
 * server of purpose `workload`, by id), the subject that token carries, a label that names the worker, and the
 * environment its subject is issued in ("" = any: not verified, which `allowed_environments` refuses).
 */
export interface IssuerDraft {
  /** A stable identity for the editor's list (never sent). */
  uid?: string;
  issuer: string;
  subject: string;
  label: string;
  environment: "" | Environment;
}

/** The longest worker label the service takes (workloads/issuers.py `checked`). */
export const MOST_LABEL = 120;

export interface GateDraft {
  /** A stable identity for the editor's list (never sent). */
  uid?: string;
  name: string;
  approver_role: string;
  threshold: string;
  timeout: string;
  on_timeout: "escalate" | "stop";
  escalate_to: string;
  /** The risk from which the agent's tool calls wait at this gate; "" = not set. */
  at_or_above?: GateAt;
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
  /* placement (contracts/16 section 5): sent only when set, so a bundle without them is unchanged */
  riskTier: RiskTier;
  /** Empty: any environment. */
  environments: Environment[];
  issuers: IssuerDraft[];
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
  /* agents: grants; both kinds: where a person approves an action (an application's is sent only when set) */
  grants: string[];
  gateAt: GateAt;
  /* applications */
  systemPrompt: string;
  answers: "text" | "blocks";
  stores: string[];
  /* screening */
  preset: string;
  /** What it asks for; empty: nothing asked. The person who approves it chooses either way. */
  screeningMode: ScreeningMode | "";
  /* limits */
  rpm: string;
  tokensPerDay: string;
  costPerDay: string;
  budget: string;
  budgetPeriod: BudgetPeriod;
  /** Per-run caps (an agent's runs; RW-81): steps, seconds and dollars one run may take, blank for none. */
  runSteps: string;
  runSeconds: string;
  runCost: string;
  /** What happens to a run at a cap. */
  runAction: RunAction;
}

/** What happens to a run that reaches a per-run cap (contracts/16 section 4 `action`). */
export type RunAction = "refuse" | "hold" | "stop";
export const RUN_ACTIONS: { value: RunAction; label: string }[] = [
  { value: "refuse", label: "Refuse the next call" },
  { value: "hold", label: "Hold for a person" },
  { value: "stop", label: "Stop the run" },
];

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
    riskTier: "unset",
    environments: [],
    issuers: [],
    connect: "sdk",
    framework: "",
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
    screeningMode: "",
    rpm: "",
    tokensPerDay: "",
    costPerDay: "",
    budget: "",
    budgetPeriod: "month",
    runSteps: "",
    runSeconds: "",
    runCost: "",
    runAction: "refuse",
  };
}

/* ═══════════════════ steps ═══════════════════ */

export type StepId = "what" | "identity" | "usecase" | "models" | "tools" | "prompt" | "screening" | "limits" | "review";

export const STEP_LABEL: Record<StepId, string> = {
  what: "What you are onboarding",
  identity: "Identity and placement",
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

// An agent's id: lower-case letters, digits and '-'. An '_' is taken only in a use case's own id the register already declares:
// the service accepts such an id for that declared workload alone and refuses any other, naming why.
const AGENT_ID = /^[a-z][a-z0-9_-]{0,62}$/;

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
  // Commas and new lines separate; a space separates only before the next `type:` (a value may hold spaces: "country:Germany DE").
  return [...new Set(text.split(/[,\n]+|\s+(?=[a-z][a-z0-9_-]*:)/).map((s) => s.trim()).filter(Boolean))];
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

/** What is wrong with the worker identities typed; empty when they would be taken. An empty list is allowed. */
export function issuerProblems(issuers: IssuerDraft[], environments: Environment[] = []): string[] {
  const out: string[] = [];
  issuers.forEach((x, i) => {
    if (!x.issuer) out.push(`Worker ${i + 1} needs the workload issuer that signs its token.`);
    if (!x.subject.trim()) out.push(`Worker ${i + 1} needs the subject its token carries.`);
    else if (x.subject.trim().endsWith("*")) out.push(`Worker ${i + 1}'s subject is exact: a prefix ending in * is not a worker.`);
    if (x.label.trim().length > MOST_LABEL) out.push(`Worker ${i + 1}'s label is ${MOST_LABEL} characters at most.`);
    // workloads/keys.py placement_refusal: a token from an environment outside a non-empty list is refused 421 on every call.
    if (environments.length && !environments.includes(x.environment as Environment))
      out.push(`Worker ${i + 1}'s tokens would be refused: say which allowed environment (${environments.join(" or ")}) it is issued in.`);
  });
  // The service holds a subject once per issuer (workload_issuers' unique index on issuer and subject).
  const keys = issuers.map((x) => (x.subject.trim() ? `${x.issuer}\n${x.subject.trim()}` : ""));
  const twice = issuers.filter((_, i) => keys[i] && keys.indexOf(keys[i]) !== i).map((x) => x.subject.trim());
  if (twice.length) out.push(`A subject names one worker: ${[...new Set(twice)].join(", ")} is listed twice.`);
  return out;
}

/**
 * The placement fields of a bundle (contracts/16 section 5), at the bundle's top level beside `workload` (workloads
 * `onboarding.py` FIELDS), each sent only when set, so a bundle without them keeps its digest. A worker is sent as
 * `{issuer_id, subject, label}`, with `environment` only when it is high or low (the service takes `any` otherwise).
 */
export function placementFields(d: Draft): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (d.riskTier !== "unset") out.risk_tier = d.riskTier;
  if (d.environments.length) out.allowed_environments = [...d.environments];
  const issuers = d.issuers.filter((x) => x.subject.trim()).map((x) => ({ issuer_id: x.issuer, subject: x.subject.trim(), label: x.label.trim(), ...(x.environment ? { environment: x.environment } : {}) }));
  if (issuers.length) out.issuers = issuers;
  return out;
}

/** A model the catalogue offers, as the wizard needs it. */
export interface CatalogueModel {
  id: string;
  label: string;
  cleared_for: DataClass[];
  price_in: number | null;
  price_out: number | null;
  /** Why the service would refuse it by name (withdrawn, or not admitted), else "". */
  withdrawn: string;
}

/** An existing use case, as the wizard needs it. */
export interface UseCaseChoice {
  id: string;
  name: string;
  workload: string;
  state: string;
  data_classes: DataClass[];
  autonomy: string;
  /** Its registered gates as the service lists them. */
  gates?: unknown;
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
      if (d.kind === "agent" && d.name.trim() && !AGENT_ID.test(agentId(d))) out.push("The id starts with a letter and holds lower-case letters, digits and '-' (63 at most); '_' only in a use case's own id that the register declares.");
      if (d.kind === "agent" && d.connect === "a2a" && d.cardUrl.trim() && !/^https?:\/\//.test(d.cardUrl.trim())) out.push("The agent card URL starts with https:// or http://.");
      if (d.team.trim().length > 200) out.push("The team is 200 characters at most.");
      out.push(...scopeProblems(d.scopes));
      out.push(...issuerProblems(d.issuers, d.environments));
      break;
    case "usecase":
      if (d.useCase === NEW_USE_CASE) {
        if (!newCaseName(d)) out.push("Name the use case.");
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
      const gone = d.models.filter((id) => ctx.models?.find((x) => x.id === id)?.withdrawn);
      if (gone.length) out.push(`The service refuses these models now: ${gone.join(", ")}.`);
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
      if (d.kind === "agent") {
        for (const [label, v, whole] of [["Steps a run", d.runSteps, true], ["Seconds a run", d.runSeconds, true], ["Dollars a run", d.runCost, false]] as const) {
          const n = positive(v);
          if (Number.isNaN(n) || (whole && n !== null && !Number.isInteger(n))) out.push(`${label} is a ${whole ? "whole " : ""}number above zero, or empty for none.`);
        }
      }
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

/** The screening fields of a policy: the preset's softened controls and the mode it asks for, only when one is picked (stored only when set). */
export function screeningFields(d: Draft, presets: { name: string; screening: Record<string, "flag" | "block"> }[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const preset = presets.find((p) => p.name === d.preset);
  if (preset) out.screening = preset.screening;
  if (d.screeningMode) out.screening_mode = d.screeningMode;
  return out;
}

/**
 * An agent's per-run caps as the policy's `limits.per_run` (RW-81: per-run caps and the action at the limit go in the
 * bundle policy's `limits`, evaluated through `budgets.limits.applicable(usage, policy)`): only the caps set, with the
 * action; null when none is set, so a draft without caps sends what it sent before (and its digest is unchanged).
 */
export function perRunLimits(d: Draft): { steps?: number; duration_s?: number; cost_usd?: number; action: RunAction } | null {
  if (d.kind !== "agent") return null;
  const steps = positive(d.runSteps);
  const seconds = positive(d.runSeconds);
  const cost = positive(d.runCost);
  if (!steps && !seconds && !cost) return null;
  return { ...(steps ? { steps } : {}), ...(seconds ? { duration_s: seconds } : {}), ...(cost ? { cost_usd: cost } : {}), action: d.runAction };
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
  const run = perRunLimits(d);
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
    ...gatePolicy(d),
    limits: run ? { ...limits, per_run: run } : limits,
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
    // Presets soften an agent's controls; an application's policy takes none. The mode is sent only when one
    // is picked, so the service, not the console, says whether it takes one.
    ...(d.screeningMode ? { screening_mode: d.screeningMode } : {}),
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
  gates: "tools",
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
  if (head === "owner" || head === "scopes" || head === "risk_tier" || head === "allowed_environments" || /^issuers(\[|$)/.test(head)) return "identity";
  if (head === "workload") return sub === "kind" ? "what" : sub === "autonomy" ? "usecase" : "identity";
  if (head === "use_case") return "usecase";
  if (head === "limits") return "limits";
  if (head === "policy") {
    const s = POLICY_STEP[sub];
    if (sub === "gate_at" && kind === "application") return "screening";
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
  const base: Record<string, unknown> = { client_key: clientKey, dry_run: dryRun, owner: d.owner.trim(), scopes: scopesOf(d.scopes), ...placementFields(d) };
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
  // An application's action threshold is asked at its screening step and sent only when set, so old digests are unchanged.
  if (d.gateAt && reached(d.kind, "screening", upTo)) policy.gate_at = d.gateAt;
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

/**
 * Whether the service takes an application's `policy.gate_at` (O-32), from a dry run of the draft up to its screening
 * step with a threshold set: `taken`, or not and the service's own sentence. The dry run names its first problem only
 * (W-onboarding-78), so another problem at or before screening leaves it unknown, which is not offered either.
 */
export interface GateAtSupport {
  taken: boolean;
  reason: string;
}

export function gateAtSupport(problems: Problem[]): GateAtSupport {
  const refused = fieldRefusal(problems, "policy.gate_at");
  if (refused) return { taken: false, reason: refused };
  const before = problemsAt("application", "screening", problems);
  if (before.length) return { taken: false, reason: `whether the service takes it could not be checked: ${before[0].error}` };
  return { taken: true, reason: "" };
}

/**
 * The draft as it is checked and submitted: a new use case not named takes the workload's name, and an application's
 * approval threshold is dropped unless the service was seen to take it (a kept draft may still hold one).
 */
export function finalDraft(d: Draft, appGateAtTaken: boolean): Draft {
  return { ...d, useCaseName: newCaseName(d), ...(d.kind === "application" && !appGateAtTaken ? { gateAt: "" as const } : {}) };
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
    ...(g.at_or_above ? { at_or_above: g.at_or_above } : {}),
  }));
}

const RISKS: GateAt[] = ["read", "write", "risky", "destructive"];

/**
 * An agent's gates in its policy: one rule per gate of its use case (the new one, or the one it joins), which the tool broker enforces, so the approval
 * finds each gate held. A gate with no risk of its own holds from the level "a person approves tool calls at" names, else
 * from write. The first rule that applies to a call answers it, so the strictest risk comes first; the plain level keeps
 * holding what no gate of the use case does. With no gate, the plain level alone.
 */
export function gatePolicy(d: Pick<Draft, "gates" | "gateAt">): { gate_at: GateAt } | { gates: Record<string, unknown>[] } {
  const own = d.gates.filter((g) => gateProblems(g, 0).length === 0);
  if (!own.length) return { gate_at: d.gateAt };
  const rules = own.map((g) => ({
    at_or_above: g.at_or_above || d.gateAt || "write",
    approvers: [g.approver_role.trim()],
    timeout_s: minutes(g.timeout) * 60,
    on_timeout: g.on_timeout === "stop" ? "abort" : "escalate",
    ...(g.on_timeout === "escalate" ? { escalate_to: [g.escalate_to.trim()] } : {}),
  }));
  rules.sort((a, b) => RISKS.indexOf(b.at_or_above as GateAt) - RISKS.indexOf(a.at_or_above as GateAt));
  const lowest = RISKS.indexOf(rules[rules.length - 1].at_or_above as GateAt);
  return { gates: d.gateAt && RISKS.indexOf(d.gateAt) < lowest ? [...rules, { at_or_above: d.gateAt }] : rules };
}

export interface UseCaseGateWire {
  name: string;
  approver_role: string;
  threshold: string;
  timeout_minutes: number;
  on_timeout: "escalate" | "stop";
  escalate_to?: string;
}

/* ═══════════════════ what a new key may do ═══════════════════ */

const REFUSED_UNTIL = "Its calls are refused until a platform admin approves it. You can test its connection now.";

/**
 * The one line the result screen and the status page say about a new key. An agent's key works once its attachment is
 * approved. An application's follows the deployment's `application_approval` control (RW-34): `record`, it works now and
 * its approval is recorded; `enforce`, it is refused until approved; unknown (the service does not list the control),
 * the line says so instead of guessing.
 */
export function keyLine(kind: Kind, approvedNow: boolean, appApproval: "record" | "enforce" | null): string {
  if (approvedNow) return "It works now.";
  if (kind === "agent") return REFUSED_UNTIL;
  if (appApproval === "record") return "It works now; its approval is recorded and shown until someone gives it.";
  if (appApproval === "enforce") return REFUSED_UNTIL;
  return "Whether it works before approval is the deployment's application_approval control, which this service does not list.";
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
/** A moment in the reader's own zone, with the zone's name. */
export const utc = (t: string | null | undefined): string => stamp(t);

/** An onboarded workload's approval as the workload register answers it (both kinds). */
export interface WorkloadRead {
  id: string;
  name: string;
  owner: string;
  blocked: boolean;
  key_prefix: string | null;
  policy_digest: string | null;
  /** What changed in its tools since the last approval; only while it waits for one. */
  tool_changes?: ToolChanges | null;
  /** Where an approval is given: the register's address. */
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
  } else {
    const approved = workload.approval?.state === "approved";
    const proposers = workload.approval?.proposed_by ?? [];
    rows.push({ what: `${noun} proposed`, state: "done", line: proposers.length ? `by ${proposers.join(", ")}` : "" });
    rows.push({
      what: `${noun} approved`,
      state: approved ? "done" : "waiting",
      line: approved ? [who(workload.approval?.by) ? `by ${who(workload.approval?.by)}` : "", utc(workload.approval?.at)].filter(Boolean).join(" · ") : "waits for a platform admin",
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
  /** What its approver reads of its tools; its digest is in `body`. */
  tool_changes?: ToolChanges | null;
  /** Who took a step that is done, and when, when the service says (api/workloads.md section 6, requested of workloads). */
  by?: string;
  at?: string;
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

/**
 * A step's state as the service reads it now. A step whose record changed after submission is `changes_requested`; the
 * service computes the word on every read (workloads/onboarding.py `_status`), so no stored bundle carries another one.
 */
const STEP_STATE: Record<string, StepState> = { approved: "done", awaiting: "waiting", changes_requested: "failed" };

/**
 * The rows of a bundle's progress, read from the steps the service answers: who did each, or who may. A done step names
 * who took it from the step itself when the service says so, else from `by` (the records' own reading, keyed by step).
 */
export function bundleProgress(kind: Kind, b: BundleRead, by: Record<string, string> = {}): ProgressRow[] {
  const rows: ProgressRow[] = [{ what: kind === "agent" ? "Agent proposed" : "Application proposed", state: "done", line: [b.proposed_by.email || b.proposed_by.sub, utc(b.created_at)].filter(Boolean).join(" · ") }];
  for (const s of b.steps) {
    const state = STEP_STATE[s.state] ?? "waiting";
    const line =
      state === "done"
        ? (s.by ? [`by ${s.by}`, utc(s.at)].filter(Boolean).join(" · ") : by[s.step]) || "approved"
        : state === "failed"
          ? "changed since it was submitted: the submitted version can no longer be approved"
          : s.eligible.length
            ? `can be given by ${s.eligible.join(", ")}`
            : s.blocked_by || "nobody can give it yet";
    rows.push({ what: (STEP_TITLE[s.step] ?? (() => s.what))(kind), state, line, step: s.step, ...(state === "failed" ? { word: "changed" } : {}) });
  }
  return rows;
}

/** Whether every done step of a bundle already says who took it, so the register need not be read for it (one round trip fewer). */
export const bundleSaysWho = (b: BundleRead): boolean => b.steps.every((s) => s.state !== "approved" || Boolean(s.by));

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

/** A stable identity for a row of an editor's list. */
export const newUid = (): string => crypto.randomUUID();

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
  const draft: Draft = { ...emptyDraft(d.kind), ...d };
  // Rows written before their editor kept a stable identity get one now, so removing one never moves another's values.
  draft.gates = (Array.isArray(draft.gates) ? draft.gates : []).map((g) => (g.uid ? g : { ...g, uid: newUid() }));
  draft.issuers = (Array.isArray(draft.issuers) ? draft.issuers : []).map((x) => ({ ...x, issuer: typeof x.issuer === "string" ? x.issuer : "", environment: x.environment === "high" || x.environment === "low" ? x.environment : "", uid: x.uid || newUid() }));
  return { draft, at: Math.max(0, Math.floor(o.at)), clientKey: o.clientKey };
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
