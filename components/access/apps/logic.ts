/** The Apps page as data: names, what an app belongs to, who has access. Pure, so it is tested on its own. */
import type { App, Grant } from "@/lib/api/access-ui";
import type { ListedApp, Registered } from "@/lib/api/access-apps";
import { keptFromMachines } from "./machine-limit";
import { appliesTo, roleName } from "../people-logic";
import { isBreakGlassGrant, isEnvSeedGrant, seedShort } from "../logic";

export type AppsView = "apps" | "without";
export const APP_NAME_RULE = /^[a-z][a-z0-9-]{1,62}$/;

/** The name an app's code uses, from the words typed: "Claims helper" reads claims-helper. */
export const codeName = (label: string): string => label.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+/, "").slice(0, 63).replace(/-+$/, "");

/** What an app is, in one line. */
export function belongsText(a: Pick<ListedApp, "belongsTo" | "builtIn">): string {
  if (a.builtIn) return "This console";
  if (a.belongsTo === "hidden") return "An agent or app you cannot open";
  if (!a.belongsTo) return "Not a registered agent or app";
  return `${a.belongsTo.kind}: ${a.belongsTo.name}${a.belongsTo.retired ? " (retired)" : ""}`;
}

export function findApps(list: readonly ListedApp[], query: string): ListedApp[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((a) => {
    const hay = `${a.label} ${a.name} ${belongsText(a)}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Whether two names are the same app's to a reader: case, spaces and dashes do not tell them apart. */
const bare = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
export function sameNamed(names: readonly string[], free: readonly Registered[]): Registered | null {
  const mine = new Set(names.map(bare).filter(Boolean));
  return free.find((w) => mine.has(bare(w.id)) || mine.has(bare(w.name))) ?? null;
}

/** "3 people, 1 group", or that nobody has access; null when it may not be read. */
export function holdersText(h: ListedApp["holders"]): string | null {
  if (!h) return null;
  const said = ([[h.people, "person", "people"], [h.groups, "group", "groups"], [h.machines, "machine", "machines"]] as const)
    .filter(([n]) => n > 0).map(([n, one, many]) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`);
  return said.length ? said.join(", ") : "Nobody yet";
}

export type HolderKind = "user" | "group" | "machine";
export const KINDS: { kind: HolderKind; title: string; empty: string }[] = [
  { kind: "user", title: "People", empty: "No person has been given access by name." },
  { kind: "group", title: "Groups", empty: "No group has access." },
  { kind: "machine", title: "Machines", empty: "No key, service or agent has access." },
];

const MACHINE: Record<string, string> = { api_key: "API key", service: "Service", agent: "Agent", application: "App", sso_client: "Sign-in client" };

export interface HeldAccess {
  id: string;
  role: string;
  where: string;
  everywhere: boolean;
  until: string | null;
  waiting: boolean;
  /** Where it came from: a ticket, or Google Cloud, or the deployment. */
  source: string;
  /** What a machine never gets from this role, and whether anything is left of it. */
  kept: { never: string[]; rest: boolean } | null;
}
export interface AppHolder {
  key: string;
  kind: HolderKind;
  name: string;
  /** What a machine is. */
  sort: string | null;
  /** Why a person can do nothing with it now: disabled, or held out of Saros. */
  out: string | null;
  access: HeldAccess[];
}

/** Everyone who has access to one app, or is about to, each once, with every access they hold. */
export function holdersOf(grants: readonly Grant[], apps: readonly App[] | null): AppHolder[] {
  const by = new Map<string, AppHolder>();
  for (const g of grants) {
    const kind: HolderKind = g.principal.kind === "group" ? "group" : g.principal.kind === "machine" ? "machine" : "user";
    const key = `${kind}:${g.principal.id}`;
    const [first, ...rest] = g.principal.label.split(" ");
    const sort = kind === "machine" ? (MACHINE[first] ?? null) : null;
    const h = by.get(key) ?? { key, kind, name: sort && rest.length ? rest.join(" ") : g.principal.label, sort, out: g.principal.out ?? null, access: [] };
    h.access.push({
      id: g.id, role: roleName(g.app, g.role, apps), where: appliesTo(g), everywhere: g.global || !g.scopes.length, until: g.expiresAt, waiting: g.state === "pending",
      kept: kind === "machine" ? keptFromMachines(apps?.find((x) => x.name === g.app), apps?.find((x) => x.name === g.app)?.roles?.find((r) => r.name === g.role)) : null,
      source: isEnvSeedGrant(g.ticket) ? `Given ${seedShort(g.ticket)}` : isBreakGlassGrant(g.ticket) ? "Emergency access" : g.ticket ? `Ticket ${g.ticket}` : "",
    });
    by.set(key, h);
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}

/* ═══════════════════ roles and actions ═══════════════════ */

/** A role's or an action's name in code, from the words typed: "Case reviewer" reads case_reviewer. */
export const partCode = (label: string): string => label.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+/, "").slice(0, 63).replace(/_+$/, "");
export const ROLE_NAME_RULE = /^[a-z][a-z0-9_-]{0,62}$/;
export const ACTION_NAME_RULE = /^[a-z][a-z0-9_.:-]{0,62}$/;

/** How many hold each role now, each person, group and machine counted once a role; those that only wait, and people who can do nothing now, are left out. */
export function holdersByRole(grants: readonly Grant[]): Map<string, { people: number; groups: number; machines: number }> {
  const seen = new Map<string, Set<string>>();
  for (const g of grants) {
    if (g.state === "pending" || g.principal.out) continue;
    const kind = g.principal.kind === "group" ? "group" : g.principal.kind === "machine" ? "machine" : "user";
    seen.set(g.role, (seen.get(g.role) ?? new Set()).add(`${kind}:${g.principal.id}`));
  }
  const n = (s: Set<string>, kind: string) => [...s].filter((k) => k.startsWith(`${kind}:`)).length;
  return new Map([...seen].map(([role, s]) => [role, { people: n(s, "user"), groups: n(s, "group"), machines: n(s, "machine") }]));
}

/** The roles that hold an action, by the names people see. */
export const rolesHolding = (app: Pick<App, "roles">, action: string): string[] => (app.roles ?? []).filter((r) => r.actions.includes(action)).map((r) => r.label || r.name);

/** Whether a name people see is taken by another role of the app. */
export const roleTaken = (app: Pick<App, "roles">, label: string, but = ""): boolean => (app.roles ?? []).some((r) => r.name !== but && (r.label || r.name).trim().toLowerCase() === label.trim().toLowerCase());
