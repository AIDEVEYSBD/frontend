import type { Permission } from "./permissions";
import type { SessionInfo } from "./use-session";

type Held = Pick<SessionInfo, "sub" | "roles" | "permissions" | "scopedPermissions">;

/** Whether this person holds an action everywhere, or at some scopes only: enough for an address that judges the record's own scope. */
export const holdsSomewhere = (s: Pick<Held, "permissions" | "scopedPermissions"> | null, p: Permission): boolean =>
  Boolean(s && (s.permissions.includes(p) || s.scopedPermissions?.[p]?.length));

/**
 * Whether the service lets this person stop or steer one run (`POST /api/runs/{id}/kill` and `/steer`): `run` at the run's workload, and
 * the run is theirs, or they are a platform admin or an auditor. Being on the app's team opens the run and does not stop it: the service answers 404.
 * An owner that is not known is not held against them: the service decides.
 */
export function mayStopRun(s: Held | null, ownerSub: string): boolean {
  if (!holdsSomewhere(s, "run") || !s) return false;
  return !ownerSub || ownerSub === s.sub || s.roles.some((r) => r === "platform_admin" || r === "auditor");
}
