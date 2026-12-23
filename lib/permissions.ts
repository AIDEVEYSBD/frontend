/**
 * The permissions the platform's service grants, by name, with what each
 * lets a person do. The service decides who holds which (its role map, read
 * on every request) and answers each person's permissions on the session;
 * the console only names them and greys out what a person may not do.
 */

export const PERMISSIONS = ["view", "identity", "run", "approve", "deploy", "configure", "iam"] as const;
/** `audit.read` is a record action, answered on the session as `reads` and never among `permissions`: it opens pages, no button asks for it. */
export type Permission = (typeof PERMISSIONS)[number] | "audit.read";

export const PERMISSION_META: Record<Permission, string> = {
  view: "Read every page: control, runs, evals, knowledge, controls, configuration.",
  identity: "Read the identity pages: people and agents, sessions, authorization servers and the access log.",
  run: "Start workflows and evals from the console.",
  approve: "Answer human gates; the answer is signed with the person's SSO identity.",
  deploy: "Save, deploy and retire workflows.",
  configure: "Models, credentials, API keys, attached agents, knowledge admissions.",
  "audit.read": "Read the audit trail and the logs, and read the identity pages.",
  iam: "Change identity: grant and revoke, keys, owners, ending sessions.",
};

/**
 * Whether a person holds the role that may do everything: answer any gate
 * that is not their own, review, override. One place, so a check elsewhere
 * never names a role itself.
 */
export function isPlatformAdmin(appRoles: readonly string[] | undefined | null): boolean {
  return Boolean(appRoles?.some((r) => r === "platform_admin" || r === "administrator"));
}

/**
 * Saros's four seeded roles. Which actions each holds is the service's (authz,
 * seeded by migrations 0244 and 0291), answered on the session and on the IAM page; the
 * console holds no copy. Only platform_admin is locked.
 *
 *   platform_admin     everything; the bootstrap
 *   governance_admin   view, iam, identity, configure, approve
 *   operator           run, deploy, view, approve (its own runs' gates by default)
 *   auditor            view, audit.read, replay.read
 */

/** A role as a person reads it. */
export const ROLE_LABEL: Record<string, string> = {
  platform_admin: "Platform admin",
  administrator: "Platform admin",
  governance_admin: "Governance admin",
  operator: "Operator",
  auditor: "Auditor",
  viewer: "Viewer",
};
export const roleLabel = (role: string): string => ROLE_LABEL[role] ?? role;
