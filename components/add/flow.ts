/**
 * Adding an agent or a web app, as data: three steps (name, team, review), the parts the review lists with what is filled
 * in for each, what Send still waits for, and the one request it becomes. Pure.
 */
import { AUTONOMY_SHORT, gateFor, withDefaults } from "../onboard/defaults";
import { addressProblems, emptySignin, lines, setupBody, shortName, signinProblems, type AccessPick, type SigninDraft } from "../onboard/logic";
import { agentId, attachBody, classesUpTo, emptyDraft, gatesBody, newCaseName, stepProblems, type CatalogueModel, type Draft, type StepContext } from "../onboarding/logic";
import { draftFromAgent, gatesFromWire } from "../onboarding/resubmit";
import { FRAMEWORKS, LANGUAGES } from "@/lib/attached";
import { MODE_SAYS } from "@/lib/api/security-ui";
import type { AddKind, AddRequest, Place, PersonRef, Problem, RequestKind, RuleModeId, Start } from "@/lib/api/add-requests";
import type { DataClass } from "@/lib/api/pending";
import type { Scopes, Where } from "@/lib/api/access-ui";
import type { Declared } from "@/lib/api/connect-subagents";

export const STEPS = ["Name", "Team", "Review"] as const;
export const KIND_NAME: Record<RequestKind, string> = { agent: "agent", webapp: "web app", chatbot: "chatbot", rag: "chatbot with documents" };

/** What is being added, in words: an agent with agents inside it is a multi-agent system. */
export const nameOfKind = (d: Pick<AddDraft, "kind" | "inside">): string => (d.kind === "agent" && d.inside ? "multi-agent system" : KIND_NAME[d.kind]);

/** The same for a request already sent. */
export const nameOfRequest = (r: Pick<AddRequest, "kind" | "shows">): string => (r.kind === "agent" && r.shows.subagents.length ? "multi-agent system" : KIND_NAME[r.kind]);

/** What somebody may approve alone after asking for it themselves. `alone`: a platform admin, where a new app or agent takes one admin. */
export const approvesOwn = (alone: boolean, can: (permission: "configure" | "approve" | "iam") => boolean): { agent: boolean; webapp: boolean } => {
  const agent = alone && can("configure") && can("approve");
  return { agent, webapp: agent && can("iam") };
};

/** A use case Saros lists already that has no agent yet: an agent added to it takes its place on the register. */
export interface ListedCase {
  id: string;
  name: string;
  line: string;
  /** Marked as security testing on its own record. */
  security: boolean;
  /** An agent can be added to it now. */
  open: boolean;
  /** It has a use case record already, which stays as it is. */
  kept: boolean;
}

export interface AddDraft {
  kind: AddKind;
  name: string;
  team: PersonRef[];
  /** A user id; always someone on the team. */
  owner: string;
  /** A person chose the owner; until then it follows the team (`withTeam`). */
  ownerPicked?: boolean;
  note: string;
  /** "Is this a security testing tool?": nothing is picked beforehand. */
  security: "" | "yes" | "no";
  /** The agents inside a multi-agent system; null when it is one agent. */
  inside: Declared[] | null;
  /** The listed use case it is added to, by id; "" for one of its own. */
  listed: string;
  ai: Draft;
  web: SigninDraft;
  /** The role the owner of a web app gets when it is approved: null follows the fullest role, "" is none, else the one picked. */
  ownerRole: string | null;
  /** A person chose the tools: the starting ones no longer follow the use case and the answer. */
  toolsPicked: boolean;
}

export type PartId = "name" | "owner" | "team" | "inside" | "usecase" | "models" | "tools" | "limits" | "connect" | "addresses" | "client" | "actions" | "ownerAccess" | "access" | "note" | "security";

export interface Part {
  id: PartId;
  label: string;
  value: string;
  /** What Send waits for here; "" when nothing. */
  need: string;
  /** Worth knowing before sending, though Send does not wait for it. */
  warn?: string;
}

export interface FlowContext extends StepContext {
  listed: ListedCase[];
  dayLimit: number | null;
  /** Why the models could not be read, or "". */
  modelsUnread?: string;
  /** Who can offer a model: the people who can approve an agent. */
  approvers?: readonly { name: string; email: string }[];
  /** The reader may offer a model. */
  offers?: boolean;
  scopes: Scopes | null;
  /** The reader owns this web app and may approve it: "alone" when nobody else can. */
  ownApproval?: "" | "alone" | "also";
  /** Why the person being given access is not on the list yet, or "". */
  halfAdded: string;
}

