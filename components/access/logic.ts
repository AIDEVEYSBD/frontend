/**
 * The arithmetic behind the access screens, kept apart from React so it is tested on its own:
 * a grant's standing on a given day, the scopes tree from the flat list the service answers,
 * and the checks a grant form makes before it asks the service.
 */
import type { Grant, ScopeValue, User } from "@/lib/api/access-ui";

const DAY = 86_400_000;

/** How close an expiry or a review date must be to be called out. */
export const SOON_DAYS = 14;

export type GrantState = "pending" | "revoked" | "expired" | "review overdue" | "flagged" | "expiring" | "review soon" | "active";

/** A grant stored as `pending` decides nothing until a second person approves it (contract 16 section 7.1). */
export const WAITING_LINE = "Waiting for a second person";
/** Where a pending grant's request is answered: the approvals inbox ("Go to page" in its modal, never navigation). */
export const APPROVALS_HREF = "/approvals";
/** What a write that answered 202 `{request_id}` did: nothing yet. */
export const SENT_LINE = "Sent for a second person's approval";
export const sentText = (requestId: string): string => `${SENT_LINE} (request ${requestId}); nothing changes until then.`;

function at(iso: string | null): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

type GrantDates = Pick<Grant, "revokedAt" | "expiresAt" | "reviewDueAt" | "reviewFlag"> & { state?: string | null };

/** A grant's standing at `now`: the most pressing thing about it wins. The service's own `state` is taken when it says revoked or expired. */
export function grantState(g: GrantDates, now: number): GrantState {
  if (g.state === "pending") return "pending";
  if (g.revokedAt || g.state === "revoked") return "revoked";
  const exp = at(g.expiresAt);
  if ((exp !== null && exp <= now) || g.state === "expired") return "expired";
  const rev = at(g.reviewDueAt);
  if (rev !== null && rev <= now) return "review overdue";
  if (g.reviewFlag) return "flagged";
  if (exp !== null && exp - now <= SOON_DAYS * DAY) return "expiring";
  if (rev !== null && rev - now <= SOON_DAYS * DAY) return "review soon";
  return "active";
}

export const STATE_TONE: Record<GrantState, "err" | "warn" | "ok" | "neutral"> = {
  pending: "warn",
  revoked: "neutral",
  expired: "neutral",
  "review overdue": "err",
  flagged: "warn",
  expiring: "warn",
  "review soon": "warn",
  active: "ok",
};

/** Whether the grant still lets its holder act at `now`. */
export const grantLive = (g: GrantDates, now: number): boolean => {
  const s = grantState(g, now);
  return s !== "revoked" && s !== "expired" && s !== "pending";
};

/* ═══════════════════ scopes ═══════════════════ */

/**
 * The forest's roots grouped by scope type, every known type included: a type with no value yet is a group with no
 * nodes (the tree says "no values yet" under it), so a new type shows in the tree as soon as it shows in the grid.
 */
export function typeGroups(types: readonly string[], roots: readonly ScopeNode[]): [string, ScopeNode[]][] {
  const m = new Map<string, ScopeNode[]>(types.map((t) => [t, []]));
  for (const r of roots) m.set(r.value.type, [...(m.get(r.value.type) ?? []), r]);
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/**
 * The line under a type whose values all sit under a parent of another type (a division under its business area): they are
 * drawn there, so the type's own group names them instead of saying it has none.
 */
export function nestedLine(type: string, values: readonly ScopeValue[]): string {
  const byId = new Map(values.map((v) => [v.id, v]));
  const nested = values.filter((v) => v.type === type && v.parentId && byId.get(v.parentId)?.type !== type);
  if (!nested.length) return "no values yet";
  return `under their parent: ${nested.map((v) => `${v.label ?? v.value} (under ${byId.get(v.parentId as string)?.ref ?? "?"})`).join(", ")}`;
}

export interface ScopeNode {
  value: ScopeValue;
  children: ScopeNode[];
  depth: number;
}

/**
 * The scope values as trees, roots first, siblings by value. A value whose parent is not in the list, or whose
 * parents loop back on themselves, is drawn as a root and named in `broken`, so a fault in the data shows rather
 * than hiding the value.
 */
export function scopeForest(values: readonly ScopeValue[]): { roots: ScopeNode[]; broken: string[] } {
  const byId = new Map(values.map((v) => [v.id, v]));
  const broken: string[] = [];
  const loops = (v: ScopeValue): boolean => {
    const seen = new Set<string>([v.id]);
    let p = v.parentId;
    while (p) {
      if (seen.has(p)) return true;
      seen.add(p);
      p = byId.get(p)?.parentId ?? null;
    }
    return false;
  };
  const rootish = (v: ScopeValue): boolean => {
    if (!v.parentId) return true;
    if (!byId.has(v.parentId) || loops(v)) {
      broken.push(v.id);
      return true;
    }
    return false;
  };
  const kids = new Map<string, ScopeValue[]>();
  const roots: ScopeValue[] = [];
  for (const v of values) {
    if (rootish(v)) roots.push(v);
    else kids.set(v.parentId as string, [...(kids.get(v.parentId as string) ?? []), v]);
  }
  const order = (a: ScopeValue, b: ScopeValue) => a.type.localeCompare(b.type) || a.value.localeCompare(b.value);
  const build = (v: ScopeValue, depth: number, path: Set<string>): ScopeNode => ({
    value: v,
    depth,
    children: (kids.get(v.id) ?? []).filter((c) => !path.has(c.id)).sort(order).map((c) => build(c, depth + 1, new Set([...path, c.id]))),
  });
  return { roots: roots.sort(order).map((v) => build(v, 0, new Set([v.id]))), broken };
}

/** The scope's path from its root, as values: ["EU", "DE"]. Stops at a missing parent or a loop. */
export function scopePath(id: string, values: readonly ScopeValue[]): string[] {
  const byId = new Map(values.map((v) => [v.id, v]));
  const out: string[] = [];
  const seen = new Set<string>();
  let cur = byId.get(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.unshift(cur.label ?? cur.value);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return out;
}

/** The tree flattened in drawing order, each node with its depth. */
export function flatten(nodes: readonly ScopeNode[]): ScopeNode[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children)]);
}

