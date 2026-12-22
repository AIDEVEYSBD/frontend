/**
 * The lifecycle ceremonies of one workload on the register (backend agentfactory/workloads/ceremony.py, its doors in
 * agentfactory/api/routes/lifecycle.py): retirement with a reason and a replacement, owner attestations, the lifecycle spine
 * and the approved versions with their policies. Every read and write goes through access-ui's `readDoor` / `sendDoor`, so a
 * refusal reads in the service's words and a door not served reads as not available, never as empty.
 */
import { readDoor, sendDoor, type Read } from "./access-ui";

type Obj = Record<string, unknown>;

const obj = (x: unknown): Obj => (x && typeof x === "object" && !Array.isArray(x) ? (x as Obj) : {});
/** A string, or null when absent or empty. */
const str = (x: unknown): string | null => (typeof x === "string" && x !== "" ? x : null);
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
/** The list under `key`; an answer without it is a shape the console cannot read, never an empty list. */
function rows(body: unknown, key: string): unknown[] {
  const v = obj(body)[key];
  if (Array.isArray(v)) return v;
  throw new Error(`no "${key}" list in the answer`);
}

const base = (id: string) => `/api/workloads/register/${encodeURIComponent(id)}`;

/* ═══════════════════ retirement (POST /api/workloads/register/{id}/retire) ═══════════════════ */

/** One retirement as the register records it (`retirement_view`). */
export interface Retirement {
  id: string;
  /** `detached` (an agent), `removed` (an application) or `retired` (a declared workload). */
  how: string;
  reason: string;
  replacement: string | null;
  by: string;
  at: string | null;
}

/** What the retire door answers: the retirement, and the agent's runs in flight it stopped or could not stop. */
export interface Retired {
  retirement: Retirement;
  stopped: string[];
  /** Run id to why it was not stopped (it ended first, or the stop was refused). */
  notStopped: Record<string, string>;
}

export function retirementOf(v: unknown): Retirement {
  const o = obj(v);
  const id = str(o.id);
  if (!id) throw new Error("a retirement without id");
  return { id, how: str(o.how) ?? "", reason: str(o.reason) ?? "", replacement: str(o.replacement), by: str(o.by) ?? "", at: str(o.at) };
}

export function retiredOf(b: unknown): Retired {
  const o = obj(b);
  if (!o.retirement || typeof o.retirement !== "object") throw new Error("no retirement in the answer");
  const notStopped: Record<string, string> = {};
  for (const [run, why] of Object.entries(obj(o.not_stopped))) notStopped[run] = typeof why === "string" && why ? why : "not stopped";
  return { retirement: retirementOf(o.retirement), stopped: strings(o.stopped), notStopped };
}

/** The retire door's body: only `reason` and `replacement` (any other key answers 400). */
export function retireBody(reason: string, replacement: string): { reason: string; replacement: string | null } {
  return { reason: reason.trim(), replacement: replacement || null };
}

/**
 * `POST /api/workloads/register/{id}/retire` `{reason, replacement}`: an agent is detached (its runs in flight stopped and its
 * key revoked), an application removed, a declared workload marked retired.
 */
export const retireWorkload = (id: string, reason: string, replacement: string): Promise<Read<Retired>> =>
  sendDoor("POST", "/api/workloads/register/{id}/retire", `${base(id)}/retire`, retireBody(reason, replacement), retiredOf);

/* ═══════════════════ attestations (GET/POST /api/workloads/register/{id}/attestations) ═══════════════════ */

/** Who did something, as the register records a person. */
export interface Person {
  sub: string;
  email: string;
  name: string;
}

export function personOf(v: unknown): Person | null {
  if (typeof v === "string") return v ? { sub: "", email: v, name: "" } : null;
  if (!v || typeof v !== "object") return null;
  const o = obj(v);
  const p = { sub: str(o.sub) ?? "", email: str(o.email) ?? "", name: str(o.name) ?? "" };
  return p.sub || p.email || p.name ? p : null;
}