/* ═══════════════════ the draft ═══════════════════ */

export function newDraft(kind: AddKind, start: Start, name = ""): AddDraft {
  const policy = rec(start.defaults.agent.policy);
  const useCase = rec(start.defaults.agent.use_case);
  const autonomy = str(useCase.autonomy);
  const offered = new Set(start.tools.map((t) => t.name));
  return {
    kind,
    name,
    team: [start.you],
    owner: start.you.user_id,
    note: "",
    security: "",
    inside: null,
    listed: "",
    ai: {
      ...emptyDraft("agent"),
      ceiling: (str(policy.data_class) || "internal") as DataClass,
      autonomy,
      gateAt: gateFor(autonomy),
      grants: strs(policy.grants).filter((g) => offered.has(g)),
    },
    web: emptySignin(""),
    ownerRole: null,
    toolsPicked: false,
  };
}

/** The team changed. An admin adds an app for its team: until an owner is picked, that is the first person they add, not the admin. */
export function withTeam(d: AddDraft, team: PersonRef[], me: string, admin: boolean): AddDraft {
  if (d.ownerPicked || !admin) return { ...d, team };
  return { ...d, team, owner: team.find((p) => p.user_id !== me)?.user_id ?? me };
}

/** The draft with the tools the service starts such an agent with, until a person chooses: what a listed use case or a testing tool needs. */
export function withTools(d: AddDraft, listed: readonly ListedCase[], start: Start): AddDraft {
  if (d.kind !== "agent" || d.toolsPicked) return d;
  const by = start.default_tools;
  const c = listedOf(d, listed);
  const names = c ? (by.by_listed[c.id] ?? by.listed) : answerOf(d, listed) === "yes" ? by.security_testing : strs(rec(start.defaults.agent.policy).grants);
  const grants = names.filter((n) => start.tools.some((t) => t.name === n));
  return grants.join() === d.ai.grants.join() ? d : { ...d, ai: { ...d.ai, grants } };
}

/** The app's role that holds the most actions; the last of equals, as the service fills it in. */
const fullestRole = (w: SigninDraft): string => w.roles.filter((r) => r.name.trim()).reduce((top, r) => (r.actions.length >= top.most ? { name: r.name.trim(), most: r.actions.length } : top), { name: "", most: -1 }).name;

/** The role the owner gets when the app is approved; "" for none. It follows the roles until a person picks one. */
export const ownerRoleOf = (d: AddDraft): string => d.ownerRole ?? fullestRole(d.web);

export const OWNER_SHUT_OUT = "The owner won't be able to open this app.";
/** Nobody gives themselves access: an owner's own approval leaves their role to someone else. */
export const OWNER_APPROVES = "You're the owner and the approver, so this gives you no access to the app. Another admin can give it.";
export const OWNER_APPROVED = "The owner approved it, so that gave them no access to the app. Another admin can give it.";

/** The empty model choice filled once the catalogue is read; what a person picked stays. */
export const withModel = (d: AddDraft, models: readonly CatalogueModel[] | null): AddDraft => ({ ...d, ai: withDefaults(d.ai, models) });

/** The listed use case the draft is added to. */
export const listedOf = (d: AddDraft, listed: readonly ListedCase[]): ListedCase | null => listed.find((c) => c.id === (d.listed || agentId({ ...d.ai, name: d.name }))) ?? null;

/** The open listed use case whose name (or short name) was typed without choosing it: adding under it by accident makes a second entry. */
export function namesListed(d: AddDraft, listed: readonly ListedCase[]): ListedCase | null {
  const typed = d.name.trim().toLowerCase();
  if (d.kind !== "agent" || d.listed || !typed) return null;
  const id = agentId({ ...d.ai, name: d.name });
  return listed.find((c) => c.open && (c.name.trim().toLowerCase() === typed || c.id.toLowerCase() === typed || c.id === id)) ?? null;
}

/** The draft added to a listed use case, under its name; `null` makes it a use case of its own again. */
export const joinListed = (d: AddDraft, c: ListedCase | null): AddDraft => ({ ...d, name: c?.name ?? d.name, listed: c?.id ?? "", ai: { ...d.ai, id: "", useCaseName: c?.name ?? "" } });

