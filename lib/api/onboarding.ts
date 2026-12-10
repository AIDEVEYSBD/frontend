/**
 * The onboarding wizard's addresses.
 *
 * Addresses other pages already read go through their existing functions: the tools an agent can be granted, the
 * attachments, attaching and approving an attachment, and the people (`lib/api/l2.ts`); registering and reading an
 * application (`lib/api/l4.ts`); the screening presets and the second-person control (`lib/api/connections.ts`); the
 * use cases and the knowledge stores (`ask`, `lib/api/pending.ts`); the model catalogue (the shared `useModels` hook,
 * read through `catalogueOf`). Each read settles on its own: one that fails says so beside the step that needs it, and
 * the others still load.
 *
 * The addresses only this wizard uses are called here: the onboarding bundle (`POST /api/onboarding`, its dry run, and
 * `GET /api/onboarding/{id}`, abb-tools/rebuild/api/workloads.md section 6), the workload register (section 2) and the
 * approvals inbox's change requests (api/approvals.md section 4). Until the bundle is served, a submission goes
 * through the existing addresses in sequence, every write real; a failure part-way stops there and the answer names
 * what was already created.
 */

import { DATA_CLASSES, ask, type Answer as DoorAnswer, type DataClass, type RetrievalAccess, type UseCaseList } from "./pending";
import { errorText } from "./client";
import { approveAttached, attachAgent, attachableTools, listAttached, readUsers, type AttachRequest } from "./l2";
import { createApplication, getApplication, type NewApplication } from "./l4";
import { listScreeningControls, readDeploymentControls } from "./connections";
import {
  applicationBody,
  attachBody,
  bundleBody,
  fieldRefusal,
  isNotServed,
  joinRefusal,
  registrationBody,
  stepAddress,
  type BundleRead,
  type BundleStep,
  type WorkloadRead,
  type CatalogueModel,
  type Draft,
  type Person,
  type Problem,
  type StepId,
  type UseCaseChoice,
  type UseCaseRead,
} from "@/components/onboarding/logic";

/** The onboarding bundle (api/workloads.md section 6). */
export const BUNDLE_PATH = "/api/onboarding";

/** An address the service does not serve: what the console shows as "not available on this service yet". */
export class NotServed extends Error {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly status: number,
  ) {
    super(`not available on this service yet: ${method} ${path} answered ${status}`);
  }
}

/** A refusal in the service's own words, with the status it answered (a 409 means the item cannot take the action now). */
export class Refused extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

interface Answer {
  status: number;
  ok: boolean;
  body: unknown;
}

