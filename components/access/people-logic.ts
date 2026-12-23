/**
 * Users and access, as data: who can sign in or holds access (people and directory groups), what each holds and where,
 * who may approve, and the lines the page and its wizards say. Pure: the page reads the doors, this joins them.
 */
import type { App, Grant, Reviews, ScopeValue, User } from "@/lib/api/access-ui";

/** The app that is Saros itself (authz catalog `SAROS`): its roles are the console's roles. */
export const SAROS_APP = "saros";

/** Why a role of Saros itself is given everywhere (authz/admin.py `_saros_everywhere`); a machine never signs in, so it may have places. */
/** Where a role of this app applies before anyone chose: a Saros role held by a person or a group is always everywhere, so it is not asked. */
export const whereOf = (app: string, machine = false): "everywhere" | null => (app === SAROS_APP && !machine ? "everywhere" : null);
export const SAROS_EVERYWHERE_LINE = "Saros roles apply everywhere: someone limited to some places could not sign in. To limit by place, give a role of one of the apps.";

/** A person as `GET /api/iam/users` answers them: the sign-in register (team, hold, last seen, live sessions). */
export interface SignedIn {
  sub: string;
  email: string | null;
  name: string | null;
  team: string | null;
  team_from: string | null;
  disabled_at: string | null;
  last_seen: string | null;
  sessions: number | null;
}

/** One row of the page: a person (a Saros user) or a directory group that holds access. */
export interface AccessRow {
  key: string;
  kind: "user" | "group";
  /** The Saros user id (people), or the group's directory id (groups). Never shown. */
  id: string;
  name: string;
  email: string | null;
  /** The person's sign-in register entry, when they have signed in; none for a person added before their first sign-in, or a group. */
  signedIn: SignedIn | null;
  /** Live and waiting grants. */
  grants: Grant[];
  waiting: number;
  /** A review of one of their grants is due now. */
  reviewDue: boolean;
  /** The next review date still ahead, within the time the reviews list looks at. */
  reviewBy?: string | null;
  /** Flagged as a person: added beforehand and signed in for the first time since, or moved or left in the directory. */
  toCheck?: boolean;
  held: boolean;
  /** The earliest end of a live grant, ISO; null when none ends. */
  ends: string | null;
  /** The Saros user behind a person's row (none for a group). */
  user?: User;
}

const lower = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/**
 * The sign-in register entry of a Saros user. Matched by the sign-in subject the register keys on (the user's recorded
 * subject, IAP subject or Entra object id); failing that, by address. A user added before their first sign-in has
 * none, so no team, hold or sessions are offered for them until they sign in.
 */
export function signedInOf(u: Pick<User, "subject" | "googleSub" | "entraOid" | "email" | "id"> & Pick<Partial<User>, "invite">, people: readonly SignedIn[]): SignedIn | null {
  // Added and not arrived: whoever signed in with the same address is somebody else, and must not lend them a team, a hold or sessions.
  if (u.invite) return null;
  const subs = [u.subject, u.googleSub, u.entraOid, `user:${u.id}`].filter((s): s is string => Boolean(s));
  const bySub = people.find((p) => subs.includes(p.sub));
  if (bySub) return bySub;
  const mail = lower(u.email);
  return mail ? (people.find((p) => lower(p.email) === mail) ?? null) : null;
}

/** Whether a grant ends (expires) before `now`. */
const live = (g: Grant, now: number) => g.state !== "revoked" && !g.revokedAt && g.state !== "expired" && !(g.expiresAt && Date.parse(g.expiresAt) <= now);

/** What the reviews list says of these grants: due now (its date passed, or it is flagged), or the next date still ahead. */
export function reviewOf(grants: readonly Grant[], reviews: Reviews | null, now: number): { reviewDue: boolean; reviewBy: string | null } {
  const flagged = new Set((reviews?.flagged ?? []).map((g) => g.id)), listed = new Set((reviews?.due ?? []).map((g) => g.id));
  const dated = grants.filter((g) => listed.has(g.id));
  const ahead = dated.map((g) => g.reviewDueAt).filter((d): d is string => d !== null && Date.parse(d) > now).sort();
  return { reviewDue: grants.some((g) => flagged.has(g.id)) || dated.length > ahead.length, reviewBy: ahead[0] ?? null };
}

