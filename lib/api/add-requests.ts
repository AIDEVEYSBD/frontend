/**
 * Asking to add an app or agent (`/api/add-requests`): one door for people with the right to ask and for admins. While a
 * request waits nothing is on the register; one answer makes everything it asks for. No answer here holds a key or secret.
 */
import { toolChangesOf, type ToolChanges } from "@/lib/tool-changes";
import { ApiError, getJson, sendJson } from "./http";

export type AddKind = "agent" | "webapp";
/** What a request may be for: chatbots are asked for on their own page and answered here too. */
export type RequestKind = AddKind | "chatbot" | "rag";
export type RequestState = "waiting" | "approved" | "refused" | "withdrawn";
export type RuleModeId = "monitor" | "enforce";
type Obj = Record<string, unknown>;

export interface PersonRef {
  user_id: string;
  name: string;
  email: string;
}

/** A use case Saros lists already, as the service names it when a request's name is taken by one. */
export interface ListedRef {
  id: string;
  name: string;
  short_name: string;
}

export interface Problem {
  field: string;
  error: string;
  /** The listed use case the name belongs to, when that is what is wrong. */
  listed?: ListedRef;
}

export interface Place {
  ref: string;
  type: string;
  label: string;
}

export interface ToolOffer {
  name: string;
  /** The server that serves it, as people read it. */
  label: string;
  description: string;
  risk: string;
}

export interface Start {
  you: PersonRef;
  kinds: AddKind[];
  defaults: { agent: Obj; webapp: Obj };
  daily_limit_usd: number | null;
  models: { id: string; label: string }[];
  tools: ToolOffer[];
  /** The tools an agent starts with: of a listed use case (by its short name where it has its own), or a security testing tool. */
  default_tools: { listed: string[]; security_testing: string[]; by_listed: Record<string, string[]> };
  places: Place[];
  can_approve: Record<AddKind, { name: string; email: string }[]>;
  two_person: boolean;
}

export interface Shows {
  models: string[];
  default_model: string;
  fallbacks: string[];
  daily_limit: { amount_usd: number; default: boolean } | null;
  limits: Obj;
  screening_mode: RuleModeId | null;
  tools: { name: string; risk: string }[];
  /** What changed in its tools since the last approval, for one that was approved before. */
  tool_changes?: ToolChanges | null;
  subagents: { name: string; title?: string }[];
  /** The approval rules: from which risk a person approves first. `gate_at`: the same as one word, where there is no list. */
  gates: { at_or_above: string }[];
  gate_at: string;
  /** What it can't do for want of a tool, in the service's words; "" when nothing. */
  cannot: string;
  data_class: string;
  /** The use case this approval approves too; "" when its use case is approved already. Undefined when the service did not say. */
  approves_use_case?: string;
  use_case: { name: string; autonomy: string; gates: { name: string }[] } | null;
  roles: { name: string; label: string }[];
  sign_in: { redirect_uris: string[]; post_logout_redirect_uris: string[]; backchannel_logout_uri: string; home_url: string } | null;
  /** What a web app's owner gets when it is approved; an empty role: nothing until someone picks one. */
  owner_gets: { role: string; where: string; owner: PersonRef } | null;
  access: { name: string; email: string; role: string; where: string[] }[];
}

export interface AddRequest {
  id: string;
  kind: RequestKind;
  state: RequestState;
  name: string;
  app_id: string;
  digest: string;
  version: number;
  owner: PersonRef;
  team: PersonRef[];
  note: string;
  asked_by: { name: string; email: string };
  asked_at: string;
  sent: Obj;
  shows: Shows;
  /** The service's sentence when what it asks for could not be read, else "": it is listed, and nobody can approve it. */
  unreadable: string;
  in_the_way: string[];
  can_approve: { name: string; email: string }[];
  you: { can_edit: boolean; can_send: boolean; can_withdraw: boolean; can_approve: boolean; why_not: string };
  decided_by: { name: string; email: string } | null;
  decided_at: string;
  reason: string;
  connect_ref: string;
  /** The listed use case it is for. */
  listed: { id: string; name: string } | null;
}

const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const person = (v: unknown): PersonRef => {
  const o = obj(v);
  return { user_id: str(o.user_id), name: str(o.name) || str(o.email), email: str(o.email) };
};
const named = (v: unknown) => {
  const { name, email } = person(v);
  return { name, email };
};
const modeOf = (v: unknown): RuleModeId | null => (v === "monitor" || v === "enforce" ? v : null);

