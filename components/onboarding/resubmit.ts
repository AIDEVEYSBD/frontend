"use client";
/**
 * Edit and resubmit after "Request changes" (RW-81; W3-onboarding-A-02). There is no new door: the proposer edits the
 * waiting record through the existing PATCH paths, which give it a new digest, and the approver approves that digest.
 * The wizard opens prefilled from the record the register already serves (GET /api/attached for an agent, GET
 * /api/applications for an application, each with its whole policy) and, on submit, sends the PATCH in place of a bundle.
 * The workload's own use case, when it waits for approval too, is edited in the same pass and sent through its own
 * PATCH (`PATCH /api/use-cases/{id}`): RW-81 says "the waiting records".
 */
import { modeOf } from "@/lib/api/security-ui";
import { ruleModeOf } from "@/lib/rule-mode";
import { getJson, sendJson } from "@/lib/api/client";
import { waitingOf } from "@/lib/waiting";
import type { Preset } from "@/lib/api/onboarding";
import { applicationBody, attachBody, classesUpTo, emptyDraft, gateProblems, gatesBody, newUid, stepProblems, type Draft, type GateDraft, type Kind, type StepContext, type StepId } from "./logic";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const num = (v: unknown): string => (typeof v === "number" && Number.isFinite(v) && v > 0 ? String(v) : "");

/** The register reads each kind's records come from. */
export const EDIT_SOURCE: Record<Kind, string> = { agent: "/api/attached", application: "/api/applications" };

/** The wizard's link for editing a waiting record. */
export const editHref = (kind: Kind, id: string): string => `/onboarding?kind=${kind}&edit=${encodeURIComponent(id)}`;

/**
 * A field of an agent's record the wizard cannot show as stored (V1-08, V2-01): left out of the PATCH, so it stays as
 * registered, and its control is locked with the line below.
 *   - `gate_at`: the record's gates are rules the one "approves tool calls at" control cannot show (more than one, a
 *     guard, other approvers or deadlines); sending `gate_at` would replace them all with one plain gate.
 *   - `model`: the record names no default model of its own (the deployment's applies) beside an allow-list; sending
 *     the list's first as `model` would set one.
 *   - `models`: the record has no allow-list (backend attached/register.py: "empty: any model offered"); the models
 *     step can only show a list, so sending its default as the list would narrow "any model" to one. Its default and
 *     fallbacks stay with it.
 */
export type KeptField = "gate_at" | "model" | "models";
export const KEPT_LINE: Record<KeptField, string> = {
  gate_at: "This agent's gates are rules this control cannot show; they stay as registered.",
  model: "This agent names no default of its own (the deployment's applies); that stays as registered.",
  models: "This agent may name any model offered (no allow-list of its own); its models stay as registered.",
};

/** Whether `gates` is what `gate_at` makes (backend attached/register.py `_gate`): none, or one plain gate a platform admin answers within a day, then escalated. */
export function gatesFit(gates: unknown): boolean {
  if (!Array.isArray(gates)) return gates === undefined || gates === null;
  if (gates.length === 0) return true;
  if (gates.length > 1) return false;
  const g = rec(gates[0]);
  const plain = new Set(["at_or_above", "approvers", "timeout_s", "on_timeout"]);
  const approvers = strs(g.approvers);
  return (
    Object.keys(g).every((k) => plain.has(k)) &&
    approvers.length === 1 &&
    approvers[0] === "platform_admin" &&
    g.timeout_s === 86400 &&
    g.on_timeout === "escalate"
  );
}

/** The fields of a record the wizard cannot show as stored (`KeptField`); an application has none. */
export function keptOf(kind: Kind, v: unknown): KeptField[] {
  if (kind !== "agent") return [];
  const a = rec(v);
  const kept: KeptField[] = [];
  if (!gatesFit(a.gates)) kept.push("gate_at");
  if (!strs(a.models).length) kept.push("models");
  else if (!str(a.model)) kept.push("model");
  return kept;
}