/** The rows: every Saros user, then every directory group that holds a live or waiting grant. */
export function accessRows(users: readonly User[], people: readonly SignedIn[], grants: readonly Grant[], reviews: Reviews | null, now: number): AccessRow[] {
  const held = (g: Grant[]) => g.filter((x) => live(x, now));
  const ends = (g: Grant[]) => g.filter((x) => x.state !== "pending" && x.expiresAt).map((x) => x.expiresAt as string).sort()[0] ?? null;
  const rows: AccessRow[] = users.map((u) => {
    const mine = held(grants.filter((g) => g.principal.kind === "user" && g.principal.id === u.id));
    const s = signedInOf(u, people);
    return {
      key: `user:${u.id}`,
      kind: "user",
      id: u.id,
      name: u.name || u.email || "Unnamed person",
      email: u.email,
      signedIn: s,
      grants: mine,
      waiting: mine.filter((g) => g.state === "pending").length,
      ...reviewOf(mine, reviews, now),
      toCheck: u.reviewFlag === true,
      // Held out (signed out everywhere, let back in from here); an account disabled in the access data is its own state (Enable).
      held: u.held === true || Boolean(s?.disabled_at),
      ends: ends(mine),
      user: u,
    };
  });
  const groups = new Map<string, Grant[]>();
  for (const g of grants) if (g.principal.kind === "group" && live(g, now)) groups.set(g.principal.id, [...(groups.get(g.principal.id) ?? []), g]);
  for (const [id, gs] of groups)
    rows.push({
      key: `group:${id}`,
      kind: "group",
      id,
      name: gs.find((g) => g.principal.label && g.principal.label !== id)?.principal.label || "Directory group",
      email: null,
      signedIn: null,
      grants: gs,
      waiting: gs.filter((g) => g.state === "pending").length,
      ...reviewOf(gs, reviews, now),
      held: false,
      ends: ends(gs),
    });
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

/** When someone signed in and was turned away, while they still hold no Saros role everywhere; null otherwise. */
export function turnedAwayAt(r: Pick<AccessRow, "grants" | "held" | "user">): string | null {
  if (r.held || r.user?.state === "disabled") return null;
  return r.grants.some((g) => g.app === SAROS_APP && g.state !== "pending" && g.global) ? null : (r.user?.turnedAwayAt ?? null);
}

export type RowFilter = "all" | "waiting" | "review" | "held" | "none";

export const ROW_FILTERS: { value: RowFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "waiting", label: "Waiting for approval" },
  { value: "review", label: "To review" },
  { value: "held", label: "Held out" },
  { value: "none", label: "No access" },
];

export function filterRows(rows: readonly AccessRow[], f: RowFilter, query: string): AccessRow[] {
  const q = lower(query);
  return rows.filter((r) => {
    if (f === "waiting" && !r.waiting) return false;
    if (f === "review" && !r.reviewDue && !r.reviewBy && !r.toCheck) return false;
    if (f === "held" && !r.held && r.user?.state !== "disabled") return false; // a disabled account is kept out as well
    if (f === "none" && r.grants.length) return false;
    if (!q) return true;
    const hay = [r.name, r.email, r.signedIn?.team, ...r.grants.map((g) => `${g.app} ${g.role}`)].map(lower).join(" ");
    return q.split(/\s+/).every((w) => hay.includes(w));
  });
}

