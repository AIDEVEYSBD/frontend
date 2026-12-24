/**
 * The onboarding wizard's addresses, read and written through the shell's client (`lib/api/http.ts`: one GET shared
 * while in flight, every failure an `ApiError` carrying the service's own sentence).
 *
 * Addresses other pages already read go through their existing functions: the tools an agent can be granted
 * (`lib/api/l2.ts`), the screening presets and the deployment's controls (`lib/api/connections.ts`), the use cases and
 * the knowledge stores (`ask`, `lib/api/pending.ts`), the model catalogue (the shared `useModels` hook, read through
 * `catalogueOf`). Each read settles on its own: one that fails says so beside the step that needs it, and the others
 * still load.
 *
 * The addresses only this console area uses are called here: the onboarding bundle (`POST /api/onboarding`, its dry
 * run, and `GET /api/onboarding/{id}`, abb-tools/rebuild/api/workloads.md section 6), the workload register (sections 2
 * and 4), the approvals inbox (api/approvals.md section 4), the controls in force for one workload (contracts/16
 * section 11.20) and the allowed egress hosts (contracts/16 section 9). A submission is the bundle and nothing else:
 * when the service does not serve it, the wizard says so and writes nothing.
 */

import { toolChangesIn, toolsRead } from "@/lib/tool-changes";
import { refuseWaiting, waitingOf, type Waiting } from "@/lib/waiting";
import { ruleModeOf, type RuleMode } from "@/lib/rule-mode";
import type { ScreeningMode } from "./security-ui";
import { DATA_CLASSES, ask, type Answer as DoorAnswer, type AuthServerList, type DataClass, type RetrievalAccess, type UseCaseList } from "./pending";
import { ApiError, getJson, sendJson } from "./http";
import { attachableTools } from "./l2";
import { listScreeningControls, readDeploymentControls } from "./connections";
import { REGISTRY, registryErrorOf, registryOf, serverOf, type RegisteredServer } from "./l6";
import {
  bundleBody,
  gateAtSupport,
  isNotServed,
  joinRefusal,
  stepAddress,
  type BundleRead,
  type BundleStep,
  type WorkloadRead,
  type CatalogueModel,
  type Draft,
  type GateAtSupport,
  type Problem,
  type StepId,
  type UseCaseChoice,
  type UseCaseRead,
} from "@/components/onboarding/logic";

/** The onboarding bundle (api/workloads.md section 6). */
export const BUNDLE_PATH = "/api/onboarding";
/** The workload register (api/workloads.md section 2). */
export const REGISTER_PATH = "/api/workloads/register";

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
    readonly field: string = "",
  ) {
    super(message);
  }
}

/** A shell `ApiError` as this area reads it: an address not served, or a refusal in the service's words. Anything else passes through. */
function asOurs(e: unknown, method: string, path: string): unknown {
  if (!(e instanceof ApiError)) return e;
  const bare = path.split("?")[0];
  if (e.status !== 0 && (e.unavailable || isNotServed(e.status, e.body))) return new NotServed(method, bare, e.status);
  const field = e.body && typeof e.body === "object" ? str((e.body as Record<string, unknown>).field) : "";
  return new Refused(e.text, e.status, field);
}

/** A GET through the shell's client: `NotServed` for an address the service lacks, `Refused` for any other failure. */
async function read<T = unknown>(path: string, parse?: (b: unknown) => T): Promise<T> {
  try {
    return await getJson<T>(path, parse ? { read: parse } : {});
  } catch (e) {
    throw asOurs(e, "GET", path);
  }
}

