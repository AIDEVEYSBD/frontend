/**
 * Access management as data: the rows of People, Groups and Machines, the addresses typed to be added, what stops a step, and
 * places typed as a list. Pure, so it is tested on its own.
 */
import type { Added, App, Change, Grant, Machine, Reviews, ScopeValue, Scopes, User, Where } from "@/lib/api/access-ui";
import { whereBody } from "@/lib/api/access-ui";
import { day, endOfDay } from "../logic";
import { accessRows, reviewOf, whereOf, words, type AccessRow, type SignedIn } from "../people-logic";

export type HolderKind = "user" | "group" | "machine";

/** A person, a directory group or a machine identity, with the access it holds and what waits. */
export interface Holder extends Omit<AccessRow, "kind"> {
  kind: HolderKind;
  /** The machine behind a machine's row. */
  machine?: Machine;
}

const MACHINE: Record<string, string> = { api_key: "API key", service: "Service", agent: "Agent", application: "App", sso_client: "Sign-in client" };
export const machineKind = (kind: string): string => MACHINE[kind] ?? words(kind);

const running = (g: Grant, now: number): boolean => g.state !== "revoked" && !g.revokedAt && g.state !== "expired" && !(g.expiresAt && Date.parse(g.expiresAt) <= now);

/** Every holder of one kind. People and groups come joined as before; machines are the identities Saros has seen or that hold access. */
export function holders(kind: HolderKind, from: { users: readonly User[]; signedIn: readonly SignedIn[]; grants: readonly Grant[]; reviews: Reviews | null; machines: readonly Machine[] }, now: number): Holder[] {
  if (kind !== "machine") return accessRows(from.users, from.signedIn, from.grants, from.reviews, now).filter((r) => r.kind === kind);
  return from.machines
    .map((m): Holder => {
      const grants = from.grants.filter((g) => g.principal.kind === "machine" && g.principal.id === m.id && running(g, now));
      return {
        key: `machine:${m.id}`, kind: "machine", id: m.id, name: m.name, email: null, signedIn: null, grants, machine: m,
        waiting: grants.filter((g) => g.state === "pending").length, ...reviewOf(grants, from.reviews, now), held: false,
        ends: grants.filter((g) => g.state !== "pending" && g.expiresAt).map((g) => g.expiresAt as string).sort()[0] ?? null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* ═══════════════════ adding people ═══════════════════ */

const ADDRESS = /^[^@\s,;<>"']+@[^@\s,;<>"']+\.[^@\s,;<>"'.]+$/;
export const PEOPLE_MOST = 200;

/**
 * Addresses as people paste them: one per line, or split by commas or semicolons; "Ana Rao <ana@x.com>" keeps the name.
 * Repeats are dropped; what is not an address is kept apart, so it can be named.
 */
export function addressesOf(text: string): { people: { email: string; name?: string }[]; bad: string[] } {
  const people = new Map<string, { email: string; name?: string }>();
  const bad: string[] = [];
  for (const raw of text.split(/[\n,;]+/)) {
    const part = raw.trim();
    if (!part) continue;
    const named = /^(.*?)\s*<([^<>]+)>$/.exec(part);
    const email = (named ? named[2] : part).trim().toLowerCase();
    if (!ADDRESS.test(email)) bad.push(part);
    else if (!people.has(email)) people.set(email, { email, ...(named?.[1].trim() ? { name: named[1].trim().replace(/^"|"$/g, "") } : {}) });
  }
  return { people: [...people.values()], bad };
}

/** What became of the addresses, as one line: "2 added, 1 was on the list already, 1 not added". */
export function addedLine(done: readonly Added[]): string {
  const n = (r: Added["result"]) => done.filter((d) => d.result === r).length;
  const parts = [
    n("added") && `${n("added")} added`,
    n("exists") && `${n("exists")} ${n("exists") === 1 ? "was" : "were"} on the list already`,
    n("refused") && `${n("refused")} not added`,
  ].filter(Boolean);
  return `${parts.join(", ")}.`;
}

/** What an unused invite says: "Not signed in yet, expires 6 January", or that it has run out. */
export const inviteText = (i: NonNullable<User["invite"]>): string => (i.expired ? `Not signed in yet, expired${i.expiresAt ? ` ${day(i.expiresAt)}` : ""}` : `Not signed in yet${i.expiresAt ? `, expires ${day(i.expiresAt)}` : ""}`);
/** What removing everything did, with what stays all the same: "all" is never claimed while something does. */
export const allRemovedLine = (name: string, r: { removed: number; stays: string[] }): string =>
  [r.stays.length ? `${r.removed} ${r.removed === 1 ? "piece" : "pieces"} of access removed from ${name}.` : `${name} has no access left.`, ...r.stays].join(" ");
/** How long an invite can be made to run. */
export const EXTEND_DAYS = [7, 14, 30] as const;

/* ═══════════════════ giving access ═══════════════════ */

export interface Draft {
  kind: HolderKind;
  /** `<kind>:<id>`; `key:<id>` for an API key Saros has not seen used yet. */
  who: string;
  label: string;
  app: string;
  role: string;
  /** Null until it is said: there is no default. */
  where: Where | null;
  ends: string;
  review: string;
  ticket: string;
}

export const newDraft = (kind: HolderKind = "user", who = "", label = "", app = ""): Draft => ({ kind, who, label, app, role: "", where: whereOf(app, kind === "machine"), ends: "", review: "", ticket: "" });

export const GIVE_STEPS = ["Who", "Role", "Where", "Until when", "Review"] as const;

/** The steps of one draft: a Saros role applies everywhere, so nobody is asked where. */
export const giveSteps = (d: Pick<Draft, "app" | "kind">): string[] => GIVE_STEPS.filter((s) => s !== "Where" || !whereOf(d.app, d.kind === "machine"));

/** A date typed as a day, checked to be ahead; "" is no date. */
export function dayProblem(day: string, what: string, now: number): string | null {
  if (!day) return null;
  const at = Date.parse(endOfDay(day) ?? day);
  return Number.isNaN(at) || at <= now ? `${what} must be in the future.` : null;
}

/** What stops a step, in plain words. */
export function stepProblems(step: number, d: Draft, now: number): string[] {
  if (step === 0 && !d.who) return ["Choose who gets access."];
  if (step === 1) return [...(!d.app ? ["Choose the app."] : []), ...(d.app && !d.role ? ["Choose the role."] : [])];
  if (step === 2 && (d.where === null || (d.where !== "everywhere" && !d.where.length))) return ["Choose Everywhere, or pick the places it applies."];
  if (step === 3) {
    const out = [dayProblem(d.ends, "The end date", now), dayProblem(d.review, "The review date", now)].filter((x): x is string => x !== null);
    if (d.ticket.trim().length > 120) out.push("The ticket is 120 characters at most.");
    return out;
  }
  return [];
}

/** The principal as the service takes it. */
export function principalOf(d: Pick<Draft, "who" | "label">): Record<string, string> {
  const at = d.who.indexOf(":");
  const kind = d.who.slice(0, at), id = d.who.slice(at + 1);
  return kind === "group" ? { group: id, label: d.label } : { [kind]: id };
}

/** The request a draft makes, for its preview and for saving alike; null while something is missing. */
export function giveBody(d: Draft): Record<string, unknown> | null {
  if (!d.who || !d.app || !d.role || d.where === null) return null;
  return {
    principal: principalOf(d), app: d.app, role: d.role, ...(d.ticket.trim() ? { granted_via: d.ticket.trim() } : {}), ...whereBody(d.where),
    ...(d.ends ? { expires_at: endOfDay(d.ends) ?? d.ends } : {}), ...(d.review ? { review_due_at: endOfDay(d.review) ?? d.review } : {}),
  };
}

export const giveChange = (d: Draft): Change | null => {
  const body = giveBody(d);
  return body && { change: "give_access", body };
};

/* ═══════════════════ scopes ═══════════════════ */

/** A short, stable code from the words typed: what apps send, never shown as the name. */
export const typeCode = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+/, "").replace(/_+$/, "").slice(0, 63);
export const placeCode = (label: string): string => label.trim().replace(/[^A-Za-z0-9_. -]+/g, "").replace(/^[^A-Za-z0-9]+/, "").slice(0, 80).trim();

/** One place per line; "DE = Germany" gives the code apps send and the name people read. */
export function placesOf(text: string): { value: string; label: string }[] {
  return text.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const at = l.indexOf("=");
    const code = placeCode(at > 0 ? l.slice(0, at) : l);
    return { value: code, label: (at > 0 ? l.slice(at + 1) : l).trim() || code };
  });
}

/** What stops a list of places being added to a type. */
export function placeProblems(places: readonly { value: string; label: string }[], type: string, scopes: Pick<Scopes, "values">): string[] {
  if (!places.length) return ["Write at least one place, one per line."];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of places) {
    if (!p.value) out.push(`"${p.label}" needs a letter or a digit.`);
    else if (seen.has(p.value)) out.push(`${p.value} is on the list twice.`);
    else if (scopes.values.some((v) => v.type === type && v.value === p.value)) out.push(`${p.value} exists already.`);
    seen.add(p.value);
  }
  return out;
}

export const typeName = (scopes: Scopes | null, type: string): string => scopes?.types.find((t) => t.name === type)?.label || words(type);

/** The ids beneath a place, at any depth, itself left out. */
export function beneath(id: string, values: readonly ScopeValue[]): Set<string> {
  const out = new Set<string>();
  for (let wave = [id]; wave.length; ) {
    wave = values.filter((v) => v.parentId && wave.includes(v.parentId) && v.id !== id && !out.has(v.id)).map((v) => v.id);
    wave.forEach((x) => out.add(x));
  }
  return out;
}

/** The apps new access can be given in. */
export const openApps = (apps: readonly App[]): App[] => apps.filter((a) => !a.retired);