/** An attached agent's view (`AttachedAgentView`) as the wizard's draft. Its own default model leads the list, as the models step reads it ("the first is the default"). */
export function draftFromAgent(v: unknown, owner: string): Draft {
  const a = rec(v);
  const limits = rec(a.limits);
  const listed = strs(a.models);
  const own = str(a.model);
  const models = listed.length ? (own && listed.includes(own) ? [own, ...listed.filter((m) => m !== own)] : listed) : own ? [own] : [];
  return {
    ...emptyDraft("agent", owner),
    id: str(a.id),
    name: str(a.name),
    team: str(a.owner),
    connect: str(a.mode) === "sdk" ? "sdk" : str(a.mode) === "a2a" ? "a2a" : emptyDraft("agent").connect,
    framework: str(a.framework) || emptyDraft("agent").framework,
    language: str(a.language) || emptyDraft("agent").language,
    cardUrl: str(a.card_url),
    ceiling: (str(a.data_class) || emptyDraft("agent").ceiling) as Draft["ceiling"],
    models,
    fallbacks: strs(a.fallbacks),
    grants: strs(a.grants),
    gateAt: (str(a.gate_at) || "") as Draft["gateAt"],
    screeningMode: askedOf(a, a.screening_mode),
    rpm: num(limits.requests_per_minute),
    tokensPerDay: num(limits.tokens_per_day),
    costPerDay: num(limits.cost_per_day_usd),
  } as Draft;
}

/** The mode a waiting record asks for: its `enforcement` says when nobody picked one; without it, the stated value. */
function askedOf(row: Record<string, unknown>, stated: unknown): Draft["screeningMode"] {
  const rule = ruleModeOf(row);
  return (rule ? rule.mode : modeOf(stated)) ?? "";
}

/** A registered application (`ApplicationView`) as the wizard's draft. */
export function draftFromApplication(v: unknown, owner: string): Draft {
  const a = rec(v);
  const p = rec(a.policy);
  const budget = rec(p.budget);
  const period = str(budget.period);
  return {
    ...emptyDraft("application", owner),
    id: str(a.id),
    name: str(a.name),
    owner: str(a.owner) || owner,
    autonomy: str(a.autonomy),
    ceiling: (str(p.data_class) || emptyDraft("application").ceiling) as Draft["ceiling"],
    models: strs(p.models),
    systemPrompt: str(p.system_prompt),
    answers: str(p.answers) === "blocks" ? "blocks" : "text",
    stores: strs(p.knowledge_stores),
    screeningMode: askedOf(a, p.screening_mode),
    gateAt: (str(p.gate_at) || "") as Draft["gateAt"],
    rpm: num(p.rate_per_minute),
    budget: num(budget.amount_usd),
    budgetPeriod: period === "day" || period === "week" ? period : "month",
  } as Draft;
}

/** The waiting record's id in its register's list, as a draft; null when the list does not hold it. */
export function draftFromList(kind: Kind, body: unknown, id: string, owner: string): Draft | null {
  const rows = Array.isArray(rec(body).agents) ? (rec(body).agents as unknown[]) : Array.isArray(rec(body).applications) ? (rec(body).applications as unknown[]) : [];
  const found = rows.find((r) => str(rec(r).id) === id);
  if (!found) return null;
  return kind === "agent" ? draftFromAgent(found, owner) : draftFromApplication(found, owner);
}

/**
 * What an edit does with each draft field, by kind (V1-01): `sent` by the kind's PATCH, or `kept` as registered (shown
 * locked or not shown, never sent). Both PATCH doors merge field by field, so a field left out keeps its stored value: a
 * control the wizard offered for it would be dropped without a word. A field in neither list is not shown for the kind.
 *   - agent: PATCH /api/attached takes the reviewed policy fields only (backend attached/register.py REVIEWED); the
 *     identity fields and the bundle's placement, scopes and use case are not among them.
 *   - application: PATCH /api/applications takes `name` and the policy; its class, placement and use case do not change.
 */
