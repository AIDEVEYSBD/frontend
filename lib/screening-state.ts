/**
 * Whether content screening works in this environment, from the service's own check of its screener
 * (`GET /api/screener/health`), and the words every screen uses for it. Nothing here is assumed: until the check
 * answers, no screen says that screening or child safety is on. Pure.
 */
import { MODE_LABEL, type ScreeningMode } from "@/lib/api/security-ui";

export type ScreeningState =
  /** The check has not answered yet. */
  | { kind: "reading" }
  /** The check could not be read, or says it does not know. */
  | { kind: "unverified" }
  | { kind: "down"; failClosed: boolean }
  /** `childSafety`: whether the screener in use checks it; null when the service does not say. */
  | { kind: "answering"; childSafety: boolean | null };

export function screeningStateOf(status: "loading" | "ready" | string, health: { ok?: unknown; implementation?: unknown; fail_closed?: unknown; detail?: Record<string, unknown> } | null | undefined): ScreeningState {
  if (status === "loading") return { kind: "reading" };
  if (status !== "ready" || !health) return { kind: "unverified" };
  if (health.ok === false) return { kind: "down", failClosed: health.fail_closed !== false };
  if (health.ok !== true) return { kind: "unverified" };
  const said = health.detail?.child_safety;
  return { kind: "answering", childSafety: typeof said === "boolean" ? said : health.implementation === "platform" ? false : null };
}

export const CHILD_NOT_CHECKED = "Child safety: not checked in this environment.";
export const CHILD_UNVERIFIED = "Child safety blocks in both modes when the screener answers. Not verified in this environment.";

/** Whether nobody can say if child safety is checked: the check could not be read, or does not say. */
export const childSafetyUnsure = (s: ScreeningState) => s.kind === "unverified" || (s.kind === "answering" && s.childSafety === null);

/** The sentence about child safety: `on` (today's words) only when the screener answers and has the check; "" while reading. */
export function childSafetyWords(s: ScreeningState, on = "Child safety always blocks, in both modes."): string {
  if (s.kind === "reading") return "";
  if (childSafetyUnsure(s)) return CHILD_UNVERIFIED;
  return s.kind === "answering" && s.childSafety ? on : CHILD_NOT_CHECKED;
}

/** What to say when screening does not work here, for one mode or (null) for every app; "" when it works or is not known yet. */
export function screeningDownWords(s: ScreeningState, mode: ScreeningMode | null = null): string {
  if (s.kind !== "down") return "";
  const through = "Calls go through and aren't screened.";
  const refused = "Calls that need screening are refused.";
  const then = !s.failClosed || mode === "monitor" ? through : mode === "enforce" ? refused : `${MODE_LABEL.monitor}: calls go through and aren't screened. ${MODE_LABEL.enforce}: they are refused.`;
  return `Screening: not working in this environment. ${then}`;
}