/** The answer in force: a use case marked as security testing answers Yes, whatever was picked. */
export const answerOf = (d: AddDraft, listed: readonly ListedCase[]): AddDraft["security"] => (listedOf(d, listed)?.security ? "yes" : d.security);

export const modeOfAnswer = (a: AddDraft["security"]): RuleModeId | null => (a === "yes" ? "monitor" : a === "no" ? "enforce" : null);

/** What each answer means, in one line. */
export const ANSWER_SAYS = { yes: MODE_SAYS.monitor, no: MODE_SAYS.enforce } as const;

/**
 * Why no agent can be added for want of a model, and whom to ask; "" when one can be picked. Nothing is said while the models
 * are still being read.
 */
export function noModelLine(ctx: Pick<FlowContext, "models" | "modelsUnread" | "approvers" | "offers">, ceiling: DataClass): string {
  if (ctx.modelsUnread) return `The models could not be read. ${ctx.modelsUnread}`;
  if (!ctx.models) return "";
  const open = ctx.models.filter((m) => !m.withdrawn);
  if (!open.length) return `Saros offers no model yet, so an agent can't be added. ${ctx.offers ? "Offer one in Models and cost first." : `Ask ${anyOf(ctx.approvers ?? []) || "a platform admin"} to offer one.`}`;
  if (!open.some((m) => m.cleared_for.includes(ceiling))) return `No model is cleared for ${ceiling} data. Choose less sensitive data, or ask ${anyOf(ctx.approvers ?? []) || "a platform admin"} to clear one.`;
  return "";
}

/* ═══════════════════ the parts of the review ═══════════════════ */

const nameOf = (p: PersonRef | undefined): string => (p ? p.name || p.email : "");
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const listing = (names: string[], most = 4): string => (names.length > most ? `${names.slice(0, most).join(", ")} and ${names.length - most} more` : names.join(", "));

export function teamWords(team: readonly PersonRef[], me: string): string {
  return listing(team.map((p) => (p.user_id === me ? `${nameOf(p)} (you)` : nameOf(p))));
}

/** Where a person's access applies, from the places the service named. */
export function placeWords(where: Where, scopes: Scopes | null): string {
  if (where === "everywhere") return "everywhere";
  return listing(where.map((ref) => scopes?.values.find((v) => v.ref === ref)?.label || ref));
}

