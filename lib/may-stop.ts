import type { Permission } from "./permissions";
import type { SessionInfo } from "./use-session";

type Held = Pick<SessionInfo, "sub" | "roles" | "permissions" | "scopedPermissions">;

/** Whether this person holds an action everywhere, or at some scopes only: enough for an address that judges the record's own scope. */
export const holdsSomewhere = (s: Pick<Held, "permissions" | "scopedPermissions"> | null, p: Permission): boolean =>
  Boolean(s && (s.permissions.includes(p) || s.scopedPermissions?.[p]?.length));

/** The service's own word on a run (`may_stop`: whether `POST /api/runs/{id}/kill` takes it from this person); undefined when it did not say. */
export const mayStopOf = (run: unknown): boolean | undefined => {
  const v = (run as { may_stop?: unknown } | null | undefined)?.may_stop;
  return typeof v === "boolean" ? v : undefined;
};

/** Whether to offer Kill on one run: the service's word, else (an older service) whether they hold `run` at all. The run's state is the caller's to check. */
export const mayStopRun = (s: Held | null, said: boolean | undefined): boolean => said ?? holdsSomewhere(s, "run");

/**
 * Whether the service lets this person steer one run (`POST /api/runs/{id}/steer`), which is narrower than stopping it: `run` at the run's
 * workload, and the run is theirs, or they see every run. The app's team gets 404. An owner that is not known is not held against them.
 */
export function maySteerRun(s: Held | null, ownerSub: string): boolean {
  if (!holdsSomewhere(s, "run") || !s) return false;
  return !ownerSub || ownerSub === s.sub || s.roles.some((r) => r === "platform_admin" || r === "auditor");
}