export const EDIT_FIELDS: Record<Kind, { sent: (keyof Draft)[]; kept: (keyof Draft)[] }> = {
  agent: {
    sent: ["ceiling", "models", "fallbacks", "grants", "gateAt", "preset", "screeningMode", "rpm", "tokensPerDay", "costPerDay"],
    kept: ["kind", "name", "id", "owner", "team", "scopes", "riskTier", "environments", "issuers", "connect", "framework", "language", "cardUrl", "useCase", "useCaseName", "autonomy", "gates"],
  },
  application: {
    sent: ["name", "ceiling", "models", "systemPrompt", "answers", "stores", "screeningMode", "gateAt", "rpm", "budget", "budgetPeriod"],
    kept: ["kind", "id", "owner", "scopes", "riskTier", "environments", "issuers", "useCase", "useCaseName", "autonomy", "gates"],
  },
};

/** The one line the identity step and the review show while editing. */
export const EDIT_KEPT_LINE = "Owner, scopes, placement and worker identities stay as registered: a resubmit sends the policy.";
/** The one line the use-case step and the review show while editing, when the use case is not a waiting one of this workload's. */
export const EDIT_USE_CASE_LINE = "The use case stays as registered; only its most sensitive data can change here.";
/** The one line they show when the workload's own use case waits for approval: it is edited here too (RW-81, V2-02). */
export const EDIT_USE_CASE_SENT_LINE = "A change here sends the use case for approval again, with the workload.";
/** The one line the workload's steps show when only its use case was sent back: the approved workload is not edited here. */
export const EDIT_APPROVED_LINE = "It is approved, so only its use case is resubmitted here; this edit does not change its policy.";
/** What Resubmit says when nothing would be written: the workload is approved and its use case was not changed. */
export const NOTHING_TO_RESUBMIT = "Nothing to resubmit: the workload is approved, so change its use case first.";

/**
 * The draft fields the use case's own PATCH carries (`PATCH /api/use-cases/{id}`) when the workload's use case waits for
 * approval (RW-81: "the proposer edits the waiting records through the existing PATCH paths"). The workload's PATCH
 * never carries them (`EDIT_FIELDS` lists them as kept); the ceiling goes to both.
 */
export const USE_CASE_FIELDS: (keyof Draft)[] = ["useCaseName", "autonomy", "gates", "ceiling"];

/**
 * What an edit may change, read with the record:
 *   - `base`: the draft as read, which an untouched resubmit leaves as it is;
 *   - `kept`: the record's fields the wizard cannot show as stored (`KeptField`);
 *   - `useCase`: the id of the workload's own use case when it waits for approval (it is edited with the workload), else null;
 *   - `useCaseClasses`: that use case's data classes as stored (a moved ceiling is sent only when it changes them);
 *   - `workloadWaiting`: whether the workload itself waits for approval (a rejected one still does: its PATCH is taken).
 *     Once approved, the agent door answers 409 for a policy PATCH, and the application door does too while second-person
 *     approval is on; the wizard locks the approved workload's steps in either case and resubmits only its use case (V3-06).
 */
export interface EditScope {
  base: Draft;
  kept: KeptField[];
  useCase: string | null;
  useCaseClasses: string[];
  workloadWaiting: boolean;
}

/** A registered use case's gates as the editor's rows (the inverse of `gatesBody`). */
export function gatesFromWire(v: unknown): GateDraft[] {
  return (Array.isArray(v) ? v : []).map((x) => {
    const g = rec(x);
    const minutes = g.timeout_minutes;
    return {
      uid: newUid(),
      name: str(g.name),
      approver_role: str(g.approver_role),
      threshold: str(g.threshold),
      timeout: typeof minutes === "number" && Number.isFinite(minutes) ? String(minutes) : "",
      on_timeout: g.on_timeout === "stop" ? "stop" : "escalate",
      escalate_to: str(g.escalate_to),
      ...(["read", "write", "risky", "destructive"].includes(str(g.at_or_above)) ? { at_or_above: str(g.at_or_above) as GateDraft["at_or_above"] } : {}),
    };
  });
}

/** The workload's own use case waiting for approval, from `GET /api/use-cases`: the one whose `workload` is this one. */
export function waitingUseCaseOf(body: unknown, workload: string): Rec | null {
  const rows = Array.isArray(rec(body).use_cases) ? (rec(body).use_cases as unknown[]).map(rec) : [];
  return rows.find((u) => str(u.workload) === workload && str(u.state) === "awaiting_approval") ?? null;
}

