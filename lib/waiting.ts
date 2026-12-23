import { ApiError, sendJson } from "@/lib/api/shell";

/**
 * A change that loosens a limit, a budget, the egress hosts, an alert rule or a block waits for a second person: its own
 * address answers 202 `{said, change, waiting}` and writes nothing. Every save handler of those addresses asks
 * `waitingOf` what the answer was before it says anything is done (tests/waiting.test.ts holds them to it).
 */
export interface Waiting {
  /** The policy change filed. */
  id: string;
  /** What moves, once approved. */
  rows: { label: string; from: string; to: string }[];
  reason: string;
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** A value of the difference in words; "not set" when there is none. */
export function valueWords(v: unknown): string {
  if (v === null || v === undefined || v === "") return "not set";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (Array.isArray(v)) return v.length ? v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(", ") : "none";
  if (typeof v === "object") {
    // A block: why, and who put it.
    const o = v as Record<string, unknown>;
    if (typeof o.reason === "string" && ("by_email" in o || "by_sub" in o)) return [o.reason || "blocked", text(o.by_email) && `by ${text(o.by_email)}`].filter(Boolean).join(", ");
    if (!Object.keys(o).length) return "none";
    return Object.entries(o).map(([k, x]) => `${k.replace(/_/g, " ")}: ${valueWords(x)}`).join("; ");
  }
  return String(v);
}

/** The change an answer says is waiting for a second person; null when the write was applied. */
export function waitingOf(answer: unknown): Waiting | null {
  const o = obj(answer);
  const change = obj(o.change);
  if (!Array.isArray(o.waiting) || !text(change.id) || text(change.state) !== "pending") return null;
  const changes = obj(change.diff).changes;
  return {
    id: text(change.id),
    reason: text(change.reason),
    rows: (Array.isArray(changes) ? changes : []).map(obj).map((c) => ({ label: text(c.label) || text(c.field), from: valueWords(c.from), to: valueWords(c.to) })),
  };
}

/** Thrown by a client whose answer has a shape of its own (a deployment, a canary) when the service answered 202 instead: nothing happened yet. */
export class SentForApproval extends Error {
  constructor(readonly waiting: Waiting) {
    super(WAITING_LINE);
  }
}

/** Throws `SentForApproval` when an answer says the change waits. */
export function refuseWaiting(answer: unknown): void {
  const waiting = waitingOf(answer);
  if (waiting) throw new SentForApproval(waiting);
}

/** What every place says of a waiting change. */
export const WAITING_TITLE = "Waiting for a second person";
export const WAITING_LINE = "Nothing has changed yet: the value in force stays until someone else approves this.";

/**
 * Block or unblock an agent (`PATCH /api/attached`) or an application (`PATCH /api/applications`). Blocking acts at once
 * and answers null; unblocking answers the change that waits, or null where one person decides.
 */
export async function setBlock(kind: "agent" | "application", id: string, blocked: boolean, reason = ""): Promise<Waiting | null> {
  const path = kind === "agent" ? "/api/attached" : "/api/applications";
  const answer = await sendJson<unknown>("PATCH", path, { id, blocked, ...(blocked && reason ? { blocked_reason: reason } : {}) });
  const waits = waitingOf(answer);
  if (!waits && !obj(answer)[kind]) throw new ApiError({ status: 200, method: "PATCH", path, text: `PATCH ${path} answered without the ${kind}, so it is not known whether its block changed.`, unavailable: false });
  return waits;
}