/** A role or app id in words: `platform_admin` reads "Platform admin". */
export function words(id: string): string {
  const s = id.replace(/[_\-.:]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : id;
}

/** An app's name as people read it. */
export function appName(app: string, apps: readonly App[] | null): string {
  const a = apps?.find((x) => x.name === app);
  return a?.label || (app === SAROS_APP ? "Saros" : words(app));
}

/** A role's name as people read it: its label, else its id in words. */
export function roleName(app: string, role: string, apps: readonly App[] | null): string {
  const r = apps?.find((x) => x.name === app)?.roles?.find((x) => x.name === role);
  return r?.label || words(role);
}

/** What a role may do, as the app's actions say it. */
export function mayText(app: Pick<App, "actions">, role: { actions: readonly string[] }): string {
  // Each action's own words without their closing full stop; a list whose items hold commas is split by semicolons.
  const said = role.actions.map((a) => (app.actions?.find((x) => x.name === a)?.means || words(a)).trim().replace(/\.$/, ""));
  return said.length ? said.join(said.some((x) => x.includes(",")) ? "; " : ", ") : "Nothing yet";
}

/** Whom each of Saros's own roles is for, in one line. What each may do is behind "Details". */
const FOR: Record<string, string> = {
  platform_admin: "For the people who run Saros and decide who has access",
  governance_admin: "For the people who approve and manage access and settings",
  operator: "For teams that add and run their own apps",
  auditor: "For people who read and change nothing",
};

/** One short line for a role: whom it is for, or the first things an app's own role may do. */
export function roleLine(app: Pick<App, "name" | "actions">, role: { name: string; actions: readonly string[] }): string {
  const known = app.name === SAROS_APP ? FOR[role.name] : undefined;
  if (known) return known;
  const more = role.actions.length - 2;
  return `May: ${mayText(app, { actions: role.actions.slice(0, 2) })}${more > 0 ? `, and ${more} more` : ""}`;
}

/** The directory's attributes on a person (`attributes.entra`), in plain words: "Department: Claims"; ids and empty values left out. */
export function directoryAttributes(entra: Record<string, unknown> | null): string[] {
  if (!entra) return [];
  return Object.entries(entra)
    .filter(([k, v]) => v !== null && v !== undefined && v !== "" && typeof v !== "object" && !/(^|_)(id|oid|tid|sub|guid)$/i.test(k))
    .map(([k, v]) => `${words(k)}: ${String(v)}`);
}

/** A break-glass grant's one line (its reason; its end is the grant's own); "" for any other grant. */
export function breakGlassLine(g: Pick<Grant, "ticket" | "breakGlassReason">): string {
  return g.ticket === "break_glass" ? `Break-glass: ${g.breakGlassReason || "no reason recorded"}` : "";
}

/** "Saros: Platform admin". */
export const accessText = (g: Pick<Grant, "app" | "role">, apps: readonly App[] | null): string => `${appName(g.app, apps)}: ${roleName(g.app, g.role, apps)}`;

/** Where a grant applies: "Everywhere", or its scope values by their labels. */
export function appliesTo(g: Pick<Grant, "global" | "scopes">): string {
  if (g.global || !g.scopes.length) return "Everywhere";
  return g.scopes.map((s: ScopeValue) => s.label || s.value).join(", ");
}

const APPROVES = ["iam", "approve", "view"];

/**
 * Who may approve an access change now, never a machine, the asker left out, and whoever the access is for. Making somebody a platform admin
 * (`platform_admin`, what nearly every access change that waits does) takes a platform admin itself: rights put together from other roles do not
 * do. Any other (`any`) takes people and groups whose live Saros roles let them change access (`iam`), approve, and open Saros (`view`: without it
 * the console shuts them out), read from the roles as they are. Null when either list is unread.
 */
export function approvers(apps: readonly App[] | null, grants: readonly Grant[] | null, me: { userId?: string | null; email?: string | null }, forUser: string | null = null, takes: "platform_admin" | "any" = "platform_admin"): string[] | null {
  if (!apps || !grants) return null;
  const saros = apps.find((a) => a.name === SAROS_APP);
  if (!saros?.roles) return null;
  const may = new Map(saros.roles.map((r) => [r.name, r.actions]));
  const live = grants.filter((g) => g.app === SAROS_APP && g.principal.kind !== "machine" && g.state !== "pending" && !g.revokedAt);
  const held = new Map<string, Set<string>>();
  for (const g of live.filter((x) => x.global)) {
    const key = `${g.principal.kind}:${g.principal.id}`;
    held.set(key, new Set([...(held.get(key) ?? []), ...(may.get(g.role) ?? [])]));
  }
  const names = live
    .filter((g) => (takes === "platform_admin" ? g.role === "platform_admin" : APPROVES.every((a) => held.get(`${g.principal.kind}:${g.principal.id}`)?.has(a))))
    .filter((g) => !(g.principal.kind === "user" && me.userId && g.principal.id === me.userId))
    .filter((g) => !(forUser && g.principal.kind === "user" && g.principal.id === forUser))
    .filter((g) => !(me.email && lower(g.principal.label) === lower(me.email)))
    .map((g) => g.principal.label)
    .filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}

/** What a later or an earlier end of an access does. It waits only where it keeps a platform admin, a role of Saros, and not where a platform admin decides alone. */
export function waitsForAdmins(app: string, two: boolean | null, platformAdmin: boolean): string {
  if (app !== SAROS_APP || (two === false && platformAdmin)) return "It applies at once.";
  return `It applies at once, unless it keeps someone a platform admin for longer: that ${two === null ? "may wait" : "waits"} for another platform admin.`;
}

/** Said before the only admin appoints the second: nobody could approve it, so it applies at once, and the audit trail says so. */
export const ONLY_ADMIN_LINE = "You are the only admin, so this applies at once. The audit trail records that nobody approved it. From then on, making someone a platform admin takes a second platform admin.";

/** The same where second-person approval is off: no second admin follows. */
export const ONLY_ADMIN_ALONE_LINE = "You are the only admin, so this applies at once. The audit trail records that nobody approved it.";

/** Who may approve an access change: their names, null when it could not be read, or `self`: one person decides here, and the asker may. */
export type Approvers = string[] | "self" | null;

/** Said on the last step, before an access change is sent. */
export function beforeLine(who: Approvers): string {
  if (who === "self") return "It waits in Approvals. You can approve it yourself, unless it gives you access.";
  if (who === null) return "Another platform admin approves it before it applies.";
  return who.length ? `Another platform admin approves it before it applies: ${who.join(", ")}.` : "Another platform admin approves it before it applies, and there is none yet.";
}

/** What a sent access change says, from what the service answered and who may approve it. */
export function sentLine(pending: boolean, who: Approvers, takes: "platform_admin" | "any" = "platform_admin"): string {
  const other = takes === "any" ? "another admin" : "another platform admin";
  if (!pending) return "Done: the access is in place now.";
  if (who === "self") return "Waiting for approval: open Approvals to approve it yourself. Nothing changes until then.";
  if (who === null) return `Waiting for ${other} to approve it. Nothing changes until then.`;
  if (!who.length) return `Waiting for ${other}, but there is none yet: give a second person the platform admin role first.`;
  return `Waiting for ${other}: ${who.join(", ")}. Nothing changes until one of them approves.`;
}

/** Whether what a change said is that it still waits (`sentLine`), so a page keeps it in view instead of showing it once. */
export const stillWaits = (text: string): boolean => /\bWaiting for (another|approval)\b/.test(text);

/** Who may approve the change just sent, as the service's own answer lists them (`approvers: {you, names}`). Null when it did not say. */
export function saidApprovers(body: unknown): Approvers {
  const said = (body as { approvers?: { you?: unknown; names?: unknown } } | null)?.approvers;
  if (!said || typeof said !== "object") return null;
  if (said.you === true) return "self";
  return Array.isArray(said.names) ? said.names.filter((n): n is string => typeof n === "string") : null;
}

/** What an access change says once it is made: saved, or waiting and for whom, as the service answered it. `did` ends in "sent.". */
export const outcomeLine = (did: string, waits: boolean, body: unknown): string => (waits ? `${did} ${sentLine(true, saidApprovers(body), "any")}` : did.replace(/\bsent\.$/, "saved."));

/** Said on the last step of giving access, from what the service answered about it. */
export function giveLine(effect: { atOnce?: boolean; onlyAdmin?: boolean } | null, who: Approvers): string {
  if (effect?.onlyAdmin) return who === "self" ? ONLY_ADMIN_ALONE_LINE : ONLY_ADMIN_LINE;
  return effect?.atOnce ? "It applies at once." : beforeLine(who);
}

/** Groups can be given access only where Saros knows the asker's groups (signed in with Entra directly). */
export const groupsOffered = (via: string | null | undefined): boolean => via === "oidc";

/** Add people asks only what the deployment's sign-in needs: in Entra mode an object id; under Google sign-in nobody is added ahead. */
export const addPeopleOffered = (via: string | null | undefined): boolean => via === "oidc";

/** The line in place of Add people where it is not offered. */
export const FIRST_SIGN_IN_LINE = "People appear here after they first sign in.";

/** The teams in use, for the team picker: every team the sign-in register names, sorted, once. */
export function teamsOf(people: readonly SignedIn[]): string[] {
  return [...new Set(people.map((p) => (p.team ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/** The words for when a person last signed in. */
export function lastSeenText(iso: string | null | undefined): string {
  if (!iso) return "Not signed in yet";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "Not signed in yet";
  return `Last signed in ${new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;
}

/* ═══════════════════ signing out: their API keys ═══════════════════ */

/** An API key of the person's, as the sign-out answer names it (`live_keys`, `revoked_keys`). */
export interface PersonKey {
  id: string;
  name: string;
  prefix: string;
  /** The agent it acts only as; null when it is not bound to one. */
  agent: string | null;
}

/** A list of keys from the answer; null when the field is absent, not a list, or holds an entry that is not a key (never read as none). */
function keysIn(x: unknown): PersonKey[] | null {
  if (!Array.isArray(x)) return null;
  const out: PersonKey[] = [];
  for (const k of x) {
    if (!k || typeof k !== "object") return null;
    const o = k as Record<string, unknown>;
    if (typeof o.id !== "string" || !o.id) return null;
    out.push({ id: o.id, name: typeof o.name === "string" && o.name ? o.name : o.id, prefix: typeof o.prefix === "string" ? o.prefix : "", agent: typeof o.agent === "string" && o.agent ? o.agent : null });
  }
  return out;
}

/**
 * What signing a person out answered about their API keys (`DELETE /api/iam/users`): the keys it revoked and the keys that
 * still work. Either is null when the answer did not list it: unknown, never empty.
 */
export function keysAfterSignOut(answer: unknown): { revoked: PersonKey[] | null; stillWork: PersonKey[] | null } {
  const o = answer && typeof answer === "object" ? (answer as Record<string, unknown>) : {};
  return { revoked: keysIn(o.revoked_keys), stillWork: keysIn(o.live_keys) };
}

/** A key in a line: "build bot (sk_ab12…)". */
export const keyText = (k: PersonKey): string => (k.prefix ? `${k.name} (${k.prefix}…)` : k.name);

/** The one line a sign-out ends with: done, what it revoked when asked, and how many keys still work (or that it is not known). */
export function signOutLine(who: string, askedRevoke: boolean, keys: { revoked: PersonKey[] | null; stillWork: PersonKey[] | null }): string {
  const parts = [`${who} is signed out everywhere and held out until let back in.`];
  if (keys.revoked === null) {
    if (askedRevoke) parts.push("Which keys were revoked is not known: the answer did not list them.");
  } else if (keys.revoked.length) parts.push(`Revoked: ${keys.revoked.map(keyText).join(", ")}.`);
  if (keys.stillWork === null) parts.push("Which of their API keys still work is not known: the answer did not list them.");
  else if (!keys.stillWork.length) parts.push("No API key of theirs still works.");
  else parts.push(keys.stillWork.length === 1 ? "One API key of theirs still works." : `${keys.stillWork.length} API keys of theirs still work.`);
  return parts.join(" ");
}

/** The keys after some that still worked were revoked one by one (`ids`, each revoke answered): they move from still working to revoked. */
export function withRevoked(keys: { revoked: PersonKey[] | null; stillWork: PersonKey[] | null }, ids: readonly string[]): { revoked: PersonKey[] | null; stillWork: PersonKey[] | null } {
  if (!ids.length || keys.stillWork === null) return keys;
  const gone = keys.stillWork.filter((k) => ids.includes(k.id));
  return { revoked: [...(keys.revoked ?? []), ...gone], stillWork: keys.stillWork.filter((k) => !ids.includes(k.id)) };
}

/* ═══════════════════ a person's activity ═══════════════════ */

/** An audit event as `GET /api/iam/users` answers it (`events`, the newest rows of the audit trail). */
export interface TrailEvent {
  id: number;
  at: string;
  /** sign_in, disabled (held out), enabled (let back), denied, forbidden, action_failed, action. */
  kind: string;
  /** Who acted; for a hold or a let-back, the person held out or let back. */
  sub: string | null;
  email: string | null;
  detail: unknown;
}

/** How the audit trail names a person: their sign-in subjects, their address, their Saros user id, and their grants' ids. */
export interface Named {
  subs: string[];
  email: string | null;
  userId: string | null;
  /** Their grants' ids: a grant changed, reviewed or approved names only the grant (`detail.grant`). */
  grantIds?: readonly string[];
}

const field = (o: unknown, k: string): unknown => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined);

/**
 * Whether an event names the person: they acted (subject or address), they were held out or let back, or a change was
 * made to them (a grant made to them or taken back, their user record changed: `detail.user_id`, `principal.user`; one of
 * their grants changed, reviewed or approved: `detail.grant`).
 */
export function namesPerson(e: TrailEvent, p: Named): boolean {
  const subs = p.subs.filter(Boolean);
  const mail = lower(p.email);
  if (e.sub && subs.includes(e.sub)) return true;
  if (mail && lower(e.email) === mail) return true;
  const d = e.detail;
  const actor = field(d, "actor");
  if (typeof actor === "string" && actor && (subs.includes(actor) || (mail && lower(actor) === mail))) return true;
  const grant = field(d, "grant");
  if (typeof grant === "string" && grant && p.grantIds?.includes(grant)) return true;
  if (!p.userId) return false;
  const ids = [field(d, "user_id"), field(field(d, "principal"), "user"), field(field(field(d, "after"), "principal"), "user")];
  return ids.some((x) => x === p.userId);
}

export type Activity = { state: "reading" } | { state: "error"; text: string } | { state: "ok"; total: number; mine: TrailEvent[] };

/**
 * The person's activity from the users door's answer: reading, a failure (the read failed, the trail's store was not
 * reachable, or the answer carried no events list), or the events among the newest that name them.
 */
export function activityOf(read: { answer: unknown } | { error: string } | null, p: Named): Activity {
  if (!read) return { state: "reading" };
  if ("error" in read) return { state: "error", text: `The audit trail could not be read: ${read.error}` };
  if (field(read.answer, "store") === "db unreachable") return { state: "error", text: "The audit trail could not be read: its store is not reachable." };
  const events = field(read.answer, "events");
  if (!Array.isArray(events)) return { state: "error", text: "The audit trail could not be read: the answer carried no events." };
  return { state: "ok", total: events.length, mine: (events as TrailEvent[]).filter((e) => e && typeof e === "object" && namesPerson(e, p)) };
}

/** The line over the list: how many of the newest events name them, or that none does (only after a read that answered). */
export function activityLine(a: Extract<Activity, { state: "ok" }>): string {
  if (!a.total) return "The audit trail holds no events yet.";
  if (!a.mine.length) return `None of the latest ${a.total} audit events names them.`;
  return `${a.mine.length} of the latest ${a.total} audit events ${a.mine.length === 1 ? "names" : "name"} them.`;
}

const KIND_WORD: Record<string, string> = {
  sign_in: "Signed in",
  disabled: "Held out",
  enabled: "Let back in",
  denied: "Refused",
  forbidden: "Refused",
  action_failed: "Failed",
  action: "Change",
};

/** An event's kind in a word, and its tone. */
export function eventKind(kind: string): { word: string; tone: "ok" | "err" | "warn" | "neutral" } {
  const tone = kind === "sign_in" || kind === "enabled" ? "ok" : kind === "disabled" || kind === "denied" || kind === "forbidden" || kind === "action_failed" ? "err" : "neutral";
  return { word: KIND_WORD[kind] ?? words(kind), tone };
}

/** What an event says, in one line: the recorded action and who acted ("grant made, by ana@example.com"). */
export function eventText(e: TrailEvent): string {
  const action = field(e.detail, "action");
  const actor = field(e.detail, "actor");
  const said = typeof action === "string" && action ? action : eventKind(e.kind).word;
  const what = said ? said.charAt(0).toUpperCase() + said.slice(1) : said;
  // A grant the deployment's role map seeded is recorded as acted by "env-seed": it reads as the role map.
  const by = actor === "env-seed" ? "the role map" : actor;
  return typeof by === "string" && by ? `${what}, by ${by}` : what;
}

/** Why a person is flagged, and what clears it. Saros flags on both, and does not keep which one it was. */
export const TO_CHECK_LINE = "Someone added beforehand has signed in for the first time, or this person moved or left in the directory. Check it is who you meant and their access fits, then choose Mark as reviewed.";