/** The draft with a waiting use case's own fields in it: its name, autonomy and gates, which its PATCH sends when changed. */
export function withUseCase(d: Draft, uc: Rec): Draft {
  return { ...d, useCase: str(uc.id), useCaseName: str(uc.name), autonomy: str(uc.autonomy), gates: gatesFromWire(uc.gates) };
}

/**
 * The use case's PATCH body: only the fields that differ from the draft as read, then `state: "awaiting_approval"`, which
 * sends the edited use case for approval again (the door edits first, which puts it back to draft, then moves it on). Null
 * when nothing changed: the door would then answer 409 for a move from awaiting approval to awaiting approval. The data
 * classes are sent only when the ceiling changed and the list it makes differs from the use case's stored one (`stored`):
 * a use case registered with a list `classesUpTo` would not write is left alone, and a list the door would read as no
 * change is not sent (it would leave only the move, which is 409).
 */
export function caseBody(d: Draft, base: Draft, stored?: string[]): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (d.useCaseName.trim() !== base.useCaseName.trim()) out.name = d.useCaseName.trim();
  if (d.autonomy !== base.autonomy) out.autonomy = d.autonomy;
  if (JSON.stringify(gatesBody(d.gates)) !== JSON.stringify(gatesBody(base.gates))) out.gates = gatesBody(d.gates);
  const classes = classesUpTo(d.ceiling);
  if (d.ceiling !== base.ceiling && (!stored || JSON.stringify(stored) !== JSON.stringify(classes))) out.data_classes = classes;
  return Object.keys(out).length ? { ...out, state: "awaiting_approval" } : null;
}

/** What the use-case step holds wrong while editing the waiting use case: the checks a new one has (its name is its own). */
function caseProblems(d: Draft): string[] {
  const out: string[] = [];
  if (!d.useCaseName.trim()) out.push("Name the use case.");
  d.gates.forEach((g, i) => out.push(...gateProblems(g, i)));
  return out;
}

/**
 * What a step holds wrong, for a new submission (`stepProblems`) or an edit (`edit` given, V2-01, V2-05):
 *   - the use-case step asks only when the workload's own use case waits (it is then edited), else nothing;
 *   - a locked workload (approved; only its use case is resubmitted) asks nothing;
 *   - a kept allow-list (`models`) asks nothing of the models step: it is locked and not sent.
 * The wizard's Next and Resubmit and the tests all read this one function.
 */
export function problemsOf(step: StepId, d: Draft, ctx: StepContext, edit: EditScope | null): string[] {
  if (!edit) return stepProblems(step, d, ctx);
  if (step === "usecase") return edit.useCase ? caseProblems(d) : [];
  if (!edit.workloadWaiting) return [];
  if (step === "models" && edit.kept.includes("models")) return [];
  return stepProblems(step, d, ctx);
}

/** The select value for an agent's stored softening that matches no preset: offered as its own entry, so it is kept or replaced, never dropped. */
export const STORED_PRESET = "as-stored";

/**
 * An agent's stored softening (`screening` of its record) as the preset select's value: the preset it equals, "" for
 * none (Standard), or `STORED_PRESET` with the stored map as an extra entry when it equals no preset.
 */
export function storedPreset(screening: Record<string, "flag" | "block">, presets: Preset[]): { preset: string; extra: Preset | null } {
  const keys = Object.keys(screening);
  if (!keys.length) return { preset: "", extra: null };
  const same = (p: Preset) => Object.keys(p.screening).length === keys.length && keys.every((k) => p.screening[k] === screening[k]);
  const found = presets.find(same);
  if (found) return { preset: found.name, extra: null };
  return { preset: STORED_PRESET, extra: { name: STORED_PRESET, label: "As stored", screening } };
}

/** The softening the edit sends: the chosen preset's, `{}` for Standard; a preset no longer offered is refused, never sent as none. */
function screeningOf(d: Draft, presets: Preset[]): Record<string, "flag" | "block"> {
  if (!d.preset) return {};
  const p = presets.find((x) => x.name === d.preset);
  if (!p) throw new Error(`the screening preset "${d.preset}" is not offered any more; pick one again at the Screening step`);
  return p.screening;
}