export function startOf(b: unknown): Start {
  const o = obj(b);
  const by = obj(o.can_approve);
  const d = obj(o.defaults);
  return {
    you: person(o.you),
    kinds: strs(o.kinds).filter((k): k is AddKind => k === "agent" || k === "webapp"),
    defaults: { agent: obj(d.agent), webapp: obj(d.webapp) },
    daily_limit_usd: typeof o.daily_limit_usd === "number" && o.daily_limit_usd > 0 ? o.daily_limit_usd : null,
    models: list(o.models).map((m) => ({ id: str(m.id), label: str(m.label) || str(m.id) })),
    tools: list(o.tools).map((t) => ({ name: str(t.name), label: str(t.label) || str(t.name), description: str(t.description), risk: str(t.risk) })),
    default_tools: { listed: strs(obj(o.default_tools).listed), security_testing: strs(obj(o.default_tools).security_testing), by_listed: Object.fromEntries(Object.entries(obj(obj(o.default_tools).by_listed)).map(([k, v]) => [k, strs(v)])) },
    places: list(o.places).map((p) => ({ ref: str(p.ref), type: str(p.type), label: str(p.label) || str(p.ref) })),
    can_approve: { agent: list(by.agent).map(named), webapp: list(by.webapp).map(named) },
    two_person: o.two_person !== false,
  };
}

const whereWords = (v: unknown): string => (Array.isArray(v) ? strs(v).join(", ") : str(v));

function showsOf(v: unknown): Shows {
  const o = obj(v);
  const d = obj(o.daily_limit);
  const u = o.use_case ? obj(o.use_case) : null;
  const s = o.sign_in ? obj(o.sign_in) : null;
  return {
    models: strs(o.models),
    default_model: str(o.default_model),
    fallbacks: strs(o.fallbacks),
    daily_limit: typeof d.amount_usd === "number" ? { amount_usd: d.amount_usd, default: d.default === true } : null,
    limits: obj(o.limits),
    screening_mode: modeOf(o.screening_mode),
    tools: list(o.tools).map((t) => ({ name: str(t.name), risk: str(t.risk) })),
    ...(o.tool_changes ? { tool_changes: toolChangesOf(o.tool_changes) } : {}),
    subagents: list(o.subagents).map((t) => ({ name: str(t.name), title: str(t.title) })),
    gates: list(o.gates).map((g) => ({ at_or_above: str(g.at_or_above) })),
    gate_at: str(o.gate_at),
    cannot: str(o.cannot),
    data_class: str(o.data_class),
    ...("approves_use_case" in o ? { approves_use_case: str(o.approves_use_case) } : {}),
    use_case: u ? { name: str(u.name), autonomy: str(u.autonomy), gates: list(u.gates).map((g) => ({ name: str(g.name) })) } : null,
    roles: list(o.roles).map((r) => ({ name: str(r.name), label: str(r.label) || str(r.name) })),
    sign_in: s ? { redirect_uris: strs(s.redirect_uris), post_logout_redirect_uris: strs(s.post_logout_redirect_uris), backchannel_logout_uri: str(s.backchannel_logout_uri), home_url: str(s.home_url) } : null,
    owner_gets: o.owner_gets ? { role: str(obj(o.owner_gets).role), where: whereWords(obj(o.owner_gets).where), owner: person(obj(o.owner_gets).owner) } : null,
    access: list(o.access).map((a) => ({ name: str(a.name) || str(a.email), email: str(a.email), role: str(a.role), where: strs(a.where) })),
  };
}