/** One owner attestation: the approved version it was made at, what was attested, by whom and in which role. */
export interface Attestation {
  id: string;
  digest: string;
  version: number | null;
  statement: string;
  /** `owner` or `administrator`. */
  asRole: string;
  by: Person | null;
  previousId: string | null;
  at: string | null;
}

/** When the next attestation is due: null before the first approval or once retired (`says` then says why). */
export interface Standing {
  periodDays: number | null;
  dueAt: string | null;
  overdue: boolean;
  says: string;
}

export interface AttestationRecord {
  attestations: Attestation[];
  standing: Standing;
}

export function attestationOf(v: unknown): Attestation {
  const o = obj(v);
  const id = str(o.id);
  if (!id) throw new Error("an attestation without id");
  return { id, digest: str(o.digest) ?? "", version: num(o.version), statement: str(o.statement) ?? "", asRole: str(o.as_role) ?? "", by: personOf(o.by), previousId: str(o.previous_id), at: str(o.at) };
}

export function standingOf(v: unknown): Standing {
  if (!v || typeof v !== "object") throw new Error("no attestation standing in the answer");
  const o = obj(v);
  return { periodDays: num(o.period_days), dueAt: str(o.due_at), overdue: o.overdue === true, says: str(o.says) ?? "" };
}

export function attestationRecordOf(b: unknown): AttestationRecord {
  return { attestations: rows(b, "attestations").map(attestationOf), standing: standingOf(obj(b).attestation) };
}

/** `GET /api/workloads/register/{id}/attestations`: every attestation, newest first, and when the next is due. */
export const readAttestations = (id: string): Promise<Read<AttestationRecord>> =>
  readDoor("/api/workloads/register/{id}/attestations", `${base(id)}/attestations`, attestationRecordOf);

/** One registered agent or application in `GET /api/attestations/workloads`. */
export interface WorkloadStanding {
  id: string;
  kind: string;
  name: string;
  owner: Person | null;
  last: { at: string | null; version: number | null; by: string } | null;
  dueAt: string | null;
  overdue: boolean;
}
export interface WorkloadStandings {
  workloads: WorkloadStanding[];
  overdue: number;
  periodDays: number | null;
  scoped: boolean;
}

export function workloadStandingsOf(b: unknown): WorkloadStandings {
  const o = obj(b);
  return {
    workloads: rows(b, "workloads").map((v) => {
      const w = obj(v);
      const id = str(w.id);
      if (!id) throw new Error("a workload without id");
      const last = w.last ? obj(w.last) : null;
      return { id, kind: str(w.kind) ?? "", name: str(w.name) ?? id, owner: personOf(w.owner), last: last ? { at: str(last.at), version: num(last.version), by: str(last.by) ?? "" } : null, dueAt: str(w.due_at), overdue: w.overdue === true };
    }),
    overdue: num(o.overdue) ?? 0,
    periodDays: num(o.period_days),
    scoped: o.scoped === true,
  };
}

/** `GET /api/attestations/workloads` (view, cut to the reader's scopes): where every registered agent and application stands. */
export const readWorkloadStandings = (): Promise<Read<WorkloadStandings>> => readDoor("/api/attestations/workloads", "/api/attestations/workloads", workloadStandingsOf);

/** `POST /api/workloads/register/{id}/attestations` `{statement}`: only the accountable owner or a platform admin (403 `attestation_owner`). */
export const attestWorkload = (id: string, statement: string): Promise<Read<Attestation>> =>
  sendDoor("POST", "/api/workloads/register/{id}/attestations", `${base(id)}/attestations`, { statement: statement.trim() }, attestationOf);

/* ═══════════════════ versions and the lifecycle (GET .../versions, GET .../lifecycle) ═══════════════════ */

/** The build declared for a version last: its image digest, commit and SDK. */
export interface Build {
  imageDigest: string | null;
  commit: string | null;
  sdkVersion: string | null;
  declaredAt: string | null;
  declaredBy: string;
}

