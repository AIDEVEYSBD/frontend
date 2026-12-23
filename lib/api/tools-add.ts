/** Adding a listed use case's tool with one press (`/api/tools/add`): what the screen starts from, who it may be for, and the press. */
import { ApiError, getJson, sendJson } from "./http";
import type { PersonRef, RuleModeId } from "./add-requests";

export type Placement = "cluster" | "elsewhere";
type Obj = Record<string, unknown>;

export interface ToolSettings {
  models: string[];
  default_model: string;
  mode: RuleModeId | null;
  tools: string[];
  day_limit_usd: number | null;
}

/** The agent a use case has already. `ref` is empty for one only named, with no such agent there. */
export interface AddedAlready {
  ref: string;
  name: string;
  state: "live" | "waiting" | "blocked" | "disconnected" | "named";
  by: { name: string; email: string } | null;
  at: string;
}

export interface ToolOffer {
  id: string;
  short_name: string;
  name: string;
  line: string;
  settings: ToolSettings;
  /** Names the settings as read here; sent back, so nothing changed since is added. */
  read: string;
  owner: PersonRef | null;
  /** The owner on record by name, also one who can't sign in any more. */
  owned_by: string;
  added: AddedAlready | null;
  may_add: boolean;
  why_not: string;
  /** Why its settings can't be added as they are. */
  problem: string;
}

export interface Offer {
  tools: ToolOffer[];
  something_else: boolean;
  you: PersonRef;
  admins: { name: string; email: string }[];
  adds_people: boolean;
  /** This person's Add is also the approval. */
  approves: boolean;
  approvers: { name: string; email: string }[];
  models: { id: string; label: string }[];
  grantable: { name: string; description: string; risk: string }[];
}

export type Changes = Partial<{ models: string[]; default_model: string; tools: string[]; mode: RuleModeId; day_limit_usd: number }>;

export interface AddSent {
  tool: string;
  read: string;
  placement: Placement;
  owner?: PersonRef;
  new_person?: { name: string; email: string };
  changes?: Changes;
}

export interface Added {
  ref: string;
  name: string;
  state: "live" | "waiting";
  /** The request that waits; "" once it is approved. */
  request: string;
  approvers: { name: string; email: string }[];
  /** What stood in the way of approving it with the same press; "" when nothing did. */
  why: string;
}

const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const person = (o: Obj): PersonRef => ({ user_id: str(o.user_id), name: str(o.name) || str(o.email), email: str(o.email) });
const named = (o: Obj) => ({ name: str(o.name) || str(o.email), email: str(o.email) });
const STATES = ["live", "waiting", "blocked", "disconnected", "named"] as const;

function toolOf(o: Obj): ToolOffer {
  const s = obj(o.settings);
  const a = o.added ? obj(o.added) : null;
  return {
    id: str(o.id),
    short_name: str(o.short_name),
    name: str(o.name),
    line: str(o.line),
    settings: { models: strs(s.models), default_model: str(s.default_model), mode: s.mode === "monitor" || s.mode === "enforce" ? s.mode : null, tools: strs(s.tools), day_limit_usd: typeof s.day_limit_usd === "number" ? s.day_limit_usd : null },
    read: str(o.read),
    owned_by: str(o.owned_by),
    owner: o.owner ? person(obj(o.owner)) : null,
    added: a ? { ref: str(a.ref), name: str(a.name), state: STATES.find((x) => x === a.state) ?? "waiting", by: a.by ? named(obj(a.by)) : null, at: str(a.at) } : null,
    may_add: o.may_add === true,
    why_not: str(o.why_not),
    problem: str(o.problem),
  };
}

export function offerOf(b: unknown): Offer {
  const o = obj(b);
  return {
    tools: list(o.tools).map(toolOf),
    something_else: o.something_else === true,
    you: person(obj(o.you)),
    admins: list(o.admins).map(named),
    adds_people: o.adds_people === true,
    approves: o.approves === true,
    approvers: list(o.approvers).map(named),
    models: list(o.models).map((m) => ({ id: str(m.id), label: str(m.label) || str(m.id) })),
    grantable: list(o.grantable).map((t) => ({ name: str(t.name), description: str(t.description), risk: str(t.risk) })),
  };
}

const TOOLS_ADD = "/api/tools/add";

/** Null: there is nothing here for this person, or the service has no such door. Any other failure is thrown. */
export async function readOffer(): Promise<Offer | null> {
  try {
    return offerOf(await getJson<unknown>(TOOLS_ADD));
  } catch (e) {
    if (e instanceof ApiError && (e.unavailable || e.status === 404 || e.status === 403)) return null;
    throw e;
  }
}

export const searchOwners = (q: string): Promise<PersonRef[]> => getJson<unknown>(`${TOOLS_ADD}/people?q=${encodeURIComponent(q)}`).then((b) => list(obj(b).people).map(person));

export async function addTool({ owner, ...sent }: AddSent): Promise<Added> {
  const o = obj(await sendJson<unknown>("POST", TOOLS_ADD, { ...sent, ...(owner ? { owner_email: owner.email, owner_id: owner.user_id } : {}) }));
  if (!str(o.ref)) throw new Error("the answer names no app");
  return { ref: str(o.ref), name: str(o.name), state: o.state === "live" ? "live" : "waiting", request: str(o.request), approvers: list(o.approvers).map(named), why: str(o.why) };
}