export function requestOf(b: unknown): AddRequest {
  const o = obj(b);
  const you = obj(o.you);
  if (!str(o.id)) throw new Error("the answer names no request");
  // Without its digest nothing can be answered, whatever else was read: said on its own row, never thrown for the whole list.
  const unreadable = str(o.unreadable) || (str(o.digest) ? "" : "What this asks for could not be read, so it cannot be approved.");
  return {
    id: str(o.id),
    unreadable,
    kind: (["webapp", "chatbot", "rag"] as const).find((k) => k === o.kind) ?? "agent",
    state: (["waiting", "approved", "refused", "withdrawn"] as const).find((s) => s === o.state) ?? "waiting",
    name: str(o.name),
    app_id: str(o.app_id),
    digest: str(o.digest),
    version: typeof o.version === "number" ? o.version : 1,
    owner: person(o.owner),
    team: list(o.team).map(person),
    note: str(o.note),
    asked_by: named(o.asked_by),
    asked_at: str(o.asked_at),
    sent: obj(o.sent),
    shows: showsOf(o.shows),
    in_the_way: strs(o.in_the_way),
    can_approve: list(o.can_approve).map(named),
    you: { can_edit: you.can_edit === true, can_send: you.can_send === true, can_withdraw: you.can_withdraw === true, can_approve: you.can_approve === true, why_not: str(you.why_not) },
    decided_by: o.decided_by ? named(o.decided_by) : null,
    decided_at: str(o.decided_at),
    reason: str(o.reason),
    connect_ref: str(o.connect_ref),
    listed: o.listed ? { id: str(obj(o.listed).id), name: str(obj(o.listed).name) } : null,
  };
}

export const ADD_REQUESTS = "/api/add-requests";
/** The fewest letters the people search takes. */
export const SEARCH_MIN = 3;

const one = (id: string, rest = "") => `${ADD_REQUESTS}/${encodeURIComponent(id)}${rest}`;
const answered = (b: unknown): AddRequest => requestOf(obj(b).request);

/** Null: this service has no such door, so asking cannot be offered. Any other failure is thrown. */
export async function readStart(): Promise<Start | null> {
  try {
    return startOf(await getJson<unknown>(`${ADD_REQUESTS}/start`));
  } catch (e) {
    if (e instanceof ApiError && (e.unavailable || e.status === 404)) return null;
    throw e;
  }
}

export const searchPeople = (q: string): Promise<PersonRef[]> => getJson<unknown>(`${ADD_REQUESTS}/people?q=${encodeURIComponent(q)}`).then((b) => list(obj(b).people).map(person));

const problemOf = (p: Obj): Problem => {
  const l = obj(p.listed);
  return { field: str(p.field), error: str(p.error), ...(str(l.short_name) ? { listed: { id: str(l.id), name: str(l.name), short_name: str(l.short_name) } } : {}) };
};

/** What the service says of a request as it stands, nothing written: everything wrong (none when it would be taken), and what is worth knowing. */
export const checkRequest = (body: Obj): Promise<{ problems: Problem[]; notes: string[] }> =>
  sendJson<unknown>("POST", ADD_REQUESTS, { ...body, dry_run: true }).then((b) => {
    const found = obj(b).problems;
    if (!Array.isArray(found)) throw new Error("the check was not answered");
    return { problems: list(found).map(problemOf), notes: strs(obj(b).notes) };
  });

export const sendRequest = (body: Obj): Promise<AddRequest> => sendJson<unknown>("POST", ADD_REQUESTS, body).then(answered);
export const editRequest = (id: string, version: number, body: Obj): Promise<AddRequest> => sendJson<unknown>("PATCH", one(id), { ...body, version }).then(answered);
export const sendAgain = (id: string, version: number): Promise<AddRequest> => sendJson<unknown>("POST", one(id, "/send"), { version }).then(answered);
export const withdrawRequest = (id: string): Promise<AddRequest> => sendJson<unknown>("POST", one(id, "/withdraw"), {}).then(answered);
export const readRequest = (id: string): Promise<AddRequest> => getJson<unknown>(one(id)).then(answered);
export const readRequests = (): Promise<AddRequest[]> => getJson<unknown>(ADD_REQUESTS).then((b) => list(obj(b).requests).map(requestOf));

export type AnswerBody = { decision: "approve"; digest: string; screening_mode?: RuleModeId; cost_per_day_usd?: number } | { decision: "reject"; digest: string; reason: string };
export const answerRequest = (id: string, body: AnswerBody): Promise<AddRequest> =>
  sendJson<unknown>("POST", one(id, "/answer"), body).then((b) => answered(obj(b).result ? obj(b).result : b));

/** A failure as the service said it, with the field it names. */
export function refusalOf(e: unknown): Problem {
  if (e instanceof ApiError) return { ...problemOf(obj(e.body)), error: e.text };
  return { field: "", error: e instanceof Error ? e.message : "It failed." };
}