/** A write through the shell's client, with the same reading of its failures. */
async function write<T = unknown>(method: "POST" | "PUT" | "PATCH", path: string, body?: unknown): Promise<T> {
  try {
    return await sendJson<T>(method, path, body);
  } catch (e) {
    throw asOurs(e, method, path);
  }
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

/** The day after which a model is withdrawn, as a time; null when it has none or the date cannot be read. */
const until = (v: unknown): number | null => {
  const t = typeof v === "string" && v ? Date.parse(v) : Number.NaN;
  return Number.isFinite(t) ? t : null;
};

/**
 * The catalogue's models as the wizard needs them, from what the shared `useModels` hook read (`GET /api/config`): the
 * hook passes each model through as the service answers it, so its clearances are read here, unknown ones as none. A
 * model the service would refuse by name (contracts/16 section 3: past its `available_until`, or `admission` other than
 * `ok`) carries why in `withdrawn`, and the step shows it disabled with that reason.
 */
export function catalogueOf(models: readonly unknown[], now: number = Date.now()): CatalogueModel[] {
  return models.map((x) => {
    const m = rec(x);
    const end = until(m.available_until);
    const admission = str(m.admission);
    const withdrawn = end !== null && end <= now ? `withdrawn on ${str(m.available_until).slice(0, 10)}` : admission && admission !== "ok" ? `admission ${admission.replace(/_/g, " ")}` : "";
    return {
      id: str(m.id),
      label: str(m.label) || str(m.id),
      cleared_for: classes(m.cleared_for),
      price_in: typeof m.price_in === "number" ? m.price_in : null,
      price_out: typeof m.price_out === "number" ? m.price_out : null,
      withdrawn,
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
    return { id: str(u.id), name: str(u.name), workload: str(u.workload), state: str(u.state), data_classes: classes(u.data_classes), autonomy: str(u.autonomy), gates: u.gates };
  });

export const readUseCases = (): Promise<Read<UseCaseChoice[]>> => settle(ask<UseCaseList>("useCases").then(answered).then(useCasesOf));

/** A workload issuer registered at Access: the authorization server a worker's token is signed by (contracts/16 section 5). */
export interface WorkloadIssuer {
  id: string;
  name: string;
  issuer: string;
  /** The subjects it admits, each exact or a prefix ending in `*`. */
  subjects: string[];
}

/**
 * The workload issuers a worker identity may name: Access's authorization servers of purpose `workload`
 * (`GET /api/authorization-servers`, permission `identity`, through the door reader the Access pages use).
 */
export const readWorkloadIssuers = (): Promise<Read<WorkloadIssuer[]>> =>
  settle(
    ask<AuthServerList>("authServers")
      .then(answered)
      .then((d) =>
        list(d.servers)
          .map(rec)
          .filter((x) => x.purpose === "workload")
          .map((x) => ({ id: str(x.id), name: str(x.name) || str(x.issuer), issuer: str(x.issuer), subjects: list(x.subjects).map(String) })),
      ),
  );

export const readTools = (): Promise<Read<Tool[]>> =>
  settle(attachableTools().then((tools) => tools.map((t) => ({ name: t.name, server: t.server, label: t.label, tool: t.tool, description: t.description ?? "", risk: t.risk }))));

export const readPresets = (): Promise<Read<Preset[]>> =>
  settle(listScreeningControls().then((c) => c.presets.map((p) => ({ name: p.name, label: p.label, screening: Object.fromEntries(p.flags.map((f) => [f, "flag" as const])) }))));

export const readStores = (): Promise<Read<string[]>> =>
  settle(ask<RetrievalAccess>("retrievalAccess").then(answered).then((d) => list(d.stores).map((s) => str(rec(s).id)).filter(Boolean)));

/**
 * The deployment's `application_approval` control (RW-34): `enforce` (the default: an application's model and tool calls
 * are refused until it is approved) or `record` (they work before it); null when the service does not list it.
 */
export const readApplicationApproval = (): Promise<Read<"record" | "enforce" | null>> =>
  settle(
    readDeploymentControls().then((d) => {
      const v = d.controls.find((c) => c.key === "application_approval")?.value;
      return v === "record" || v === "enforce" ? v : null;
    }),
  );

/** The daily spending limit the service fills in for a new agent or application that brings none (`new_agent_day_limit_usd`); null when it has no such control. */
export const readDayLimit = (): Promise<Read<number | null>> =>
  settle(
    readDeploymentControls().then((d) => {
      const v = d.controls.find((c) => c.key === "new_agent_day_limit_usd")?.value;
      return typeof v === "number" && v > 0 ? v : null;
    }),
  );

/* ═══════════════════ submitting ═══════════════════ */

export interface Created {
  what: string;
  id: string;
}

export interface Submitted {
  kind: Draft["kind"];
  workload: string;
  created: Created[];
  /** Why nothing was written (the bundle is one transaction): the service's refusal, or that it does not serve the bundle; null on success. */
  failed: { what: string; message: string } | null;
  /** The workload's key, shown once; null when none was minted, or when this answer replays an earlier submission. */
  key: string | null;
  /** When the service had already shown the key (a replay of the same submission), its time; else null. */
  keyShown: string | null;
  bundleId: string | null;
  /** Whether the workload's approval step is already approved (the second-person control is off). */
  approvedNow: boolean;
  /** What of its use case is still to be approved: a new use case itself, or its place in one it joined; "" when nothing is. */
  useCaseWaits: "" | "case" | "place";
}

/** One approval the bundle's plan names, with who can give it (`steps` of the dry run). */
export interface PlanStep {
  step: string;
  what: string;
  permission: string;
  second_person: boolean;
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
    .map((x) => ({ step: str(x.step), what: str(x.what), permission: str(x.permission), second_person: x.second_person !== false, eligible: Array.isArray(x.eligible) ? x.eligible.map(str) : null, blocked_by: str(x.blocked_by) })),
});

/**
 * The bundle's dry run (nothing is written), with what the steps up to `upTo` ask for; `NotServed` when the service does
 * not serve the bundle.
 */
export async function planBundle(d: Draft, presets: Preset[], clientKey: string, upTo: StepId = "review"): Promise<Plan> {
  return planOf(rec(await write<unknown>("POST", BUNDLE_PATH, bundleBody(d, presets, clientKey, true, upTo))));
}

/**
 * One dry run of an application's draft up to its screening step with an approval threshold set, read by
 * `gateAtSupport`: whether the service takes `policy.gate_at` for an application. Asked once per wizard session, when
 * the screening step first opens for someone who may submit; separate from `probeBundle`, which needs no draft.
 */
export async function checkAppGateAt(d: Draft, presets: Preset[], clientKey: string): Promise<GateAtSupport> {
  try {
    return gateAtSupport((await planBundle({ ...d, gateAt: "write" }, presets, clientKey, "screening")).problems);
  } catch (e) {
    return { taken: false, reason: `whether the service takes it could not be checked: ${(e as Error).message}` };
  }
}

const failedWith = (d: Draft, message: string): Submitted => ({ kind: d.kind, workload: "", created: [], failed: { what: "Submit the bundle", message }, key: null, keyShown: null, bundleId: null, approvedNow: false, useCaseWaits: "" });

/**
 * Submit the draft as one bundle (one transaction: everything is written or nothing). `clientKey` makes a retry, even
 * after a reload, a replay. A service that does not serve the bundle writes nothing and the answer says so.
 */
export async function submit(d: Draft, presets: Preset[], clientKey: string): Promise<Submitted> {
  let body: Record<string, unknown>;
  try {
    body = rec(await write<unknown>("POST", BUNDLE_PATH, bundleBody(d, presets, clientKey, false)));
  } catch (e) {
    return failedWith(d, (e as Error).message);
  }
  const plan = planOf(body);
  if (!plan.valid && plan.problems.length) return failedWith(d, plan.problems.map((p) => `${p.field}: ${p.error}`).join("; "));
  const out: Submitted = { kind: d.kind, workload: str(body.workload_id), created: [], failed: null, key: str(body.key) || null, keyShown: null, bundleId: str(body.bundle_id) || null, approvedNow: false, useCaseWaits: "" };
  out.keyShown = out.key ? null : str(body.key_shown) || null;
  const steps = list(body.steps).map(rec);
  const given = (step: string) => rec(steps.find((s) => s.step === step)).state === "approved";
  out.approvedNow = given("workload_approval");
  if (str(body.use_case_id) && !given(d.useCase ? "use_case_binding_approval" : "use_case_approval")) out.useCaseWaits = d.useCase ? "place" : "case";
  const noun = d.kind === "agent" ? "Agent" : "Application";
  out.created.push({ what: out.approvedNow ? noun : `${noun} (awaiting approval)`, id: out.workload });
  if (str(body.use_case_id)) out.created.push({ what: `Use case${d.useCase ? " (joined)" : ""}${out.useCaseWaits ? " (awaiting approval)" : ""}`, id: str(body.use_case_id) });
  out.created.push({ what: body.replayed === true ? "Onboarding bundle (already submitted)" : "Onboarding bundle", id: out.bundleId ?? "" });
  return out;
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

/** A workload's record as the status page's approval reads it, from the register's one parser (`pageOf`). */
export function workloadReadOf(w: WorkloadPage): WorkloadRead {
  return {
    id: w.id,
    name: w.name,
    owner: w.owner,
    blocked: Boolean(w.blocked),
    key_prefix: w.key?.prefix || null,
    policy_digest: w.policy_digest || null,
    tool_changes: toolChangesIn(w),
    approve_path: `${REGISTER_PATH}/${encodeURIComponent(w.id)}/approve`,
    approval: w.approval ? { state: w.approval.state, digest: w.approval.digest || null, by: w.approval.by ? { name: w.approval.by } : null, at: w.approval.at || null, proposed_by: w.approval.proposed_by, works: w.approval.works, rejected: w.approval.rejected } : null,
    retired: w.retired,
  };
}

/** The use cases answer (`GET /api/use-cases`) as the status page reads it. */
export const useCasesReadOf = (d: unknown): UseCaseRead[] => list(rec(d).use_cases).map(useCaseOf);

/** The use cases' path. */
export const USE_CASES_PATH = "/api/use-cases";

/** An onboarded workload and its use case as the service answers them now; `workload` null when the register holds no such workload. */
export async function readStatus(id: string): Promise<Status> {
  const [page, cases] = await Promise.all([readWorkload(id), ask<UseCaseList>("useCases").then(answered).then((d) => list(d.use_cases).map(useCaseOf))]);
  return { workload: page ? workloadReadOf(page) : null, useCase: cases.find((u) => u.workload === id) ?? null };
}

/** Approve a workload at the digest the approver read, with the approver's choice of how rules apply. */
export const approveWorkload = (w: WorkloadRead, digest: string, mode: ScreeningMode): Promise<unknown> => write<unknown>("POST", w.approve_path, { digest, screening_mode: mode, ...toolsRead(w.tool_changes ?? null) });

/** Approve a use case as it stands (an approval carries no edits). */
export const approveUseCase = (id: string): Promise<unknown> => ask<unknown>("useCase", { params: { id }, body: { state: "approved" } }).then(answered);

/** The bundle as the service reads it now; `by` and `at` per step when the service says who took it. */
export function bundleOf(x: unknown): BundleRead {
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
        ...(s.tool_changes ? { tool_changes: toolChangesIn(s) } : {}),
        ...(s.by ? { by: person(s.by) } : {}),
        ...(str(s.at) ? { at: str(s.at) } : {}),
      })),
  };
}

