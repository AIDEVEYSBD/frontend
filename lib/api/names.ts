/**
 * Coming back under the same name (backend agentfactory/workloads/names.py and revive.py, routes/revive.py): disconnect and
 * reconnect, bring a retired one back, give its name to a new one, and which names retired ones still hold.
 */
import { readDoor, sendDoor, type Read } from "./access-ui";

type Obj = Record<string, unknown>;
const obj = (x: unknown): Obj => (x && typeof x === "object" && !Array.isArray(x) ? (x as Obj) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const list = (x: unknown): Obj[] => (Array.isArray(x) ? x.map(obj) : []);

export type NameState = "live" | "disconnected" | "retired" | "name_given_away";

/** One workload's name: who holds it, and how a record says which one it is. */
export interface WorkloadName {
  id: string;
  /** The name it holds or held (an application's own name). */
  name: string;
  title: string;
  /** "triage", or "triage (retired 18 Dec)". */
  label: string;
  /** The same with its display name. */
  titleLabel: string;
  kind: string;
  state: NameState;
  /** A retired one still holds the name, so nobody else can take it. */
  burned: boolean;
  why: string;
  at: string;
  by: string;
  heldBy: { id: string; kind: string; name: string } | null;
  /** The live use-case cards it ran; `runs`: whether any run is filed there. */
  cards: { id: string; name: string; runs: boolean }[];
}

export function nameOfRow(v: unknown): WorkloadName {
  const o = obj(v);
  const id = str(o.id);
  if (!id) throw new Error("a name without id");
  const held = o.held_by ? obj(o.held_by) : null;
  return {
    id,
    name: str(o.name) || id,
    title: str(o.title) || id,
    label: str(o.label) || id,
    titleLabel: str(o.title_label) || str(o.title) || id,
    kind: str(o.kind),
    state: str(o.state) as NameState,
    burned: o.burned === true,
    why: str(o.why),
    at: str(o.at),
    by: str(o.by),
    heldBy: held ? { id: str(held.id), kind: str(held.kind), name: str(held.name) } : null,
    cards: list(o.cards).map((c) => ({ id: str(c.id), name: str(c.name) || str(c.id), runs: c.runs === true })),
  };
}

export const NAMES_PATH = "/api/workloads/names";

export function namesOf(b: unknown): WorkloadName[] {
  const v = obj(b).names;
  if (!Array.isArray(v)) throw new Error('no "names" list in the answer');
  return v.map(nameOfRow);
}

export const readNames = (): Promise<Read<WorkloadName[]>> => readDoor(NAMES_PATH, NAMES_PATH, namesOf);

const base = (id: string) => `/api/workloads/register/${encodeURIComponent(id)}`;

export interface Disconnected {
  stopped: number;
  notStopped: string[];
}

export const disconnect = (id: string, reason: string): Promise<Read<Disconnected>> =>
  sendDoor("POST", "/api/workloads/register/{id}/disconnect", `${base(id)}/disconnect`, { reason: reason.trim() }, (b) => ({
    stopped: Array.isArray(obj(b).stopped) ? (obj(b).stopped as unknown[]).length : 0,
    notStopped: Object.keys(obj(obj(b).not_stopped)),
  }));

/** One that came back: its new key (shown once; none for a declared workload), and whether it still waits for approval. */
export interface CameBack {
  key: string;
  approved: boolean;
  /** What comes next, in the service's words: without a key, that its team makes one. */
  note: string;
  /** Why nobody could approve it, when that is so. */
  warning: string;
}

export function cameBackOf(b: unknown): CameBack {
  const o = obj(b);
  if (!o.workload) throw new Error("no workload in the answer");
  return { key: str(o.key), note: str(o.note), approved: str(obj(o.workload).state) === "approved", warning: str(o.warning) };
}

export const reconnect = (id: string): Promise<Read<CameBack>> => sendDoor("POST", "/api/workloads/register/{id}/reconnect", `${base(id)}/reconnect`, {}, cameBackOf);

export const bringBack = (id: string, reason: string): Promise<Read<CameBack>> =>
  sendDoor("POST", "/api/workloads/register/{id}/revive", `${base(id)}/revive`, { reason: reason.trim() }, cameBackOf);

/** What happens to a use-case card the retired one ran: it starts again empty, or keeps what was filed under it. */
export type Cards = "fresh" | "keep";

export const freeNames = (ids: string[], reason: string, cards: Cards): Promise<Read<{ id: string; name: string }[]>> =>
  sendDoor("POST", "/api/workloads/names/free", `${NAMES_PATH}/free`, { ids, reason: reason.trim(), cards }, (b) =>
    list(obj(b).freed).map((f) => ({ id: str(f.id), name: str(f.name) })),
  );

/** Why a door did not do it, in the service's words. */
export const refusalText = (r: Exclude<Read<unknown>, { state: "ok" }>): string => (r.state === "error" ? r.message : "This Saros does not serve it yet.");
