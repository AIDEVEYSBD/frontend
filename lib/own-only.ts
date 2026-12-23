import type { Who } from "./api/connect";

/** Somebody who sees only the runs they started: the service's words, and who can give them more. Absent for everyone else. */
export interface OwnOnly {
  said: string;
  who: Who;
}

export function ownOnlyOf(v: unknown): OwnOnly | null {
  const o = v && typeof v === "object" ? (v as { said?: unknown; who?: unknown }) : null;
  const w = o?.who && typeof o.who === "object" ? (o.who as Partial<Who>) : null;
  if (!o || typeof o.said !== "string" || !o.said) return null;
  return { said: o.said, who: { role: typeof w?.role === "string" ? w.role : "Access admin", people: Array.isArray(w?.people) ? w.people.filter((p): p is string => typeof p === "string") : [], link: null } };
}