/** The path of an onboarding bundle as the service reads it (`GET /api/onboarding/{id}`). */
export const bundlePath = (bundleId: string): string => `${BUNDLE_PATH}/${encodeURIComponent(bundleId)}`;

/** An onboarding bundle as the service reads it now. */
export const readBundle = async (bundleId: string): Promise<BundleRead> => read(bundlePath(bundleId), bundleOf);

/** Take a bundle's step at the address and with the body the service named for it; `mode` is the approver's choice, for the workload's own approval. */
export async function takeStep(s: BundleStep, mode?: ScreeningMode): Promise<unknown> {
  const at = stepAddress(s);
  if (!at) throw new Error(`the service names no address this step can be taken at ("${s.address}")`);
  return write<unknown>(at.method as "POST" | "PUT" | "PATCH", at.path, mode ? { ...s.body, screening_mode: mode } : s.body);
}

/**
 * What the service's bundle takes, from one dry run (nothing is written). `served` false: the bundle is not served
 * (`reason` is the not-available sentence) or could not be checked (`reason` says why). `join` is "" when the service
 * takes a use case picked by id, else its own sentence.
 */
export interface BundleSupport {
  served: boolean;
  reason: string;
  join: string;
}

const PROBE_KEY = "console-probe-0000";

/**
 * One dry run per wizard load: whether the bundle is served and, when a registered use case can be picked, whether the
 * service takes one by id (`useCaseId`). The dry run needs `configure`; the wizard asks it only for people who hold it.
 */
