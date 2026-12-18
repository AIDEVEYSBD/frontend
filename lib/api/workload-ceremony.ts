/**
 * The lifecycle ceremonies of one workload on the register (backend agentfactory/workloads/ceremony.py, its doors in
 * agentfactory/api/routes/lifecycle.py): retirement with a reason and a replacement, owner attestations, the lifecycle spine
 * and the approved versions with their policies. Every read and write goes through access-ui's `readDoor` / `sendDoor`, so a
 * refusal reads in the service's words and a door not served reads as not available, never as empty.
 */
import { sendDoor, type Read } from "./access-ui";

type Obj = Record<string, unknown>;

const obj = (x: unknown): Obj => (x && typeof x === "object" && !Array.isArray(x) ? (x as Obj) : {});
/** A string, or null when absent or empty. */
const str = (x: unknown): string | null => (typeof x === "string" && x !== "" ? x : null);
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);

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
