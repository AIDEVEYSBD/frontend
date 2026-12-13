/**
 * Where "open this agent" leads, in one place. The native agent configuration page left the console in Wave 3
 * (W3-shell-04), so `/agent?id=` redirects to the Workloads register, keeping the id in the query; the 31 callers across
 * teams keep this one place to change when a run's agent maps to a workload record.
 */
export function agentHref(id: string): string {
  return `/agent?id=${encodeURIComponent(id)}`;
}