export async function probeBundle(owner: string, useCaseId: string | null): Promise<BundleSupport> {
  try {
    const b = rec(await write<unknown>("POST", BUNDLE_PATH, { client_key: PROBE_KEY, dry_run: true, owner: owner || "probe", workload: { kind: "agent" }, ...(useCaseId ? { use_case: { id: useCaseId } } : {}) }));
    return { served: true, reason: "", join: useCaseId ? joinRefusal(problemsOf(b)) : "" };
  } catch (e) {
    const why = e instanceof NotServed ? e.message : `what the onboarding bundle takes could not be checked: ${(e as Error).message}`;
    return { served: false, reason: why, join: why };
  }
}

/* ═══════════════════ the approvals inbox ═══════════════════ */

/** An item the approver can send back: the inbox's kind and the item's id there. */
export type ChangeItem = { kind: "workload" | "use_case"; id: string };

export interface ChangeRequest {
  note: string;
  by: string;
  at: string;
  /**
   * Whether it was asked of the item as it stands now: the request records the item's digest when it was asked (`about`;
   * backend approvals/change_requests.py `subject_digest`), and the inbox lists the item's digest now (`detail.digest` for
   * a workload, `asked_at` for a use case, whose digest is its last change). False once the proposer resubmitted (V2-07);
   * true when either side is not said, so an unknown never hides a request.
   */
  current: boolean;
}

/** What the inbox says about one waiting item: whether it lists it, whether it takes a change request, and those already made. */
export interface InboxReading {
  /** "" when a change request can be sent for the item now; else the inbox's own reason (or that it does not list the item). */
  noChange: string;
  changes: ChangeRequest[];
}

const changesOf = (v: unknown, now: string): ChangeRequest[] =>
  list(v)
    .map(rec)
    .map((c) => ({ note: str(c.note), by: person(c.by), at: str(c.at), current: !now || !str(c.about) || str(c.about) === now }));

/** An inbox item's digest as it stands now: a workload's policy digest, else (a use case) the time of its last change. */
const digestNow = (row: Record<string, unknown>): string => str(rec(row.detail).digest) || str(row.asked_at);

/**
 * The inbox's own answer for each item (`GET /api/inbox`, one read for every item on the page): an item is offered a
 * change request only when the inbox lists it with `request_changes` among its decisions and says this person can answer
 * it. An item it does not list is not offered one, so no control promises an action the service cannot take.
 */
export function inboxReadings(body: unknown, items: ChangeItem[]): Record<string, InboxReading> {
  const listed = list(rec(body).items).map(rec);
  const out: Record<string, InboxReading> = {};
  for (const it of items) {
    const row = listed.find((x) => (str(x.kind) === it.kind || (it.kind === "workload" && str(x.kind) === "attachment")) && str(x.id) === it.id);
    const key = `${it.kind}:${it.id}`;
    if (!row) {
      out[key] = { noChange: "the approvals inbox does not list this item, so a change request cannot be sent for it", changes: [] };
      continue;
    }
    const decisions = list(row.decisions).map(str);
    const noChange = !decisions.includes("request_changes") ? "the inbox takes no change request for this item" : row.can_answer === false ? str(row.why_not) || "the inbox says you cannot answer this item" : "";
    out[key] = { noChange, changes: changesOf(row.changes_requested, digestNow(row)) };
  }
  return out;
}

/** The inbox's waiting items, for `inboxReadings`. */
export const INBOX_PATH = "/api/inbox";