/**
 * The PATCH body: every field of `EDIT_FIELDS[kind].sent`, sent whether or not it is set, so clearing a field (the last
 * fallback, a softening, an application's threshold, monitor back to enforce) reaches the record; the exceptions below
 * (the mode, an agent's models and limits) are left out only while unchanged, which the doors read as "keep". An agent's policy
 * fields go at the top level of `PATCH /api/attached`; an application's go in `policy` of `PATCH /api/applications`,
 * beside its name. A new submission still sends these only when set (its digest is unchanged): that is `attachBody`.
 * A `KeptField` of the record is left out, so it stays as registered. Given the draft as read (`base`):
 *   - the screening mode is sent only when it differs from the record's (V2-06): the record may leave it unset, which the
 *     doors read as enforce, and an explicit "enforce" would change the stored policy for a field nobody touched;
 *   - an agent's allow-list is sent only when it names other models than the record's (V3-02): the draft puts the default
 *     first, the door stores the list in the order sent, and `model` already names the default, so resending the same
 *     models in another order would change the digest for nothing;
 *   - an agent's limits are sent only when one of them changed (V3-02): the door stores the object sent, so a stored key
 *     the wizard has no control for would otherwise be dropped;
 *   - an application's autonomy is sent when it differs (it is edited with its waiting use case, and the two stay equal).
 */
export function resubmitBody(d: Draft, presets: Preset[], kept: KeptField[] = [], base?: Draft): Record<string, unknown> {
  const mode = (base && base.screeningMode === d.screeningMode) || !d.screeningMode ? {} : { screening_mode: d.screeningMode };
  if (d.kind === "agent") {
    const a = attachBody(d, presets);
    const keepModels = kept.includes("models");
    const sameModels = Boolean(base && sameSet(base.models, d.models));
    const sameLimits = Boolean(base && AGENT_LIMIT_FIELDS.every((k) => base[k] === d[k]));
    return {
      id: d.id,
      data_class: a.data_class,
      ...(keepModels || kept.includes("model") ? {} : { model: a.model }),
      ...(keepModels ? {} : { ...(sameModels ? {} : { models: a.models }), fallbacks: d.fallbacks }),
      grants: a.grants,
      ...(kept.includes("gate_at") ? {} : { gate_at: d.gateAt }),
      ...(sameLimits ? {} : { limits: a.limits }),
      screening: screeningOf(d, presets),
      ...mode,
    };
  }
  const app = applicationBody(d);
  return {
    id: d.id,
    name: d.name.trim(),
    ...(base && base.autonomy !== d.autonomy ? { autonomy: d.autonomy || null } : {}),
    policy: { ...(app.policy as Record<string, unknown>), ...mode, gate_at: d.gateAt || null },
  };
}

/** Whether two lists hold the same entries, in any order. */
const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x)) && b.every((x) => a.includes(x));
/** The draft fields an agent's `limits` is made of. */
const AGENT_LIMIT_FIELDS = ["rpm", "tokensPerDay", "costPerDay"] as const satisfies readonly (keyof Draft)[];

/** The record read for editing: the draft (with its waiting use case's fields), the agent's stored softening, and what the edit may change. */
export interface ReadForEdit {
  draft: Draft;
  screening: Record<string, "flag" | "block">;
  scope: EditScope;
}

/**
 * Read the waiting record for the wizard, with an agent's stored softening (`screening`), which `storedPreset` places
 * among the presets, the fields it cannot show as stored (`keptOf`), whether the workload itself still waits, and its own
 * use case when that waits too (`GET /api/use-cases`, read beside the register; a failed read fails the edit loudly).
 * `base` is completed by the caller once the preset is placed.
 */
