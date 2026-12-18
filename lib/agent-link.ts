/**
 * Where "open this agent" leads, in one place. The native agent page left the console in Wave 3 (W3-shell-04), so an
 * agent is opened as the workload it is registered as: its record on Apps and agents, `/workloads/{id}`. An id is
 * resolved against the workload register (`GET /api/workloads/register`, read once per page and shared by every link on
 * it). A hit is a link to that record. A miss is no link: the caller shows the name as plain text, with the reason as its
 * title (not on the register, the register not read yet, or the register could not be read, with the service's words).
 *
 * `agentTarget` is the pure rule; `useAgentLinks` (lib/use-agent-links.ts) is the read every component uses. Nothing else in the console writes
 * an agent's address (tests/agent-link.test.ts holds that).
 *
 * No imports: the server landing page (app/agent/page.tsx) reads `recordHref` from here.
 */

/** The register's ids as one read answered them: the ids, or why there are none. */
export interface RegisterIds {
  /** null while reading or when the read failed. */
  ids: ReadonlySet<string> | null;
  /** Why the register could not be read; "" when it was, or is still being read. */
  error: string;
  /** The register answered only what this reader may see (`scoped`), so a miss may be one hidden from them. */
  scoped?: boolean;
}

/** A link to the agent's record, or no link with the reason. */
export type AgentTarget = { href: string; why: "" } | { href: null; why: string };

/** An onboarded thing's record page on Apps and agents. */
export const recordHref = (id: string): string => `/workloads/${encodeURIComponent(id)}`;

/**
 * The address the service's answers and old bookmarks name an agent by. It keys the assistant's in-chat agent card; as a
 * page it lands on app/agent/page.tsx, which goes on to the record. Never offered as a link for an id the register misses.
 */
export const agentCardHref = (id: string): string => `/agent?id=${encodeURIComponent(id)}`;

/** Where an agent id leads, given the register as read. Pure. */
export function agentTarget(id: string, reg: RegisterIds): AgentTarget {
  if (!id) return { href: null, why: "No agent is named." };
  if (reg.error) return { href: null, why: `The workload register could not be read: ${reg.error}` };
  if (!reg.ids) return { href: null, why: "Reading the workload register…" };
  // The list leaves retired workloads out, as the record page does, so a retired one is a miss here too.
  if (!reg.ids.has(id))
    return { href: null, why: reg.scoped ? `${id} is not among the workloads on the register you may see.` : `${id} is not a live workload on the register, so it has no record to open.` };
  return { href: recordHref(id), why: "" };
}

/** What a page opened by an id shows: the thing, still reading, the read's failure (never "no such"), or that nothing has the id. */
export type Landing = "found" | "reading" | "failed" | "missing";

/**
 * The record page (`/workloads/{id}`, where an agent link and `/agent?id=` land) and a workload's set-up page
 * (`/workloads?id=`): "missing" only when the read answered and holds no such id. A failed read is "failed" when the id
 * was not found among what was read, so the page shows the error, not "no such workload".
 */
export function landingOf(read: { answered: boolean; error: string; found: boolean }): Landing {
  if (read.found) return "found";
  if (read.error) return "failed";
  if (!read.answered) return "reading";
  return "missing";
}