/** Send an item back to its proposer with a note: the approver never edits it, so they stay eligible to approve. */
export const requestChanges = (item: ChangeItem, note: string) => write<unknown>("POST", `/api/inbox/${item.kind}/${encodeURIComponent(item.id)}/request-changes`, { note });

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
  /** `works`: not approved, and its model and tool calls are answered all the same (it was calling before approval was enforced). */
  approval: { state: string; digest: string; by: string; at: string; basis: string; proposed_by: string[]; works?: boolean; /** Who refused what stands now, when and why; only while `state` is "rejected". */ rejected?: Rejection } | null;
  /** `live`: how many keys work now; null when the service does not say. */
  key: { prefix: string; live: number | null } | null;
  /** `workload`: the workload the use case belongs to, which keys its acceptance record ("" when the service does not say). */
  use_case: { id: string; name: string; state: string; workload?: string } | null;
  /** null when the kind's policy holds no screening mode yet. */
  screening_mode: string | null;
  /** Monitor and alert, Enforce, or not chosen yet; null for a kind with no policy, or a service that does not say. */
  rule_mode?: RuleMode | null;
  /** The approved version number; null when the service does not say or none is approved. */
  version: number | null;
  /** The latest run; null when it has none or the service does not say (shown as "no run yet"). */
  last_run: { id: string; at: string; state: string } | null;
  /** `last_run` is null because the reader can't see its runs. */
  runsHidden?: boolean;
  /** `high` | `low` | `unset`; null when the service does not answer the field (contracts/16 section 5). */
  risk_tier: string | null;
  /** Empty: any environment. null when the service does not answer the field. */
  allowed_environments: string[] | null;
  blocked: string;
  /** Who blocked it (their name, else their address) and when, where the service says. */
  blockedBy?: { by: string; at: string };
  retired: string;
  console_url: string;
  created_at: string;
  /** A test app: left out of the totals. Absent when the service does not say. */
  test_app?: boolean;
  /** The name it is known by, when its id differs from it. */
  handle?: string;
  /** For a listed use case: the agent that runs it; absent while none does. */
  runner?: string;
  /** For a listed use case: the agent that waits for approval to run it. */
  waitingAgent?: string;
  /** A listed use case whose agent waits for approval, also for a reader who may not see which. */
  agentWaits?: boolean;
  /** Disconnected until someone reconnects it: why, by whom and when. */
  disconnected?: { reason: string; by: string; at: string } | null;
}

/** One register row from the service's `WorkloadView`. */
export function rowOf(w: Record<string, unknown>): RegisterRow {
  const a = w.approval ? rec(w.approval) : null;
  const k = w.key ? rec(w.key) : null;
  const u = w.use_case ? rec(w.use_case) : null;
  const r = w.last_run ? rec(w.last_run) : null;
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
    approval: a ? { state: str(a.state), digest: str(a.digest), by: person(a.by), at: str(a.at), basis: str(a.basis), proposed_by: list(a.proposed_by).map(str), works: a.works === true, ...(a.rejected ? { rejected: rejectionOf(a.rejected)! } : {}) } : null,
    key: k ? { prefix: str(k.prefix), live: typeof k.live === "number" ? k.live : null } : null,
    use_case: u ? { id: str(u.id), name: str(u.name), state: str(u.state), workload: str(u.workload) } : null,
    screening_mode: typeof w.screening_mode === "string" ? w.screening_mode : null,
    rule_mode: ruleModeOf(w),
    version: typeof w.version === "number" ? w.version : null,
    last_run: r && str(r.id) ? { id: str(r.id), at: str(r.at), state: str(r.state) } : null,
    ...(w.runs_hidden === true ? { runsHidden: true } : {}),
    risk_tier: typeof w.risk_tier === "string" ? w.risk_tier : null,
    allowed_environments: Array.isArray(w.allowed_environments) ? w.allowed_environments.map(str).filter(Boolean) : null,
    blocked: w.blocked ? str(rec(w.blocked).reason) || "blocked" : "",
    ...(w.blocked && (str(rec(w.blocked).by) || str(rec(w.blocked).at)) ? { blockedBy: { by: str(rec(w.blocked).by_name) || str(rec(w.blocked).by), at: str(rec(w.blocked).at) } } : {}),
    retired: w.retired ? str(rec(w.retired).reason) || "retired" : "",
    console_url: str(w.console_url),
    created_at: str(w.created_at),
    ...(typeof w.test_app === "boolean" ? { test_app: w.test_app } : {}),
    ...(str(w.handle) ? { handle: str(w.handle) } : {}),
    ...(str(w.runner).trim() ? { runner: str(w.runner).trim() } : {}),
    ...(str(w.waiting_agent) ? { waitingAgent: str(w.waiting_agent) } : {}),
    ...(w.agent_waits === true ? { agentWaits: true } : {}),
    ...(w.disconnected ? { disconnected: { reason: str(rec(w.disconnected).reason), by: str(rec(w.disconnected).by_name) || str(rec(w.disconnected).by), at: str(rec(w.disconnected).at) } } : {}),
  };
}

/** The register's list answer as rows (agents, applications and declared workloads in one list). */
export const registerOf = (d: unknown): RegisterRow[] => list(rec(d).workloads).map(rec).map(rowOf);

/** Every workload on the register; `NotServed` when the register is not served. */
export const readWorkloads = (): Promise<RegisterRow[]> => read(REGISTER_PATH, registerOf);

/**
 * The use cases listed with no agent of their own yet: the declared rows. `open`: no agent runs it, so one can be
 * added to it. `kept`: it has a use case record already, which stays as it is. Whether one is for security testing is its own field; a service that does not send it says nothing, so the
 * question stays open.
 */
export const listedCasesOf = (d: unknown): { id: string; name: string; line: string; security: boolean; open: boolean; kept: boolean }[] =>
  list(rec(d).workloads)
    .map(rec)
    .filter((w) => w.kind === "declared" && !w.retired)
    .map((w) => ({ id: str(w.handle) || str(w.id), name: str(w.name) || str(w.id), line: str(w.line), security: w.security_testing === true, open: !w.runner, kept: Boolean(w.use_case) }));

export const readListedCases = () => read(REGISTER_PATH, listedCasesOf);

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