async function call(method: string, path: string, body?: unknown): Promise<Answer> {
  let r: Response;
  try {
    r = await fetch(path, {
      method,
      credentials: "include",
      cache: "no-store",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw new Error(`${method} ${path} could not be reached: ${(e as Error).message || "the request did not reach the server"}`);
  }
  const parsed = await r.json().catch(() => null);
  return { status: r.status, ok: r.ok, body: parsed };
}

/** The body of a good answer; a refusal is thrown in the service's words, a route it does not serve as `NotServed`. */
async function want<T>(method: string, path: string, body?: unknown): Promise<T> {
  const a = await call(method, path, body);
  if (a.ok && a.body !== null) return a.body as T;
  if (isNotServed(a.status, a.body)) throw new NotServed(method, path.split("?")[0], a.status);
  throw new Refused(errorText(a.body, { status: a.status }, method, path.split("?")[0]), a.status);
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const classes = (v: unknown): DataClass[] => list(v).filter((c): c is DataClass => DATA_CLASSES.includes(c as DataClass));

/* ═══════════════════ the choices each step offers ═══════════════════ */

export interface Tool {
  name: string;
  server: string;
  label: string;
  tool: string;
  description: string;
  risk: string;
}

/** A screening preset: the controls it turns from block to flag, as the attach address takes them. */
export interface Preset {
  name: string;
  label: string;
  screening: Record<string, "flag" | "block">;
}

/** One read: its value, or why it failed. */
export type Read<T> = { value: T; error: "" } | { value: null; error: string };

const settle = <T>(p: Promise<T>): Promise<Read<T>> => p.then((value) => ({ value, error: "" as const })).catch((e: Error) => ({ value: null, error: e.message }));

/**
 * The catalogue's models as the wizard needs them, from what the shared `useModels` hook read (`GET /api/config`): the
 * hook passes each model through as the service answers it, so its clearances are read here, unknown ones as none.
 */
export function catalogueOf(models: readonly unknown[]): CatalogueModel[] {
  return models.map((x) => {
    const m = rec(x);
    return {
      id: str(m.id),
      label: str(m.label) || str(m.id),
      cleared_for: classes(m.cleared_for),
      price_in: typeof m.price_in === "number" ? m.price_in : null,
      price_out: typeof m.price_out === "number" ? m.price_out : null,
    };
  });
}

/** An existing door's answer as a value, its refusal (or "not built") as an error in the platform's words. */
function answered<T>(a: DoorAnswer<T>): T {
  if (a.state === "ok") return a.data;
  if (a.state === "pending") throw new NotServed(a.door.method, a.door.path, 501);
  throw new Error(a.message);
}

const useCasesOf = (d: UseCaseList): UseCaseChoice[] =>
  list(d.use_cases).map((x) => {
    const u = rec(x);
    return { id: str(u.id), name: str(u.name), workload: str(u.workload), state: str(u.state), data_classes: classes(u.data_classes), autonomy: str(u.autonomy) };
  });

export const readUseCases = (): Promise<Read<UseCaseChoice[]>> => settle(ask<UseCaseList>("useCases").then(answered).then(useCasesOf));

export const readTools = (): Promise<Read<Tool[]>> =>
  settle(attachableTools().then((tools) => tools.map((t) => ({ name: t.name, server: t.server, label: t.label, tool: t.tool, description: t.description ?? "", risk: t.risk }))));

export const readPresets = (): Promise<Read<Preset[]>> =>
  settle(listScreeningControls().then((c) => c.presets.map((p) => ({ name: p.name, label: p.label, screening: Object.fromEntries(p.flags.map((f) => [f, "flag" as const])) }))));

export const readStores = (): Promise<Read<string[]>> =>
  settle(ask<RetrievalAccess>("retrievalAccess").then(answered).then((d) => list(d.stores).map((s) => str(rec(s).id)).filter(Boolean)));

/** Whether a second person must approve (`second_person` control): true, false, or an error when it cannot be read. */
export const readSecondPerson = (): Promise<Read<boolean>> =>
  settle(
    readDeploymentControls().then((d) => {
      const row = d.controls.find((c) => c.key === "second_person");
      if (!row) throw new Error("the service's controls do not name second_person");
      return row.value !== "off";
    }),
  );

export const readPeople = (): Promise<Read<Person[]>> =>
  settle(readUsers().then((d) => d.users.map((u) => ({ email: u.email, name: u.name, permissions: u.permissions, disabled: Boolean(u.disabled_at) }))));

/* ═══════════════════ submitting ═══════════════════ */

export interface Created {
  what: string;
  id: string;
}

export interface Submitted {
  /** "bundle" when the service took the whole submission at once; "sequence" when it went through the existing addresses. */
  via: "bundle" | "sequence";
  kind: Draft["kind"];
  workload: string;
  created: Created[];
  /** The step that failed and the service's reason; null when everything was written. */
  failed: { what: string; message: string } | null;
  /** The workload's key, shown once; null when none was minted, or when this answer replays an earlier submission. */
  key: string | null;
  /** When the service had already shown the key (a replay of the same submission), its time; else null. */
  keyShown: string | null;
  /** The onboarding bundle's id when the service took a bundle; null on the sequence path. */
  bundleId: string | null;
  /** Whether the workload's key works now (its approval is already given), as the service's answer says. */
  keyWorksNow: boolean;
}

/** One approval the bundle's plan names, with who can give it (`steps` of the dry run). */
export interface PlanStep {
  step: string;
  what: string;
  permission: string;
  eligible: string[] | null;
  blocked_by: string;
}

/** The bundle's dry run: whether it would be taken, its problems, and every approval it will need. */
export interface Plan {
  valid: boolean;
  digest: string;
  problems: { field: string; error: string }[];
  steps: PlanStep[];
}

const problemsOf = (b: Record<string, unknown>): Problem[] => list(b.problems).map(rec).map((p) => ({ field: str(p.field), error: str(p.error) }));

const planOf = (b: Record<string, unknown>): Plan => ({
  valid: b.valid === true,
  digest: str(b.digest),
  problems: problemsOf(b),
  steps: list(b.steps)
    .map(rec)
    .map((x) => ({ step: str(x.step), what: str(x.what), permission: str(x.permission), eligible: Array.isArray(x.eligible) ? x.eligible.map(str) : null, blocked_by: str(x.blocked_by) })),
});

/**
 * The bundle's dry run (nothing is written), with what the steps up to `upTo` ask for; `NotServed` when the service does
 * not serve the bundle.
 */
export async function planBundle(d: Draft, presets: Preset[], clientKey: string, upTo: StepId = "review"): Promise<Plan> {
  return planOf(rec(await want<unknown>("POST", BUNDLE_PATH, bundleBody(d, presets, clientKey, true, upTo))));
}

/**
 * The bundle, when served: `null` when the service does not serve it (the caller then goes through the existing
 * addresses); its refusal is returned in the service's words, with nothing written (the bundle is one transaction).
 */
async function viaBundle(d: Draft, presets: Preset[], clientKey: string): Promise<Submitted | null> {
  const a = await call("POST", BUNDLE_PATH, bundleBody(d, presets, clientKey, false));
  if (isNotServed(a.status, a.body)) return null;
  const out: Submitted = { via: "bundle", kind: d.kind, workload: "", created: [], failed: null, key: null, keyShown: null, bundleId: null, keyWorksNow: false };
  if (!a.ok) return { ...out, failed: { what: "Submit the bundle", message: errorText(a.body, { status: a.status }, "POST", BUNDLE_PATH) } };
  const b = rec(a.body);
  const plan = planOf(b);
  if (!plan.valid && plan.problems.length) return { ...out, failed: { what: "Submit the bundle", message: plan.problems.map((p) => `${p.field}: ${p.error}`).join("; ") } };
  out.workload = str(b.workload_id);
  out.key = str(b.key) || null;
  out.keyShown = out.key ? null : str(b.key_shown) || null;
  out.bundleId = str(b.bundle_id) || null;
  const workloadStep = plan.steps.find((s) => s.step === "workload_approval");
  out.keyWorksNow = rec(list(b.steps).map(rec).find((s) => s.step === "workload_approval")).state === "approved";
  const noun = d.kind === "agent" ? "Agent" : "Application";
  out.created.push({ what: workloadStep && !out.keyWorksNow ? `${noun} (awaiting approval)` : noun, id: out.workload });
  if (str(b.use_case_id)) out.created.push({ what: "Use case (awaiting approval)", id: str(b.use_case_id) });
  out.created.push({ what: b.replayed === true ? "Onboarding bundle (already submitted)" : "Onboarding bundle", id: str(b.bundle_id) });
  return out;
}

/**
 * The existing addresses in order: the workload (its key minted in that answer), its use case, then the use case
 * sent for approval. Each write is real; the first failure stops the sequence and is returned with what came before.
 */
async function inSequence(d: Draft, presets: Preset[], useCases: UseCaseChoice[] | null): Promise<Submitted> {
  // On this path an attachment waits for its approval; an application has none on a service without the bundle.
  const out: Submitted = { via: "sequence", kind: d.kind, workload: "", created: [], failed: null, key: null, keyShown: null, bundleId: null, keyWorksNow: d.kind === "application" };
  const step = async <T>(what: string, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run();
    } catch (e) {
      out.failed = { what, message: (e as Error).message };
      return null;
    }
  };
  if (d.useCase) {
    out.failed = { what: "Join the existing use case", message: `not available on this service yet: a use case names one workload, and joining one needs the onboarding bundle (${BUNDLE_PATH})` };
    return out;
  }
  if (d.scopes.trim()) {
    out.failed = { what: "Set the scopes", message: `not available on this service yet: scopes are a field of the onboarding bundle (${BUNDLE_PATH}); clear them to submit here` };
    return out;
  }
  // The use case is written after the workload: a name already registered is refused here, before anything is written.
  const name = d.useCaseName.trim().toLowerCase();
  const clash = useCases?.find((u) => u.name.trim().toLowerCase() === name);
  if (clash) {
    out.failed = { what: "Register the use case", message: `a use case named '${clash.name}' is already registered; choose another name` };
    return out;
  }
  if (d.kind === "agent") {
    const made = await step("Attach the agent", () => attachAgent(attachBody(d, presets) as unknown as AttachRequest));
    if (!made) return out;
    out.workload = made.agent.id;
    out.key = made.key;
    out.created.push({ what: "Attached agent (awaiting approval)", id: made.agent.id });
  } else {
    const made = await step("Register the application", () => createApplication(applicationBody(d) as unknown as NewApplication));
    if (!made) return out;
    out.workload = made.application.id;
    out.key = made.key;
    out.created.push({ what: "Registered application", id: made.application.id });
  }
  const uc = await step("Register the use case", () => ask<{ id: string }>("useCaseRegister", { body: registrationBody(d, out.workload) }).then(answered));
  if (!uc) return out;
  out.created.push({ what: "Use case (draft)", id: uc.id });
  const sent = await step("Send the use case for approval", () => ask<unknown>("useCase", { params: { id: uc.id }, body: { state: "awaiting_approval" } }).then(answered));
  if (sent === null) return out;
  out.created[out.created.length - 1] = { what: "Use case (awaiting approval)", id: uc.id };
  return out;
}

/**
 * Submit the draft: the bundle when served, else the existing addresses in sequence. `clientKey` makes a retry a replay.
 * `useCases` (the list the wizard read) lets the sequence refuse a taken use-case name before its first write.
 */
export async function submit(d: Draft, presets: Preset[], clientKey: string, useCases: UseCaseChoice[] | null): Promise<Submitted> {
  try {
    const bundled = await viaBundle(d, presets, clientKey);
    if (bundled) return bundled;
  } catch (e) {
    return { via: "bundle", kind: d.kind, workload: "", created: [], failed: { what: "Submit the bundle", message: (e as Error).message }, key: null, keyShown: null, bundleId: null, keyWorksNow: false };
  }
  return inSequence(d, presets, useCases);
}

/* ═══════════════════ status ═══════════════════ */

export interface Status {
  workload: WorkloadRead | null;
  useCase: UseCaseRead | null;
}

const useCaseOf = (x: unknown): UseCaseRead => {
  const u = rec(x);
  return { id: str(u.id), name: str(u.name), state: str(u.state), workload: str(u.workload), owner: (u.owner as UseCaseRead["owner"]) ?? null, registered_by: (u.registered_by as UseCaseRead["registered_by"]) ?? null, approved_by: (u.approved_by as UseCaseRead["approved_by"]) ?? null };
};

const person = (v: unknown): string => {
  const p = rec(v);
  return str(p.name) || str(p.email) || (typeof v === "string" ? v : "");
};

/** The workload from the register (api/workloads.md section 2): null when it holds no such workload, `NotServed` when the register is not served. */
async function fromRegister(id: string): Promise<WorkloadRead | null> {
  const path = `/api/workloads/register/${encodeURIComponent(id)}`;
  const a = await call("GET", path);
  if (isNotServed(a.status, a.body)) throw new NotServed("GET", "/api/workloads/register/{id}", a.status);
  if (a.status === 404) return null;
  if (!a.ok) throw new Error(errorText(a.body, { status: a.status }, "GET", path));
  const w = rec(a.body);
  return {
    id: str(w.id),
    name: str(w.name) || str(w.id),
    owner: person(w.owner),
    blocked: Boolean(w.blocked),
    key_prefix: str(rec(w.key).prefix) || null,
    policy_digest: str(w.policy_digest) || null,
    asked: true,
    approve_path: `${path}/approve`,
    approval: w.approval ? (rec(w.approval) as WorkloadRead["approval"]) : null,
  };
}

/** The workload from its own register, for a service without the workload register. */
async function fromRecords(kind: Draft["kind"], id: string): Promise<WorkloadRead | null> {
  if (kind === "agent") {
    const d = await listAttached();
    const a = list(rec(d).agents).map(rec).find((x) => x.id === id);
    if (!a) return null;
    return {
      id: str(a.id),
      name: str(a.name) || id,
      owner: str(a.owner),
      blocked: Boolean(a.blocked),
      key_prefix: str(a.key_prefix) || null,
      policy_digest: str(a.policy_digest) || null,
      asked: true,
      approve_path: `/api/attached/${encodeURIComponent(id)}/approve`,
      approval: a.approval ? (rec(a.approval) as WorkloadRead["approval"]) : null,
    };
  }
  const app = await getApplication(id);
  if (!app) return null;
  return { id: app.id, name: app.name || id, owner: app.owner, blocked: app.blocked, key_prefix: app.key_prefix || null, policy_digest: null, asked: false, approve_path: "", approval: null };
}

/** An onboarded workload and its use case as the service answers them now: the register when served, else the records. */
export async function readStatus(kind: Draft["kind"], id: string): Promise<Status> {
  const [workload, cases] = await Promise.all([
    fromRegister(id).catch((e: Error) => (e instanceof NotServed ? fromRecords(kind, id) : Promise.reject(e))),
    ask<UseCaseList>("useCases").then(answered).then((d) => list(d.use_cases).map(useCaseOf)),
  ]);
  return { workload, useCase: cases.find((u) => u.workload === id) ?? null };
}

/** Approve a workload exactly at the digest the approver read: at the register's address when served, else the attachment's. */
export const approveWorkload = (w: WorkloadRead, digest: string): Promise<unknown> =>
  w.approve_path.startsWith("/api/workloads/register/") ? want<unknown>("POST", w.approve_path, { digest }) : approveAttached(w.id, digest);

/** Approve a use case as it stands (an approval carries no edits). */
export const approveUseCase = (id: string): Promise<unknown> => ask<unknown>("useCase", { params: { id }, body: { state: "approved" } }).then(answered);

const bundleOf = (x: unknown): BundleRead => {
  const b = rec(x);
  return {
    bundle_id: str(b.bundle_id),
    workload_id: str(b.workload_id),
    use_case_id: str(b.use_case_id) || null,
    proposed_by: rec(b.proposed_by) as BundleRead["proposed_by"],
    created_at: str(b.created_at),
    state: str(b.state),
    workload_state: str(b.workload_state),
    key_prefix: str(b.key_prefix) || null,
    steps: list(b.steps)
      .map(rec)
      .map((s) => ({
        step: str(s.step),
        what: str(s.what),
        permission: str(s.permission),
        second_person: s.second_person === true,
        not: list(s.not).map(str),
        eligible: list(s.eligible).map(str),
        blocked_by: str(s.blocked_by),
        state: str(s.state),
        address: str(s.address),
        body: rec(s.body),
      })),
  };
};

/** An onboarding bundle as the service reads it now (`GET /api/onboarding/{id}`). */
export const readBundle = async (bundleId: string): Promise<BundleRead> => bundleOf(await want<unknown>("GET", `${BUNDLE_PATH}/${encodeURIComponent(bundleId)}`));

/** Take a bundle's step at the address and with the body the service named for it (the digest it was submitted at). */
export async function takeStep(s: BundleStep): Promise<unknown> {
  const at = stepAddress(s);
  if (!at) throw new Error(`the service names no address this step can be taken at ("${s.address}")`);
  return want<unknown>(at.method, at.path, s.body);
}


/**
 * What the service's bundle takes, from its own dry runs (nothing is written). `served` false: the bundle is not served
 * (`reason` is the not-available sentence) or could not be checked (`reason` says why). Each other field is "" when the
 * service takes it, else its own sentence: `join` a use case picked by id, `riskTier` a workload's risk tier, `access`
 * the workload's own users authorized by Saros (contracts/12 section 3, steps 1 and 7).
 */
export interface BundleSupport {
  served: boolean;
  reason: string;
  join: string;
  riskTier: string;
  access: string;
}

const PROBE_KEY = "console-probe-0000";

/**
 * Ask the bundle's dry run what it takes. A dry run stops at its first problem, so each field is probed on its own, in
 * a bundle with nothing else that the field's check comes after. `useCaseId` is a registered use case's id (the join
 * probe is skipped when there is none to pick). A person without `configure` is refused the dry run: the address is
 * served, and what it takes is unknown (`reason`).
 */
export async function probeBundle(owner: string, useCaseId: string | null): Promise<BundleSupport> {
  const base = { client_key: PROBE_KEY, dry_run: true, owner: owner || "probe" };
  /** The dry run's problems; `NotServed` when the address is not served, an error in the service's words when it refuses. */
  const probe = async (body: Record<string, unknown>): Promise<Problem[]> => {
    const a = await call("POST", BUNDLE_PATH, { ...base, ...body });
    if (isNotServed(a.status, a.body)) throw new NotServed("POST", BUNDLE_PATH, a.status);
    if (!a.ok) throw new Error(errorText(a.body, { status: a.status }, "POST", BUNDLE_PATH));
    return problemsOf(rec(a.body));
  };
  try {
    const [join, tier, access] = await Promise.all([
      probe({ workload: { kind: "agent" }, ...(useCaseId ? { use_case: { id: useCaseId } } : {}) }),
      probe({ workload: { kind: "agent", risk_tier: "high" } }),
      probe({ workload: { kind: "agent" }, access: {} }),
    ]);
    return { served: true, reason: "", join: useCaseId ? joinRefusal(join) : "", riskTier: fieldRefusal(tier, "workload.risk_tier"), access: fieldRefusal(access, "access") };
  } catch (e) {
    const why = e instanceof NotServed ? e.message : `what the onboarding bundle takes could not be checked: ${(e as Error).message}`;
    return { served: false, reason: why, join: why, riskTier: why, access: why };
  }
}

/** An item the approver can send back: the inbox's kind and the item's id there. */
export type ChangeItem = { kind: "workload" | "use_case"; id: string };

export interface ChangeRequest {
  note: string;
  by: string;
  at: string;
}

/** The change requests already made against an item; `NotServed` when the inbox does not serve them. */
export async function readChangeRequests(item: ChangeItem): Promise<ChangeRequest[]> {
  const d = await want<unknown>("GET", `/api/approvals/change-requests?kind=${item.kind}&id=${encodeURIComponent(item.id)}`);
  return list(rec(d).change_requests)
    .map(rec)
    .map((c) => ({ note: str(c.note), by: str(rec(c.by).name) || str(rec(c.by).email), at: str(c.at) }));
}

/** Send an item back to its proposer with a note: the approver never edits it, so they stay eligible to approve. */
export const requestChanges = (item: ChangeItem, note: string) => want<unknown>("POST", `/api/inbox/${item.kind}/${encodeURIComponent(item.id)}/request-changes`, { note });

/* ═══════════════════ the workload register (api/workloads.md section 2) ═══════════════════ */

/** One row of the register, as the list and its drill-down show it. */
export interface RegisterRow {
  id: string;
  kind: "agent" | "application" | "declared" | string;
  name: string;
  line: string;
  capabilities: string[];
  state: string;
  owner: string;
  team: string;
  /** Resource scopes, `type:value`; empty means global grants only. */
  scopes: string[];
  approval: { state: string; by: string; at: string; basis: string; proposed_by: string[] } | null;
  /** `live`: how many keys work now; null when the service does not say. */
  key: { prefix: string; live: number | null } | null;
  use_case: { id: string; name: string; state: string } | null;
  /** null when the kind's policy holds no screening mode yet. */
  screening_mode: string | null;
  blocked: string;
  retired: string;
  console_url: string;
  created_at: string;
}

/** One register row from the service's `WorkloadView`. */
function rowOf(w: Record<string, unknown>): RegisterRow {
  const a = w.approval ? rec(w.approval) : null;
  const k = w.key ? rec(w.key) : null;
  const u = w.use_case ? rec(w.use_case) : null;
  return {
    id: str(w.id),
    kind: str(w.kind),
    name: str(w.name) || str(w.id),
    line: str(w.line),
    capabilities: list(w.capabilities).map(str),
    state: str(w.state),
    owner: person(w.owner),
    team: str(w.team),
    scopes: list(w.scopes).map(str).filter(Boolean),
    approval: a ? { state: str(a.state), by: person(a.by), at: str(a.at), basis: str(a.basis), proposed_by: list(a.proposed_by).map(str) } : null,
    key: k ? { prefix: str(k.prefix), live: typeof k.live === "number" ? k.live : null } : null,
    use_case: u ? { id: str(u.id), name: str(u.name), state: str(u.state) } : null,
    screening_mode: typeof w.screening_mode === "string" ? w.screening_mode : null,
    blocked: w.blocked ? str(rec(w.blocked).reason) || "blocked" : "",
    retired: w.retired ? str(rec(w.retired).reason) || "retired" : "",
    console_url: str(w.console_url),
    created_at: str(w.created_at),
  };
}

/** Every workload on the register (agents, applications and declared workloads in one list); `NotServed` when the register is not served. */
export async function readWorkloads(): Promise<RegisterRow[]> {
  const d = await want<unknown>("GET", "/api/workloads/register");
  return list(rec(d).workloads).map(rec).map(rowOf);
}

/** One key of a workload, as its record lists it (only the prefix is ever shown again). */
export interface KeyRead {
  prefix: string;
  state: string;
  created_at: string;
  created_by: string;
  expires_at: string;
  last_used_at: string;
}

/** One approved digest of a workload. */
export interface VersionRead {
  number: number | null;
  digest: string;
  approved_at: string;
  approved_by: string;
  basis: string;
}

/** A workload's own record: its register row plus its digests, keys and approved versions. */
export interface WorkloadPage extends RegisterRow {
  policy_digest: string;
  approved_digest: string;
  runner: string;
  keys: KeyRead[];
  versions: VersionRead[];
}

/** A workload's record (`GET /api/workloads/register/{id}`): null when there is no such workload, `NotServed` when the register is not served. */
export async function readWorkload(id: string): Promise<WorkloadPage | null> {
  const path = `/api/workloads/register/${encodeURIComponent(id)}`;
  const a = await call("GET", path);
  if (isNotServed(a.status, a.body)) throw new NotServed("GET", "/api/workloads/register/{id}", a.status);
  if (a.status === 404) return null;
  if (!a.ok) throw new Refused(errorText(a.body, { status: a.status }, "GET", path), a.status);
  const w = rec(a.body);
  return {
    ...rowOf(w),
    policy_digest: str(w.policy_digest),
    approved_digest: str(w.approved_digest),
    runner: str(w.runner),
    keys: list(w.keys)
      .map(rec)
      .map((k) => ({ prefix: str(k.prefix), state: str(k.state), created_at: str(k.created_at), created_by: person(k.created_by), expires_at: str(k.expires_at), last_used_at: str(k.last_used_at) })),
    versions: list(w.versions)
      .map(rec)
      .map((v) => ({ number: typeof v.number === "number" ? v.number : null, digest: str(v.digest), approved_at: str(v.approved_at), approved_by: person(v.approved_by), basis: str(v.basis) })),
  };
}