export async function readForEdit(kind: Kind, id: string, owner: string): Promise<ReadForEdit | null> {
  const [body, cases] = await Promise.all([getJson<unknown>(EDIT_SOURCE[kind]), getJson<unknown>(USE_CASES_PATH)]);
  const listed = Array.isArray(rec(body).agents) ? (rec(body).agents as unknown[]) : Array.isArray(rec(body).applications) ? (rec(body).applications as unknown[]) : [];
  const row = rec(listed.find((r) => str(rec(r).id) === id));
  const found = draftFromList(kind, body, id, owner);
  if (!found) return null;
  const uc = waitingUseCaseOf(cases, id);
  const draft = uc ? withUseCase(found, uc) : found;
  const screening = Object.fromEntries(Object.entries(rec(row.screening)).filter((e): e is [string, "flag" | "block"] => e[1] === "flag" || e[1] === "block"));
  const workloadWaiting = str(rec(row.approval).state) !== "approved";
  return { draft, screening: kind === "agent" ? screening : {}, scope: { base: draft, kept: keptOf(kind, row), useCase: uc ? str(uc.id) : null, useCaseClasses: uc ? strs(uc.data_classes) : [], workloadWaiting } };
}

/** The use-case list the edit reads its waiting use case from. */
export const USE_CASES_PATH = "/api/use-cases";

/** What a resubmission wrote: the workload's new digest (null: its PATCH was not sent), and whether its use case was sent again. */
export interface Resubmitted {
  digest: string | null;
  /** Where its approval stands after the change ("" when its PATCH was not sent). */
  approval: string;
  useCase: "resubmitted" | "unchanged" | "none";
  /** Why the use case's PATCH was refused after the workload's was written: the workload is resubmitted, the use case is not. */
  useCaseError: string;
}

/**
 * Where the approval stands after the PATCH. Its answer says "awaiting" for a rejected policy sent as it was too: only the
 * workload register knows a rejection. A register that can't be read leaves the PATCH's own word.
 */
async function standing(id: string, said: string): Promise<string> {
  if (said === "approved") return said;
  const row = rec(await getJson<unknown>(`/api/workloads/register/${encodeURIComponent(id)}`).catch(() => null));
  return str(rec(row.approval).state) || said;
}

/**
 * Send the edit: the workload's PATCH while it waits (its answer's new digest is the one an approver now approves), then,
 * when the waiting use case was changed, the use case's. A refused workload PATCH stops before anything else is sent; a
 * refused use-case PATCH after it is answered beside the workload's digest, so the page says which one was written. An
 * approved workload whose use case is unchanged has nothing to send, which is refused here (`NOTHING_TO_RESUBMIT`).
 */
export async function resubmit(d: Draft, presets: Preset[], scope: EditScope): Promise<Resubmitted> {
  const kind: Kind = d.kind;
  const changes = scope.useCase ? caseBody(d, scope.base, scope.useCaseClasses) : null;
  const appAutonomy = kind === "application" && d.autonomy !== scope.base.autonomy;
  if (!scope.workloadWaiting && !changes) throw new Error(NOTHING_TO_RESUBMIT);
  let digest: string | null = null;
  let approval = "";
  if (scope.workloadWaiting) {
    const answer = rec(await sendJson<unknown>("PATCH", EDIT_SOURCE[kind], resubmitBody(d, presets, scope.kept, scope.base)));
    // An application whose key works already is loosened by two people, approved or not: nothing was written, its use case is not sent either.
    if (waitingOf(answer)) throw new Error("Its key works already, so the looser policy waits for a second person. Nothing has changed yet; see Approvals.");
    const row = rec(kind === "agent" ? answer.agent : answer.application);
    digest = str(row.policy_digest) || str(rec(row.approval).digest);
    approval = await standing(d.id, str(rec(row.approval).state));
  } else if (appAutonomy) {
    // An approved application's autonomy is not policy, so its door takes it; it stays equal to its use case's.
    await sendJson<unknown>("PATCH", EDIT_SOURCE[kind], { id: d.id, autonomy: d.autonomy || null });
  }
  if (!changes || !scope.useCase) return { digest, approval, useCase: scope.useCase ? "unchanged" : "none", useCaseError: "" };
  try {
    await sendJson<unknown>("PATCH", `${USE_CASES_PATH}/${encodeURIComponent(scope.useCase)}`, changes);
  } catch (e) {
    if (!scope.workloadWaiting && !appAutonomy) throw e;
    return { digest, approval, useCase: "unchanged", useCaseError: (e as Error).message };
  }
  return { digest, approval, useCase: "resubmitted", useCaseError: "" };
}
