/**
 * Whether content screening works in this environment, from the service's own check of its screener
 * (`GET /api/screener/health`), and the words every screen uses for it. Nothing here is assumed: until the check
 * answers, no screen says that screening or child safety is on. Pure.
 */
import { MODE_LABEL, type ScreeningMode } from "@/lib/api/security-ui";

export type ScreeningState =
  /** The check has not answered yet. */
  | { kind: "reading"; asked?: boolean }
  /** The check could not be read, or says it does not know. */
  | { kind: "unverified" }
  /** `paused`: what is not being checked for now, after an outage; the rest is. Absent: the screener does not answer at all. */
  | { kind: "down"; failClosed: boolean; at?: string; paused?: string }
  /** No screener is set up here: off, not broken. `said`: the service's own sentence for it. */
  | { kind: "off"; failClosed: boolean; said: string }
  /** `childSafety`: whether the screener in use checks it; null when the service does not say. */
  | { kind: "answering"; childSafety: boolean | null; /** Read from the app's own Model Armor template. */ own?: boolean; /** The time of this answer, while a newer check is still running. */ again?: string };

/** The service's sentence when no screener is set up here (`detail.not_set_up`), or "" when one is, working or not. */
export function screeningOffWords(health: { detail?: unknown } | null | undefined): string {
  const d = (health?.detail ?? {}) as { not_set_up?: unknown; detail?: unknown };
  return d.not_set_up === true ? (typeof d.detail === "string" && d.detail) || "Content screening is not configured in this environment." : "";
}

/** What the copy of Saros that answered is not sending for checking now, after an outage, and since when (`detail.paused`). */
export function pausedChecks(health: { detail?: unknown } | null | undefined): { what: string; since: string }[] {
  const said = ((health?.detail ?? {}) as { paused?: unknown }).paused;
  if (!Array.isArray(said)) return [];
  return said.flatMap((p) => (p && typeof p.what === "string" && p.what ? [{ what: p.what, since: typeof p.since === "string" ? p.since : "" }] : []));
}

export function screeningStateOf(status: "loading" | "ready" | string, health: { ok?: unknown; implementation?: unknown; fail_closed?: unknown; detail?: unknown } | null | undefined): ScreeningState {
  if (status === "loading") return { kind: "reading" };
  if (status !== "ready" || !health) return { kind: "unverified" };
  const off = screeningOffWords(health);
  if (off) return { kind: "off", failClosed: health.fail_closed !== false, said: off };
  const d = (health.detail ?? {}) as { child_safety?: unknown; checking?: unknown; checked_at?: unknown; own_template?: unknown };
  const paused = pausedChecks(health).map((p) => p.what).join(", ");
  if (paused) return { kind: "down", failClosed: health.fail_closed !== false, paused };
  if (health.ok !== true && health.ok !== false && d.checking === true) return { kind: "reading", asked: true };
  if (health.ok === false) return { kind: "down", failClosed: health.fail_closed !== false, ...(typeof d.checked_at === "string" ? { at: d.checked_at } : {}) };
  if (health.ok !== true) return { kind: "unverified" };
  const said = d.child_safety;
  return { kind: "answering", childSafety: typeof said === "boolean" ? said : health.implementation === "platform" ? false : null, ...(d.own_template === true ? { own: true } : {}), ...(d.checking === true ? { again: typeof d.checked_at === "string" ? d.checked_at : "" } : {}) };
}

export const CHILD_NOT_CHECKED = "Child safety: not checked in this environment.";
export const CHILD_NOT_IN_OWN = "Child safety: not checked for this app. Its own Model Armor template has no child-safety filter.";
export const CHILD_FOR_EVERY = "Child safety blocks in both modes. For an app with its own Model Armor template, see that app.";
export const CHILD_UNVERIFIED = "Child safety blocks in both modes when the screener answers. Not verified in this environment.";

/** Whether nobody can say if child safety is checked: the check could not be read, or does not say. */
export const childSafetyUnsure = (s: ScreeningState) => s.kind === "unverified" || (s.kind === "answering" && s.childSafety === null);

/** The sentence about child safety: `on` (today's words) only when the screener answers and has the check; "" while reading. */
export function childSafetyWords(s: ScreeningState, on = "Child safety always blocks, in both modes."): string {
  if (s.kind === "reading") return "";
  if (childSafetyUnsure(s)) return CHILD_UNVERIFIED;
  if (s.kind === "down" && s.paused) return `Child safety: not checked now for ${s.paused}.`;
  if (s.kind === "answering") return s.childSafety ? on : s.own ? CHILD_NOT_IN_OWN : CHILD_NOT_CHECKED;
  return CHILD_NOT_CHECKED;
}

/** What to say when screening does not work here, for one mode or (null) for every app; "" when it works or is not known yet. */
export function screeningDownWords(s: ScreeningState, mode: ScreeningMode | null = null): string {
  if (s.kind === "off") return !s.failClosed || mode === "monitor" ? s.said : mode === "enforce" ? `${s.said} Calls that need screening are refused.` : `${s.said} ${MODE_LABEL.enforce}: calls are refused.`;
  if (s.kind === "reading") return s.asked ? "Screening: checking whether it works." : "";
  if (s.kind === "answering" && s.again !== undefined) return "Screening: this is its last answer. It is being checked again.";
  if (s.kind !== "down") return "";
  const through = "Calls go through and aren't screened.";
  const refused = "Calls that need screening are refused.";
  const then = !s.failClosed || mode === "monitor" ? through : mode === "enforce" ? refused : `${MODE_LABEL.monitor}: calls go through and aren't screened. ${MODE_LABEL.enforce}: they are refused.`;
  return s.paused ? `Screening: paused after an outage for ${s.paused}. ${then}` : `Screening: not working in this environment. ${then}`;
}

/** The detection families only a screener finds (backend alerts/families.py `REVIEWED`, and its own outages). */
const BY_SCREENER = new Set(["injection", "sensitive_data", "hidden_text", "malicious_uri", "responsible_ai", "child_safety", "virus", "screener_unavailable"]);
export const NOT_LOOKED_AT = "— not looked at: content screening is not configured in this environment.";
/** Whether a family's zero means that nothing looked, not that nothing was found: no screener is set up here. */
export const notLookedAt = (s: ScreeningState, f: { family: string; total: number | null }): boolean => s.kind === "off" && BY_SCREENER.has(f.family) && !f.total;