/** A worker identity of a workload (RW-25): an issuer subject with its label and the environment it was registered for. */
export interface IssuerRead {
  subject: string;
  label: string;
  environment: string;
}

/** A workload's own record: its register row plus its digests, keys, approved versions and worker identities. */
export interface WorkloadPage extends RegisterRow {
  policy_digest: string;
  approved_digest: string;
  runner: string;
  keys: KeyRead[];
  versions: VersionRead[];
  issuers: IssuerRead[];
}

/** The one parser of `GET /api/workloads/register/{id}`: the record page and the status page both read through it. */
export function pageOf(body: unknown): WorkloadPage {
  const w = rec(body);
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
    issuers: list(w.issuers)
      .map(rec)
      .map((i) => ({ subject: str(i.subject), label: str(i.label), environment: str(i.environment) })),
  };
}

/** A workload's record path. */
export const recordPath = (id: string): string => `${REGISTER_PATH}/${encodeURIComponent(id)}`;

/** A workload's record: null when there is no such workload (the platform's 404), `NotServed` when the register is not served. */
export async function readWorkload(id: string): Promise<WorkloadPage | null> {
  try {
    return await read(recordPath(id), pageOf);
  } catch (e) {
    if (e instanceof Refused && e.status === 404) return null;
    throw e;
  }
}

/** What a key rotation answered: the new key, shown once, and until when the keys it replaces keep working. */
export interface Rotated {
  key: string;
  prefix: string;
  overlapUntil: string;
}

/**
 * Rotate a workload's key (`POST /api/workloads/register/{id}/keys/rotate`, api/workloads.md section 4): a new key, shown
 * once; every live key keeps working for `overlapHours` (0-168, the service's default 24).
 */
export async function rotateKey(id: string, overlapHours: number): Promise<Rotated> {
  const b = rec(await write<unknown>("POST", `${recordPath(id)}/keys/rotate`, { overlap_hours: overlapHours }));
  const overlapping = list(b.overlapping).map(rec);
  return { key: str(b.key), prefix: str(rec(b.minted).prefix), overlapUntil: overlapping.map((k) => str(k.expires_at)).filter(Boolean).sort()[0] ?? "" };
}

/* ═══════════════════ the tool server registry, bound to the view reviewed (api/tools.md section 2) ═══════════════════ */

/**
 * A registered tool server with what `lib/api/l6.ts` `serverOf` does not keep (api/tools.md section 9.1): its
 * `registration_digest`, its rejection, how each call proves where it comes from (`identity`), its per-entry limits,
 * whether its address waits for review, the Google credentials its headers mint, and the workloads granted each tool,
 * cut to what the caller may see (`granted_to`; null when the service did not answer it).
 */
export type BoundServer = RegisteredServer & {
  registration_digest: string;
  rejection: Rejection | null;
  identity: string;
  max_result_bytes: number | null;
  calls_per_minute: number | null;
  address_review: boolean;
  google_credentials: string[];
  granted_to: Record<string, string[]> | null;
};

const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);

/** The section 9.1 fields of one server view. */
export function extrasOf(v: unknown): Omit<BoundServer, keyof RegisteredServer> {
  const r = rec(v);
  const granted = r.granted_to && typeof r.granted_to === "object" && !Array.isArray(r.granted_to) ? rec(r.granted_to) : null;
  return {
    // registration_digest is the shell's to read since I3 (lib/api/l6.ts ServerExtras), so it is not set again here.
    rejection: rejectionOf(r.rejection),
    identity: str(r.identity) || "none",
    max_result_bytes: count(r.max_result_bytes),
    calls_per_minute: count(r.calls_per_minute),
    address_review: r.address_review === true,
    google_credentials: list(r.google_credentials).map(str).filter(Boolean),
    granted_to: granted ? Object.fromEntries(Object.entries(granted).map(([t, ids]) => [t, list(ids).map(str).filter(Boolean)])) : null,
  };
}

/** Who rejected a tool server or a peer, when, and why (api/tools.md section 9.1b): final; remove and register again. */
export interface Rejection {
  by: string;
  at: string;
  reason: string;
}

/** A view's `rejection`, or null when it carries none. */
export function rejectionOf(v: unknown): Rejection | null {
  if (!v || typeof v !== "object") return null;
  const r = rec(v);
  return { by: person(r.by), at: str(r.at), reason: str(r.reason) };
}

/** The longest reason a rejection may give (the doors' REASON_MOST). */
export const REASON_MOST = 1000;

/** Why a reason cannot be sent, in the doors' words; "" when it can (1 to 1000 characters once trimmed). */
export function reasonProblem(reason: string): string {
  const n = reason.trim().length;
  return n === 0 || n > REASON_MOST ? `A rejection says why: give a reason of 1 to ${REASON_MOST} characters (now ${n}).` : "";
}

export interface BoundRegistry {
  servers: BoundServer[];
  count: number;
  two_person: boolean;
  /** The grants shown are cut to the workloads the caller may see. */
  scoped: boolean;
}

const boundServerOf = (v: unknown): BoundServer => ({ ...serverOf(v), ...extrasOf(v) });

/** `GET /api/mcp` as `registryOf` reads it, each server with the section 9.1 fields. */
export function boundRegistryOf(v: unknown): BoundRegistry {
  const r = registryOf(v);
  const extras = new Map(list(rec(v).servers).map((s) => [str(rec(s).id), extrasOf(s)]));
  return { ...r, scoped: rec(v).scoped === true, servers: r.servers.map((s) => ({ ...s, ...(extras.get(s.id) ?? extrasOf({})) })) };
}