function limitWords(a: Draft, dayLimit: number | null): string {
  const parts = [
    a.costPerDay.trim() ? `$${a.costPerDay.trim()} a day` : dayLimit !== null ? `$${dayLimit} a day, filled in for you` : "",
    a.rpm.trim() && `${a.rpm.trim()} requests a minute`,
    a.tokensPerDay.trim() && `${a.tokensPerDay.trim()} tokens a day`,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "No daily limit";
}

export const GATE_WORDS: Record<string, string> = { "": "no approval step of its own", read: "a person approves every action first", write: "a person approves every change first", risky: "a person approves risky actions first", destructive: "a person approves destructive actions first" };

export function partsOf(d: AddDraft, me: string, ctx: FlowContext): Part[] {
  const owner = d.team.find((p) => p.user_id === d.owner);
  const same = namesListed(d, ctx.listed);
  const head: Part[] = [
    { id: "name", label: "Name", value: d.name.trim(), need: !d.name.trim() ? "Give it a name." : same ? `${same.name} is listed already. Choose it, or use another name.` : "" },
    { id: "owner", label: "Owner", value: nameOf(owner), need: owner ? "" : "The owner is someone on the team." },
    { id: "team", label: "Team", value: teamWords(d.team, me), need: d.team.length ? "" : "Someone has to be on the team." },
  ];
  const note: Part = { id: "note", label: "Note to the approver", value: d.note.trim() || "None", need: d.note.trim().length > 500 ? "The note is 500 characters at most." : "" };
  return [...head, ...(d.kind === "agent" ? agentParts(d, ctx) : webParts(d, ctx)), note];
}

function agentParts(d: AddDraft, ctx: FlowContext): Part[] {
  const a: Draft = { ...d.ai, name: d.name };
  const listed = listedOf(d, ctx.listed);
  const first = (step: Parameters<typeof stepProblems>[0]) => stepProblems(step, a, ctx)[0] ?? "";
  const label = (id: string) => ctx.models?.find((m) => m.id === id)?.label ?? id;
  const lang = LANGUAGES.find((l) => l.id === a.language)?.label ?? a.language;
  const framework = FRAMEWORKS.find((f) => f.id === a.framework)?.label;
  return [
    ...(d.inside ? [{ id: "inside" as const, label: "Agents inside", value: d.inside.length ? listing(d.inside.map((x) => x.title || x.name)) : "None yet", need: d.inside.length ? "" : "Name the agents inside it." }] : []),
    {
      id: "usecase",
      label: "Use case",
      value: listed?.kept ? `${listed.name}, listed already. Its use case stays as it is. Up to ${a.ceiling} data.` : `${listed ? `${listed.name}, listed already` : `Its own, named "${newCaseName(a) || "after it"}"`}. ${AUTONOMY_SHORT[a.autonomy] ?? "How much it may do alone is not set"}. Up to ${a.ceiling} data.`,
      need: first("usecase"),
    },
    { id: "models", label: "Models", value: a.models.length ? listing(a.models.map(label)) : "None yet", need: (!a.models.length && noModelLine(ctx, a.ceiling)) || first("models") },
    { id: "tools", label: "Tools", value: `${a.grants.length ? listing(a.grants) : "None"}; ${a.gates.length ? count(a.gates.length, "approval step") : GATE_WORDS[a.gateAt]}`, need: "" },
    { id: "limits", label: "Limits", value: limitWords(a, ctx.dayLimit), need: first("limits") },
    {
      id: "connect",
      label: "How it connects",
      value: `${a.connect === "sdk" ? `With the Saros SDK for ${lang}` : "Through the gateway"}. Framework: ${framework ?? "not chosen"}.`,
      need: a.connect === "a2a" && a.cardUrl.trim() && !/^https?:\/\//.test(a.cardUrl.trim()) ? "The agent card address starts with https://." : "",
    },
  ];
}

function webParts(d: AddDraft, ctx: FlowContext): Part[] {
  const w = d.web;
  const role = (id: string) => w.roles.find((r) => r.name.trim() === id)?.label.trim() || id;
  const stray = w.access.find((a) => !w.roles.some((r) => r.name.trim() === a.role));
  const owners = ownerRoleOf(d);
  return [
    { id: "addresses", label: "Sign-in addresses", value: listing(lines(w.redirects)) || "Not given yet", need: addressProblems(w)[0] ?? "" },
    { id: "client", label: "Its secret", value: w.client === "secret" ? "It has a server, so it keeps a secret" : "Browser or phone only, so it keeps none", need: "" },
    {
      id: "actions",
      label: "Roles",
      value: w.roles.filter((r) => r.name.trim()).map((r) => `${r.label.trim() || r.name}: ${r.actions.map((x) => w.actions.find((a) => a.name.trim() === x)?.means.trim() || x).join(", ").toLowerCase() || "nothing yet"}`).join(". "),
      need: signinProblems(3, w)[0] ?? "",
    },
    {
      id: "ownerAccess",
      label: "Owner's access",
      value: !owners ? "None" : ctx.ownApproval === "alone" ? OWNER_APPROVES : `${role(owners)}, everywhere`,
      need: owners && !w.roles.some((r) => r.name.trim() === owners) ? "Pick one of the app's roles for the owner." : "",
      warn: !owners ? OWNER_SHUT_OUT : ctx.ownApproval === "also" ? "If you approve it yourself, it gives you no access to the app. Another admin can give it." : "",
    },
    {
      id: "access",
      label: "Who else gets access",
      value: w.access.length ? w.access.map((a) => `${a.label}: ${role(a.role)}, ${placeWords(a.where, ctx.scopes)}`).join(". ") : "Nobody yet",
      need: ctx.halfAdded || (stray ? `${stray.label}: pick one of the app's roles.` : ""),
    },
  ];
}

export const SECURITY_NEED = "Say whether this is a security testing tool.";

/** Everything Send waits for, in the order of the review. */
export function needsOf(parts: readonly Part[], d: AddDraft, listed: readonly ListedCase[]): Problem[] {
  return [...parts.filter((p) => p.need).map((p) => ({ field: p.id, error: p.need })), ...(d.kind === "agent" && !answerOf(d, listed) ? [{ field: "security", error: SECURITY_NEED }] : [])];
}

/** The part a field the service names belongs to; "" for none of them. */
export function partOf(kind: AddKind, field: string): PartId | "" {
  const f = field.replace(/\[\d+\]/g, "");
  if (f === "name" || f === "app_id" || f === "agent.id" || f === "webapp.name") return "name";
  if (f === "team" || f === "owner" || f === "note") return f;
  if (kind === "webapp") return f.startsWith("webapp.client.auth") || f === "webapp.client.kind" ? "client" : f.startsWith("webapp.client") ? "addresses" : f === "webapp.owner_role" ? "ownerAccess" : /^webapp\.(actions|roles)/.test(f) ? "actions" : f.startsWith("webapp.access") ? "access" : "";
  if (f.endsWith("screening_mode")) return "security";
  if (/^agent\.(use_case|policy\.data_class)/.test(f)) return "usecase";
  if (/^agent\.policy\.subagents/.test(f)) return "inside";
  if (/^agent\.policy\.(model|models|fallbacks)/.test(f)) return "models";
  if (/^agent\.policy\.(grants|gate_at|gates|scope)/.test(f)) return "tools";
  if (/^agent\.(policy\.)?limits/.test(f)) return "limits";
  return /^agent\.(framework|language|mode|card_url)/.test(f) ? "connect" : "";
}

/* ═══════════════════ the request ═══════════════════ */

/** The whole request as `POST /api/add-requests` takes it. */
export function bodyOf(d: AddDraft, listed: readonly ListedCase[]): Record<string, unknown> {
  const head = { kind: d.kind, name: d.name.trim(), team: d.team.map((p) => p.user_id), owner: d.owner, ...(d.note.trim() ? { note: d.note.trim() } : {}) };
  return d.kind === "agent" ? { ...head, agent: agentBody(d, listed) } : { ...head, webapp: webBody(d) };
}

function agentBody(d: AddDraft, listed: readonly ListedCase[]): Record<string, unknown> {
  const a: Draft = { ...d.ai, name: d.name };
  const whole = attachBody(a, []);
  const id = listedOf(d, listed)?.id || d.listed || a.id.trim();
  const mode = modeOfAnswer(answerOf(d, listed));
  const { per_run: _run, ...limits } = whole.limits as Record<string, unknown>;
  return {
    ...(id ? { id } : {}),
    ...(a.framework ? { framework: a.framework } : {}),
    mode: a.connect,
    ...(a.connect === "sdk" ? { language: a.language } : {}),
    ...(a.connect === "a2a" && a.cardUrl.trim() ? { card_url: a.cardUrl.trim() } : {}),
    policy: {
      ...Object.fromEntries(["model", "models", "fallbacks", "grants", "gate_at", "gates", "data_class"].filter((k) => k in whole).map((k) => [k, whole[k]])),
      ...(Object.keys(limits).length ? { limits } : {}),
      ...(mode ? { screening_mode: mode } : {}),
      ...(d.inside?.length ? { subagents: d.inside } : {}),
    },
    use_case: { name: newCaseName(a), data_classes: classesUpTo(a.ceiling), autonomy: a.autonomy, gates: gatesBody(a.gates) },
  };
}

function webBody(d: AddDraft): Record<string, unknown> {
  const owner = d.team.find((p) => p.user_id === d.owner);
  const { actions, roles, client } = setupBody({ ...d.web, label: d.name, owner: nameOf(owner), access: [] });
  return {
    name: shortName(d.name),
    actions,
    roles,
    client,
    owner_role: ownerRoleOf(d) || null,
    access: d.web.access.map((a) => ({ user_id: a.principal.replace(/^user:/, ""), role: a.role, ...(a.where === "everywhere" ? { everywhere: true } : { scopes: a.where }) })),
  };
}

/** The name alone, checked as it is typed: enough for the service to say it is taken. */
export const nameBody = (d: AddDraft, listed: readonly ListedCase[], editing = ""): Record<string, unknown> => {
  const id = d.kind === "agent" ? listedOf(d, listed)?.id || d.listed || d.ai.id.trim() : "";
  return { kind: d.kind, name: d.name.trim(), ...(id ? { agent: { id } } : {}), ...(editing ? { id: editing } : {}) };
};

/** What is wrong with the name before the service is asked. */
export function nameProblem(d: AddDraft): string {
  if (!d.name.trim()) return "Give it a name.";
  if (d.name.trim().length > 80) return "The name is 80 characters at most.";
  return shortName(d.name) ? "" : "The name needs at least one letter.";
}

/* ═══════════════════ a waiting request, back in the form ═══════════════════ */

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const recs = (v: unknown): Rec[] => (Array.isArray(v) ? v.map(rec) : []);

/** A request whose content could not be read gives an empty form with its name and team; the page never offers to edit one. */
export function draftOf(r: AddRequest, start: Start): AddDraft {
  const base = newDraft(r.kind === "webapp" ? "webapp" : "agent", start, r.name);
  const head = { ...base, team: r.team, owner: r.owner.user_id, ownerPicked: true, note: r.note };
  return base.kind === "agent" ? agentBack(head, rec(r.sent.agent)) : webBack(head, rec(r.sent.webapp), r);
}

function agentBack(d: AddDraft, a: Rec): AddDraft {
  const policy = rec(a.policy);
  const useCase = rec(a.use_case);
  const read = draftFromAgent({ ...policy, id: a.id, framework: a.framework === "custom" ? "" : a.framework, language: a.language, mode: a.mode, card_url: a.card_url }, "");
  const mode = str(policy.screening_mode);
  const inside = recs(policy.subagents).map((x): Declared => ({ name: str(x.name), ...(str(x.title) ? { title: str(x.title) } : {}), ...(str(x.purpose) ? { purpose: str(x.purpose) } : {}), ...(str(x.parent) ? { parent: str(x.parent) } : {}) }));
  return {
    ...d,
    inside: inside.length ? inside : null,
    listed: str(a.id),
    toolsPicked: true,
    security: mode === "monitor" ? "yes" : mode === "enforce" ? "no" : "",
    ai: { ...read, id: "", name: "", team: "", screeningMode: "", useCaseName: str(useCase.name), autonomy: str(useCase.autonomy), gates: gatesFromWire(useCase.gates) },
  };
}

function webBack(d: AddDraft, w: Rec, r: AddRequest): AddDraft {
  const client = rec(w.client);
  const access = recs(w.access).map((a, i): AccessPick => {
    const id = str(a.user_id);
    return { principal: `user:${id}`, label: r.shows.access[i]?.name || nameOf(r.team.find((p) => p.user_id === id)) || "Someone", role: str(a.role), where: a.everywhere === true ? "everywhere" : strs(a.scopes) };
  });
  const back: AddDraft = {
    ...d,
    web: {
      ...d.web,
      client: client.kind === "public" ? "public" : "secret",
      redirects: strs(client.redirect_uris).join("\n"),
      logouts: strs(client.post_logout_redirect_uris).join("\n"),
      backchannel: str(client.backchannel_logout_uri),
      home: str(client.home_url),
      actions: recs(w.actions).map((a) => ({ name: str(a.name), means: str(a.means) })),
      roles: recs(w.roles).map((x) => ({ name: str(x.name), label: str(x.label), actions: strs(x.actions) })),
      access,
    },
  };
  // Sent as Saros filled it in, or never said: it still follows the roles. Anything else is what a person picked.
  return { ...back, ownerRole: !("owner_role" in w) || w.owner_role === fullestRole(back.web) ? null : str(w.owner_role) };
}

/** The places a request may name, as the shared place picker reads them. */
export function scopesOfPlaces(places: readonly Place[]): Scopes {
  return {
    types: [...new Set(places.map((p) => p.type))].map((name) => ({ name, label: name ? name[0].toUpperCase() + name.slice(1).replace(/_/g, " ") : name })),
    values: places.map((p) => ({ id: p.ref, type: p.type, value: p.ref.split(":").slice(1).join(":"), label: p.label, parentId: null, ref: p.ref })),
  };
}

/** "A, B or C": at most five names, "" for none. */
export function anyOf(people: readonly { name: string; email: string }[]): string {
  const names = people.map((p) => p.name || p.email);
  if (names.length > 5) return `${names.slice(0, 4).join(", ")} or ${names.length - 4} others`;
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

/** Who can approve, in one sentence. `self`: the reader may; `me`: their email, for a list that names them too. */
export function approversLine(people: readonly { name: string; email: string }[], self = false, me = ""): string {
  const others = people.filter((p) => !me || p.email.toLowerCase() !== me.toLowerCase());
  if (self || others.length < people.length) return others.length ? `You can approve it, or ${anyOf(others)} can.` : "You can approve it.";
  if (!others.length) return "Nobody can approve it yet. A platform admin has to give someone the right first.";
  return `${anyOf(others)} can approve it.`;
}
