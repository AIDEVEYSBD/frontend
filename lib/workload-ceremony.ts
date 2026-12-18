/**
 * What the workload record says about its lifecycle ceremonies, as pure functions over the register's answers
 * (lib/api/workload-ceremony.ts): retirement, holds, attestations, the lifecycle spine and the version diff.
 * tests/workload-ceremony.test.ts holds these.
 */
import { sentenceOf, type Read } from "./api/access-ui";
import type { RegisterRow } from "./api/onboarding";
import type { Retired } from "./api/workload-ceremony";

/** A read as a section draws it: reading, failed (with the service's sentence), or its data. Never "none" for a failed read. */
export type View<T> = { kind: "reading" } | { kind: "failed"; text: string } | { kind: "ok"; data: T };

export function viewOf<T>(read: Read<T> | null): View<T> {
  if (!read) return { kind: "reading" };
  if (read.state === "ok") return { kind: "ok", data: read.data };
  return { kind: "failed", text: sentenceOf(read) };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* ═══════════════════ retirement ═══════════════════ */

/** The longest reason the retire door takes (ceremony.REASON_MAX). */
export const RETIRE_REASON_MOST = 1000;

/** Why the reason cannot be sent; "" when it can (1 to 1000 characters once trimmed). */
export function retireReasonProblem(reason: string): string {
  const n = reason.trim().length;
  if (n === 0) return "Say why it is retired.";
  if (n > RETIRE_REASON_MOST) return `The reason is ${n} characters; at most ${RETIRE_REASON_MOST}.`;
  return "";
}

/** A replacement on offer: a live workload of the register, never the one retired. */
export interface ReplacementChoice {
  key: string;
  title: string;
  sub: string;
}

const KIND: Record<string, string> = { agent: "Agent", application: "Application", declared: "Declared workload" };

/** The live workloads of the register that can replace `self`, by name. */
export function replacementChoices(rows: readonly RegisterRow[], self: string): ReplacementChoice[] {
  return rows
    .filter((r) => r.id !== self && !r.retired)
    .map((r) => ({ key: r.id, title: r.name || r.id, sub: [KIND[r.kind] ?? r.kind, r.owner ? `owner ${r.owner}` : ""].filter(Boolean).join(" · ") }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * What a retirement that went through says. Runs it could not stop are an error: the workload is retired, but those runs
 * may still be going, and each is named with why.
 */
export function retiredOutcome(r: Retired, name: (id: string) => string = (id) => id): { tone: "ok" | "err"; text: string } {
  const failed = Object.entries(r.notStopped);
  const replaced = r.retirement.replacement ? ` Replaced by ${name(r.retirement.replacement)}.` : "";
  const stopped = r.stopped.length ? ` ${plural(r.stopped.length, "run")} in flight stopped.` : "";
  if (failed.length)
    return { tone: "err", text: `Retired, but ${plural(failed.length, "run")} could not be stopped: ${failed.map(([id, why]) => `${id} (${why})`).join("; ")}.${stopped}${replaced}` };
  return { tone: "ok", text: `Retired.${stopped}${replaced}` };
}