/** A registry call through the shell's client; a refusal becomes the registry's own error (status, control, hits, the server it names). */
async function registryCall<T>(method: "GET" | "POST", path: string, body: unknown, parse: (v: unknown) => T): Promise<T> {
  try {
    return parse(method === "GET" ? await getJson<unknown>(path) : await sendJson<unknown>(method, path, body));
  } catch (e) {
    if (e instanceof ApiError) throw registryErrorOf(e.status, e.body ?? e.text, "", method, path);
    throw e;
  }
}

/** Every registered tool server, with the digest a credentials approval is bound to. */
export const listToolServers = (): Promise<BoundRegistry> => registryCall("GET", REGISTRY.list().path, undefined, boundRegistryOf);

/**
 * Approve a tool server with the body `boundApprovalBody` built from the view reviewed. A 409 with control `changed`
 * means it moved since that view and nothing was approved; read it again. One that lets a live agent do more waits for a
 * second person: `SentForApproval`, and the server stays as it is.
 */
export const approveToolServer = (id: string, body: Record<string, unknown> | undefined): Promise<BoundServer> =>
  registryCall("POST", REGISTRY.approve(id).path, body, (j) => {
    refuseWaiting(j);
    return boundServerOf(rec(j).server ?? j);
  });

/**
 * Reject a waiting tool server with a reason (`POST /api/mcp/{id}/reject`, configure and the platform_admin role): it is
 * refused for good, never called, and carries who rejected it and why. A reason the door would refuse is refused here
 * with the same field, and nothing is sent.
 */
export async function rejectToolServer(id: string, reason: string): Promise<BoundServer> {
  const problem = reasonProblem(reason);
  if (problem) throw new Refused(problem, 400, "reason");
  return registryCall("POST", `${REGISTRY.list().path}/${encodeURIComponent(id)}/reject`, { reason: reason.trim() }, (j) => boundServerOf(rec(j).server ?? j));
}

/** Reject a waiting peer with a reason (`POST /api/peers/{id}/reject`, approve): it takes and is sent no task. */
export async function rejectPeer(id: string, reason: string): Promise<{ id: string; rejection: Rejection | null }> {
  const path = `/api/peers/${encodeURIComponent(id)}/reject`;
  const problem = reasonProblem(reason);
  if (problem) throw new Refused(problem, 400, "reason");
  try {
    const p = rec(rec(await sendJson<unknown>("POST", path, { reason: reason.trim() })).peer);
    return { id: str(p.id), rejection: rejectionOf(p.rejection) };
  } catch (e) {
    throw asOurs(e, "POST", path);
  }
}

/* ═══════════════════ tool gateways (api/tools.md section 1) ═══════════════════ */

export const GATEWAYS_PATH = "/api/tool-gateways";

/** A tool gateway as `tools/servers/gateways.py` `view()` answers it: credential names only, never values. */
export interface ToolGateway {
  id: string;
  label: string;
  base_url: string;
  /** `none` | `bearer` | `header` | `oauth2`, with the header name for `header`. */
  auth: { kind: string; header: string };
  /** Extra header names it sends (values may be vault references; only the names are shown). */
  headers: string[];
  /** Its own egress proxy, or "" for the deployment's. */
  proxy: string;
  /** The digest of base_url, auth, headers and proxy: what an approval is bound to. */
  digest: string;
  status: "approved" | "pending";
  credentials: string[];
  saved_by: string;
  saved_at: string;
  /** The approval in force, with the digest it was given at; null while pending. */
  approval: { by: string; at: string; digest: string } | null;
  servers: string[];
  /**
   * Mutual TLS (api/tools.md section 9.1a): the vault credentials naming the client certificate, its key and the pinned
   * authority ("" for a part not set); null when the gateway presents no certificate and trusts the deployment's
   * authorities.
   */
  mtls: GatewayMtls | null;
}

/** The three vault credential names of a gateway's mutual TLS; "" for a part not set. */
export interface GatewayMtls {
  cert: string;
  key: string;
  ca: string;
}

export function gatewayOf(v: unknown): ToolGateway {
  const g = rec(v);
  const auth = rec(g.auth);
  const approval = rec(g.approval);
  return {
    id: str(g.id),
    label: str(g.label) || str(g.id),
    base_url: str(g.base_url),
    auth: { kind: str(auth.kind) || "none", header: str(auth.header) },
    headers: Object.keys(rec(g.headers)),
    proxy: str(g.proxy),
    digest: str(g.digest),
    status: g.status === "approved" ? "approved" : "pending",
    credentials: list(g.credentials).map(str).filter(Boolean),
    saved_by: person(g.saved_by),
    saved_at: str(g.saved_at),
    approval: g.approval && typeof g.approval === "object" ? { by: person(approval.by), at: str(approval.at), digest: str(approval.digest) } : null,
    servers: list(g.servers).map(str).filter(Boolean),
    mtls: mtlsOf(g.mtls),
  };
}