/** One approved version, with the policy approved (null for a version approved before the register kept policies). */
export interface Version {
  number: number;
  digest: string;
  approvedAt: string | null;
  approvedBy: Person | null;
  basis: string;
  policy: Record<string, unknown> | null;
  build: Build | null;
}

/** The conditions an approval read at that moment (ceremony.conditions). */
export interface Conditions {
  riskTier: string | null;
  environments: string[];
  dataClass: string | null;
  useCase: string | null;
  autonomy: string | null;
}

export interface Approval {
  id: string;
  digest: string;
  version: number | null;
  basis: string;
  by: Person | null;
  proposedBy: string[];
  changeId: string | null;
  /** null when the approval recorded none. */
  conditions: Conditions | null;
  at: string | null;
}

export interface Lifecycle {
  workload: { id: string; kind: string; name: string; owner: Person | null; createdAt: string | null };
  versions: Version[];
  approvals: Approval[];
  attestations: Attestation[];
  standing: Standing;
  retirement: Retirement | null;
}

function buildOf(v: unknown): Build | null {
  if (!v || typeof v !== "object") return null;
  const o = obj(v);
  return { imageDigest: str(o.image_digest), commit: str(o.commit), sdkVersion: str(o.sdk_version), declaredAt: str(o.declared_at), declaredBy: str(o.declared_by) ?? "" };
}

export function versionOf(v: unknown): Version {
  const o = obj(v);
  const number = num(o.number);
  if (number === null) throw new Error("a version without number");
  const policy = o.policy && typeof o.policy === "object" && !Array.isArray(o.policy) ? (o.policy as Record<string, unknown>) : null;
  return { number, digest: str(o.digest) ?? "", approvedAt: str(o.approved_at), approvedBy: personOf(o.approved_by), basis: str(o.basis) ?? "", policy, build: buildOf(o.build) };
}

export function conditionsOf(v: unknown): Conditions | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = obj(v);
  const uc = o.use_case && typeof o.use_case === "object" ? obj(o.use_case) : null;
  return { riskTier: str(o.risk_tier), environments: strings(o.allowed_environments), dataClass: str(o.data_class), useCase: uc ? (str(uc.name) ?? str(uc.id)) : null, autonomy: str(o.autonomy) };
}

export function approvalOf(v: unknown): Approval {
  const o = obj(v);
  return {
    id: str(o.id) ?? "",
    digest: str(o.digest) ?? "",
    version: num(o.version),
    basis: str(o.basis) ?? "",
    by: personOf(o.by),
    proposedBy: strings(o.proposed_by),
    changeId: str(o.change_id),
    conditions: conditionsOf(o.conditions),
    at: str(o.at),
  };
}

export function lifecycleOf(b: unknown): Lifecycle {
  const o = obj(b);
  const w = obj(o.workload);
  const id = str(w.id);
  if (!id) throw new Error("no workload in the answer");
  return {
    workload: { id, kind: str(w.kind) ?? "", name: str(w.name) ?? id, owner: personOf(w.owner), createdAt: str(w.created_at) },
    versions: rows(b, "versions").map(versionOf),
    approvals: rows(b, "approvals").map(approvalOf),
    attestations: rows(b, "attestations").map(attestationOf),
    standing: standingOf(o.attestation),
    retirement: o.retirement ? retirementOf(o.retirement) : null,
  };
}

/** `GET /api/workloads/register/{id}/lifecycle`: every ceremony of one workload. */
export const readLifecycle = (id: string): Promise<Read<Lifecycle>> => readDoor("/api/workloads/register/{id}/lifecycle", `${base(id)}/lifecycle`, lifecycleOf);

/** `GET /api/workloads/register/{id}/versions`: every approved version, newest first, each with its full policy. */
export const readVersions = (id: string): Promise<Read<Version[]>> =>
  readDoor("/api/workloads/register/{id}/versions", `${base(id)}/versions`, (b) => rows(b, "versions").map(versionOf));
