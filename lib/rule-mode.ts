/**
 * How Saros's content and risk rules apply to one agent or application: "Monitor and alert" or "Enforce". One setting
 * (`screening_mode` of its policy), chosen when it is approved and changed on its page. Read from the `enforcement` every
 * answer about it carries, never from the row's `screening_mode`, which is the value in effect and never says that nobody
 * chose. Pure.
 */
import { MODE_LABEL, modeOf, type ScreeningMode } from "@/lib/api/security-ui";

export interface RuleMode {
  /** null: nobody chose. */
  mode: ScreeningMode | null;
  /** What applies until somebody chooses (the row's `screening_mode`); null once chosen, or when the row does not say. */
  meanwhile: ScreeningMode | null;
  /** The service's own sentence for where it stands. */
  line: string;
  /** Families that still block although the mode is monitor (older policies). */
  exceptions: string[];
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The `enforcement` of an agent, application or workload; null when the answer carries none (a declared workload, an older service). */
export function ruleModeOf(row: unknown): RuleMode | null {
  const e = obj(row).enforcement;
  if (!e || typeof e !== "object") return null;
  const o = obj(e);
  const mode = o.chosen === false ? null : modeOf(o.mode);
  return {
    mode,
    meanwhile: mode ? null : modeOf(obj(row).screening_mode),
    line: typeof o.line === "string" ? o.line : "",
    exceptions: Array.isArray(o.exceptions) ? o.exceptions.filter((x): x is string => typeof x === "string") : [],
  };
}

/** A mode's name on screen; nobody's choice is said as that. */
export const modeName = (m: ScreeningMode | null): string => (m ? MODE_LABEL[m] : "Not chosen yet");

/** The mode a waiting policy already states (its registration asked for it), from the policy document an inbox item carries. */
export const askedMode = (policy: unknown): ScreeningMode | null => modeOf(obj(policy).screening_mode);

/** Why Approve is unavailable, or "" once a mode is chosen. */
export const approveOff = (m: ScreeningMode | ""): string => (m ? "" : "Choose Monitor and alert or Enforce first.");

/** Who must approve a change to `to`, said before it is sent. `twoPeople`: the deployment's second-person switch, null when not read. */
export function whoApproves(to: ScreeningMode, twoPeople: boolean | null): string {
  if (to === "enforce") return "Applies at once: one person who may change policies is enough.";
  if (twoPeople === false) return "Applies at once: this deployment does not ask for a second admin.";
  return "A second admin must approve this. Until then it stays as it is.";
}

export type ModeOutcome = { kind: "done"; text: string } | { kind: "sent"; id: string; text: string } | { kind: "failed"; text: string };

/** What a change answered, from its `state` only: a waiting one is never said as done. */
export function modeOutcome(change: { id: string; state: string; error?: string }, to: ScreeningMode): ModeOutcome {
  if (change.state === "applied") return { kind: "done", text: `Done: it is now on ${MODE_LABEL[to]}.` };
  if (change.state === "pending") return { kind: "sent", id: change.id, text: `Sent for approval as ${change.id}. Nothing has changed yet.` };
  return { kind: "failed", text: `Not changed: ${change.error || `the service answered "${change.state || "no state"}"`}.` };
}