/* ═══════════════════ the grant form ═══════════════════ */

export interface GrantForm {
  principalId: string;
  app: string;
  role: string;
  expiresAt: string;
  reviewDueAt: string;
  ticket: string;
}

/** What stops the form being sent, in plain words; empty when it may be sent. The service checks again. */
export function grantProblems(f: GrantForm, now: number): string[] {
  const out: string[] = [];
  if (!f.principalId) out.push("Choose who the grant is for.");
  if (!f.app) out.push("Choose the app.");
  if (!f.role) out.push("Choose the role.");
  // A bare day means the end of that day, as it is sent.
  const parse = (d: string) => (d ? Date.parse(endOfDay(d) ?? d) : null);
  const exp = parse(f.expiresAt);
  const rev = parse(f.reviewDueAt);
  if (exp !== null && (Number.isNaN(exp) || exp <= now)) out.push("The expiry must be a date in the future.");
  if (rev !== null && (Number.isNaN(rev) || rev <= now)) out.push("The review date must be in the future.");
  if (!f.ticket.trim()) out.push("Give the ticket that asked for this grant.");
  else if (f.ticket.length > 120) out.push("The ticket reference is too long.");
  return out;
}

/** A date field's value (yyyy-mm-dd) as the end of that day in UTC, the way the service is sent it; null when empty. */
export function endOfDay(day: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return `${day}T23:59:59Z`;
}

/** A short date for a table: "12 Jan 2027"; "—" when unknown. */
export function day(iso: string | null): string {
  const t = at(iso);
  if (t === null) return "—";
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** The ticket IAP_ROLE_MAP grants carry: the service refuses to revoke or end them (409 `env_seed`). */
export const ENV_SEED = "env-seed";

/** The ticket Google Cloud IAM's grants carry (ROLE_SOURCE=iam): the service refuses to revoke or end them too (409 `gcp_iam`). */
export const IAM_SEED = "gcp-iam";

/** A grant a seed made (IAP_ROLE_MAP or Google Cloud IAM): ending it means changing its source, not the console. */
export const isEnvSeedGrant = (ticket: unknown): boolean => ticket === ENV_SEED || ticket === IAM_SEED;

/** A grant taken through break-glass (contract 16 section 11.13): an ordinary grant with a reason and a short expiry. */
export const BREAK_GLASS = "break_glass";
export const isBreakGlassGrant = (ticket: unknown): boolean => ticket === BREAK_GLASS;

/** The one line shown on a Revoke the service would refuse for an env-seed grant. */
export const ENV_SEED_LINE = "Comes from IAP_ROLE_MAP (env-seed): to end it, change the map or hold the person out.";

/** The same for a grant from Google Cloud IAM. */
export const IAM_SEED_LINE = "Comes from Google Cloud IAM (gcp-iam): to end it, remove the binding in Google Cloud or hold the person out.";

/** The line for a seeded grant, by its ticket. */
export const seedLine = (ticket: unknown): string => (ticket === IAM_SEED ? IAM_SEED_LINE : ENV_SEED_LINE);

/** The few words a table shows on a seeded grant in place of Revoke. */
export const seedShort = (ticket: unknown): string => (ticket === IAM_SEED ? "from Google Cloud IAM" : "from IAP_ROLE_MAP");

/* ═══════════════════ who did it ═══════════════════ */

export const NOT_A_USER = "not a Saros user";

/**
 * A recorded actor (`granted_by`, `reviewed_by`, `revoked_by`: a sign-in subject, `user:<uuid>`, an object id or an
 * email) as the person's name, with the raw text kept for the hover. A subject no user row matches stays raw and says it
 * is not a Saros user; while the users are not read (null) it stays raw with no claim either way.
 */
export function whoIs(subject: string, users: readonly User[] | null): { text: string; raw: string; known: boolean | null } {
  if (!users) return { text: subject, raw: subject, known: null };
  // The service may write the actor as `{sub, name}`, which the reader keeps as the name: a user's name matches too.
  const u = users.find((x) => [x.subject, x.googleSub, x.entraOid, x.email, `user:${x.id}`, x.id, x.name].includes(subject));
  if (!u) return { text: subject, raw: subject, known: false };
  return { text: u.name || u.email || subject, raw: subject, known: true };
}

/* ═══════════════════ sign-in ═══════════════════ */

const SIGN_IN_PATH: Record<string, string> = { "iap-google": "IAP, Google account", "iap-workforce": "IAP, workforce pool", oidc: "Entra sign-in" };

/** A user's sign-in in one line: path and last time; never signed in when the service says nulls; unknown when it says nothing. */
export function signInLine(s: { path: string | null; lastAt: string | null } | null): string {
  if (!s) return "unknown";
  if (!s.lastAt) return "never signed in";
  return `${s.path ? (SIGN_IN_PATH[s.path] ?? s.path) : "path not recorded"} · ${day(s.lastAt)}`;
}
