import type { Who } from "./api/connect";

/** Somebody who sees only the runs they started: the service's words, and who can give them more. Absent for everyone else. */
export interface OwnOnly {
  said: string;
  /** Who can give more; null for somebody who needs no more: an app's own person, with no role in Saros. */
  who: Who | null;
  /** After a count of runs: "of yours", or "of your apps" where their apps' runs are counted too. */
  whose: string;
}

/** The runs an empty line speaks of: "runs", or only "runs of yours" to somebody who can't see the others. */
export const runsOf = (own: OwnOnly | null): string => (own ? `runs ${own.whose}` : "runs");

/** Under a count of waiting gates: whose runs it counts. Somebody who may answer reads others' gates in the inbox, which this does not count. */
export const gatesSub = (own: OwnOnly | null, plain: string): string => (own ? `in runs ${own.whose}` : plain);

/** An empty list: the plain line, or only "None you can see." to somebody who can't see the others' runs. */
export const noneOf = (own: OwnOnly | null, plain: string): string => (own ? "None you can see." : plain);

export function ownOnlyOf(v: unknown): OwnOnly | null {
  const o = v && typeof v === "object" ? (v as { said?: unknown; who?: unknown }) : null;
  const w = o?.who && typeof o.who === "object" ? (o.who as Partial<Who>) : null;
  if (!o || typeof o.said !== "string" || !o.said) return null;
  const whose = (o as { apps?: unknown }).apps === true ? "of your apps" : "of yours";
  if (o.who === null) return { said: o.said, who: null, whose };
  return { said: o.said, whose, who: { role: typeof w?.role === "string" ? w.role : "Access admin", people: Array.isArray(w?.people) ? w.people.filter((p): p is string => typeof p === "string") : [], link: null } };
}
