/**
 * The agents an app declares inside itself (`/api/connect/apps/{ref}/subagents`): what is in force, what waits, the names its calls
 * carry, and asking for a new list. A list asked for is in force once it is approved, which is at once where one person is enough. Listing an agent gives it no rights.
 */
import { getJson, sendJson } from "./http";

/** One declared agent, as the service keeps it: a part that was not said is left out. */
export interface Declared {
  name: string;
  title?: string;
  purpose?: string;
  /** The declared agent that usually starts it. */
  parent?: string;
}
export interface WaitingList {
  /** "" for the app's first approval, which takes the list with it. */
  id: string;
  kind: "change" | "first";
  subagents: Declared[];
  asked_by: string;
  asked_at: string | null;
  reason: string;
  approvers: string[];
  /** This person asked for it, so they may take it back. */
  yours: boolean;
}
export interface DeclaredView {
  /** False when the app has no policy to hold a list; `why` says so. */
  holds: boolean;
  why: string;
  may: boolean;
  in_force: Declared[];
  /** What the list was when read: sent back with a change, so nobody writes over someone else's. */
  base: string;
  /** The list a change starts from: what is in force, or what waits for the app's first approval. */
  stored?: Declared[];
  waiting: WaitingList[];
  seen: { name: string; model_calls: number; tool_calls: number; refused: number; last_seen: string | null; /** Its figures are null: the reader can't see the app's runs. */ runs_hidden?: boolean }[];
  seen_days: number;
  /** What a change this person sends now would do: be in force at once, or wait for one of `approvers`. Null where none can be sent, or the app itself still waits. */
  if_sent?: { in_force: boolean; approvers: string[] } | null;
  last: { id: string; outcome: string; by: string; at: string | null; why: string } | null;
}

const at = (ref: string, change = "") => `/api/connect/apps/${encodeURIComponent(ref)}/subagents${change ? `/${encodeURIComponent(change)}` : ""}`;

export const readDeclared = (ref: string) => getJson<DeclaredView>(at(ref));
export const askDeclared = (ref: string, subagents: Declared[], base: string, reason: string) => sendJson<DeclaredView>("PUT", at(ref), { subagents, base, reason });
export const takeBackDeclared = (ref: string, change: string) => sendJson<DeclaredView>("DELETE", at(ref, change));

export const MOST = 50;
export const LONGEST = { name: 63, title: 80, purpose: 300 };
const RULE = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** An agent as it is sent: trimmed, empty parts left out. */
export function trimmed(a: Declared): Declared {
  const title = a.title?.trim();
  const purpose = a.purpose?.trim();
  return { name: a.name.trim(), ...(title ? { title } : {}), ...(purpose ? { purpose } : {}), ...(a.parent ? { parent: a.parent } : {}) };
}

/** What is wrong with a name in this list, or "". The service checks the same. */
export function nameProblem(name: string, others: Declared[]): string {
  if (!name.trim()) return "Give it a name.";
  if (!RULE.test(name.trim())) return "Use small letters, digits and hyphens, exactly as the app's calls send it.";
  if (others.some((o) => o.name === name.trim())) return "This name is in the list already.";
  return "";
}

/** The agents that may start `name`: every other one that is not under it already, so the list never loops. */
export function parentsFor(name: string, list: Declared[]): Declared[] {
  const above = new Map(list.map((a) => [a.name, a.parent]));
  const under = (n: string) => {
    const seen = new Set<string>();
    for (let up: string | undefined = n; up && !seen.has(up); up = above.get(up)) {
      if (up === name) return true;
      seen.add(up);
    }
    return false;
  };
  return list.filter((a) => a.name !== name && !(name && under(a.name)));
}

/** The list with `was` written as `now` (or `now` added when `was` is ""); who sat under the old name sits under the new one. */
export function put(list: Declared[], was: string, now: Declared): Declared[] {
  if (!was) return [...list, now];
  return list.map((a) => (a.name === was ? now : a.parent === was ? { ...a, parent: now.name } : a));
}

/** The list without `name`; who it usually started says nothing about its parent any more. */
export function without(list: Declared[], name: string): Declared[] {
  return list.filter((a) => a.name !== name).map((a) => (a.parent === name ? trimmed({ ...a, parent: undefined }) : a));
}

export interface ListChange {
  name: string;
  what: "added" | "removed" | "changed";
}
const same = (a: Declared, b: Declared) => a.title === b.title && a.purpose === b.purpose && a.parent === b.parent;

/** What moving from one list to another does, one line per agent. */
export function changesOf(from: Declared[], to: Declared[]): ListChange[] {
  const old = new Map(from.map((a) => [a.name, a]));
  const now = new Set(to.map((a) => a.name));
  return [
    ...to.flatMap((a): ListChange[] => {
      const b = old.get(a.name);
      return !b ? [{ name: a.name, what: "added" }] : same(a, b) ? [] : [{ name: a.name, what: "changed" }];
    }),
    ...from.filter((a) => !now.has(a.name)).map((a): ListChange => ({ name: a.name, what: "removed" })),
  ];
}