/** The view's `mtls` as three names, or null when none is set. */
function mtlsOf(v: unknown): GatewayMtls | null {
  const m = rec(v);
  const out = { cert: str(m.cert), key: str(m.key), ca: str(m.ca) };
  return out.cert || out.key || out.ca ? out : null;
}

/**
 * The `mtls` body part from the form: only the parts set, or null when none is (no client certificate, the deployment's
 * authorities). A certificate without its key, or a key without its certificate, is refused before anything is sent,
 * with the service's own rule (gateways.py `_mtls`).
 */
export function mtlsBody(form: GatewayMtls): { body: Partial<GatewayMtls> | null; problem: string } {
  const set = Object.fromEntries((["cert", "key", "ca"] as const).map((k) => [k, form[k].trim()]).filter(([, v]) => v)) as Partial<GatewayMtls>;
  if (Boolean(set.cert) !== Boolean(set.key)) return { body: null, problem: "The client certificate and its key go together: choose both, or neither." };
  return { body: Object.keys(set).length ? set : null, problem: "" };
}

/**
 * Save a gateway's mutual TLS (`PUT /api/tool-gateways/{id}`, configure). The door takes the whole gateway, so its
 * stored configuration is read at the moment of saving and sent back as the service holds it (the console keeps no
 * header value or credential reference in its model); `mtls` is sent only when set (leaving it out clears it). A changed
 * digest resets the approval through the service, which the answer shows. A 400 names its field (`mtls` for a credential
 * the vault does not hold or cannot use).
 */
export async function saveGatewayMtls(id: string, mtls: Partial<GatewayMtls> | null): Promise<ToolGateway> {
  const stored = list(rec(await read<unknown>(GATEWAYS_PATH)).gateways).map(rec).find((g) => str(g.id) === id);
  const path = `${GATEWAYS_PATH}/${encodeURIComponent(id)}`;
  if (!stored) throw new Refused(`there is no tool gateway '${id}'`, 404);
  const body = { label: stored.label, base_url: stored.base_url, auth: stored.auth, headers: stored.headers ?? {}, proxy: stored.proxy ?? null, ...(mtls ? { mtls } : {}) };
  try {
    return gatewayOf(rec(await sendJson<unknown>("PUT", path, body)).gateway ?? {});
  } catch (e) {
    throw asOurs(e, "PUT", path);
  }
}

export const gatewaysOf = (body: unknown): ToolGateway[] => list(rec(body).gateways).map(gatewayOf).filter((g) => g.id);

/** The gateway moved since the view the approver reviewed (409 `changed`): nothing was approved; `gateway` is how it is now. */
export class GatewayChanged extends Error {
  constructor(
    message: string,
    readonly gateway: ToolGateway,
  ) {
    super(message);
  }
}

/**
 * Approve a gateway at the digest of the view reviewed (`configure` and the platform_admin role; never the person who
 * saved it). `GatewayChanged` carries the gateway from the 409's own answer, so the console shows it as it is now and
 * asks again; any other refusal is `Refused` in the service's words.
 */
export async function approveGateway(id: string, digest: string): Promise<ToolGateway> {
  const path = `${GATEWAYS_PATH}/${encodeURIComponent(id)}/approve`;
  try {
    return gatewayOf(rec(await sendJson<unknown>("POST", path, { digest })).gateway);
  } catch (e) {
    const body = e instanceof ApiError ? rec(e.body) : {};
    if (e instanceof ApiError && e.status === 409 && body.control === "changed" && body.gateway) throw new GatewayChanged(e.text, gatewayOf(body.gateway));
    throw asOurs(e, "POST", path);
  }
}

/* ═══════════════════ allowed egress hosts (contracts/16 section 9) ═══════════════════ */

export const EGRESS_HOSTS_PATH = "/api/tools/egress-hosts";

/**
 * The allowed egress hosts in force, as the tools door answers them (`guard/egress.py` hosts_view): the list, where it
 * comes from (`stored` by a platform admin, or `environment`: the deployment's EGRESS_HOSTS seed, nothing stored yet),
 * who stored it and when (both "" for the seed), and the seed itself. An unknown `source` reads as "".
 */
export interface EgressHosts {
  hosts: string[];
  source: "stored" | "environment" | "";
  set_by: string;
  set_at: string;
  seed: string[];
}

export const egressHostsOf = (body: unknown): EgressHosts => {
  const b = rec(body);
  const source = b.source === "stored" || b.source === "environment" ? b.source : "";
  const hosts = (v: unknown) => list(v).map(str).filter(Boolean);
  return { hosts: hosts(b.hosts), source, set_by: person(b.set_by), set_at: str(b.set_at), seed: hosts(b.seed) };
};

/** Replace the allowed hosts (`configure`; the service audits the change). A refusal names its field in `Refused.field`. */
/** The list as it stands after the save, and the change that waits when it allows a new host (then nothing was saved). */
export const saveEgressHosts = async (hosts: string[]): Promise<EgressHosts & { waiting: Waiting | null }> => {
  const answer = await write<unknown>("PUT", EGRESS_HOSTS_PATH, { hosts });
  return { ...egressHostsOf(answer), waiting: waitingOf(answer) };
};

/** The hosts typed in the editor: one per line or separated by commas, each once, blanks left out. */
export const hostsOf = (text: string): string[] => [...new Set(text.split(/[\s,]+/).map((h) => h.trim().toLowerCase()).filter(Boolean))];
