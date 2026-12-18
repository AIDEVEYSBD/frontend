/**
 * Where people's Saros roles come from, as data and lines (the People page, the person modal, the roles page). Pure.
 *
 * Under ROLE_SOURCE=iam the bindings of the project's Google Cloud IAM policy become Saros grants (`granted_via` gcp-iam),
 * locked in Saros and applied within about a minute of a person's next request; IAP_ROLE_MAP's grants are env-seed. The
 * console never writes IAM: a role is changed in Google Cloud. Under the role map alone, or Entra sign-in, there is no IAM block.
 */
import type { Grant, IamBinding, PersonRoleSource, RoleSource } from "@/lib/api/access-ui";
import { ENV_SEED, IAM_SEED } from "./logic";
import { SAROS_APP } from "./people-logic";

/** What the IAM block says first: how IAM roles reach Saros. */
export const IAM_GRANTS_LINE = "Roles given in Google Cloud IAM become Saros grants, applied within about a minute of a person's next request.";

/** Where a seeded grant comes from, in a word or two; null for a grant made in Saros. */
export function seedSource(ticket: unknown): string | null {
  return ticket === IAM_SEED ? "Google Cloud IAM" : ticket === ENV_SEED ? "IAP_ROLE_MAP" : null;
}

/** An age in seconds, in words: "40 seconds", "3 minutes". */
export function ageText(s: number | null): string {
  if (s === null) return "an unknown time";
  if (s < 90) return `${Math.max(0, Math.round(s))} seconds`;
  const m = Math.round(s / 60);
  return m < 90 ? `${m} minutes` : `${Math.round(m / 60)} hours`;
}

/** How the last read of the IAM policy went, as a chip and one line (the service's error after it). */
export function readStatus(iam: NonNullable<RoleSource["iam"]>): { tone: "ok" | "warn" | "err"; label: string; line: string } {
  const said = iam.error ? ` ${iam.error}` : "";
  if (iam.state === "live") return { tone: "ok", label: "IAM read", line: `Read from Google Cloud ${ageText(iam.ageS)} ago.` };
  if (iam.state === "stale")
    return { tone: "warn", label: "IAM not reachable", line: `Google Cloud could not be asked; the read from ${ageText(iam.ageS)} ago is in use.${said}` };
  return iam.everRead
    ? { tone: "err", label: "IAM not read", line: `Not read for over 10 minutes: Saros takes back the roles it gave from IAM until it can be read.${said}` }
    : { tone: "err", label: "IAM not read", line: `Not read yet: roles already given from IAM stay as they are until it is read.${said}` };
}

/** The conditional bindings left out, in a line; "" for none. */
export function ignoredLine(n: number): string {
  return n > 0 ? `${n === 1 ? "One conditional binding is" : `${n} conditional bindings are`} ignored: Saros does not evaluate IAM conditions.` : "";
}

/** A custom role's id from its full name: `projects/p/roles/agentFactoryOperator` reads agentFactoryOperator. */
export const shortRole = (name: string): string => name.split("/").pop() || name;

/** The IAM custom role behind a Saros role, under ROLE_SOURCE=iam; null otherwise or when the page names none. */
export function iamRoleOf(source: RoleSource | null, role: string): string | null {
  const hit = source?.iam?.roles.find((r) => r.role === role);
  return hit ? shortRole(hit.iamRole) : null;
}

/** Where an IAM role comes from, in words: "bound to them", "through IAM group eng@example.com", "through IAM domain corp.com". */
export function bindingText(b: Pick<IamBinding, "source" | "member">): string {
  const who = b.member.includes(":") ? b.member.slice(b.member.indexOf(":") + 1) : b.member;
  if (b.source === "group") return `through IAM group ${who}`;
  if (b.source === "domain") return `through IAM domain ${who}`;
  return "bound to them in IAM";
}

const liveIamGrant = (g: Grant): boolean => g.app === SAROS_APP && g.ticket === IAM_SEED && g.state !== "pending" && !g.revokedAt && g.state !== "revoked" && g.state !== "expired";

/** What the person modal says about Google Cloud IAM for one person. */
export interface PersonIam {
  /** For each live gcp-iam grant (by id): the binding behind it now, or that IAM no longer gives it. */
  byGrant: Record<string, { text: string; tone: "dim" | "warn" }>;
  /** Roles IAM gives them that Saros has not applied yet. */
  coming: string[];
  /** The one line when their IAM roles are not known (`err`) or none comes from IAM by rule (`faint`). */
  note: { tone: "err" | "faint"; text: string } | null;
}

/**
 * The person's Saros grants from IAM against what IAM gives them now. Read only for one person (their modal). A grant and
 * a binding may differ for about a minute: a role IAM gives that is not applied yet is `coming`; a grant IAM no longer gives
 * is said to be taken back. While their IAM roles are not read, nothing is said per grant and `note` says why.
 */
export function personIam(grants: readonly Grant[], iam: NonNullable<PersonRoleSource["iam"]>, name: (role: string) => string): PersonIam {
  const mine = grants.filter(liveIamGrant);
  if (iam.state === "unread") return { byGrant: {}, coming: [], note: { tone: "err", text: `Their roles in Google Cloud IAM could not be read: ${iam.why ?? "no reason given"}` } };
  if (iam.state === "not_applicable" || !iam.roles)
    return { byGrant: {}, coming: [], note: { tone: "faint", text: `No role comes from Google Cloud IAM for them: ${iam.why ?? "no reason given"}.` } };
  const roles = iam.roles;
  const byGrant: PersonIam["byGrant"] = {};
  for (const g of mine) {
    const b = roles.find((r) => r.role === g.role);
    byGrant[g.id] = b
      ? { text: `From Google Cloud IAM, ${bindingText(b)} (${shortRole(b.via)}).`, tone: "dim" }
      : { text: "Google Cloud IAM no longer gives this role: Saros takes it back within about a minute.", tone: "warn" };
  }
  const coming = roles
    .filter((b) => !mine.some((g) => g.role === b.role))
    .map((b) => `Google Cloud IAM gives ${name(b.role)}, ${bindingText(b)}: Saros applies it within about a minute of their next request.`);
  return { byGrant, coming, note: null };
}
