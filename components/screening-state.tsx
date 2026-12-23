"use client";

import { MODE_ALWAYS, type ScreeningMode } from "@/lib/api/security-ui";
import { CHILD_FOR_EVERY, childSafetyWords, screeningDownWords, screeningStateOf, type ScreeningState } from "@/lib/screening-state";
import { clockOf } from "./kit/format";
import { useScreenerHealth } from "./screener-health";

/** Whether screening works in this environment, as the service's own check says. */
export function useScreeningState(): ScreeningState {
  const health = useScreenerHealth();
  return screeningStateOf(health.status, health.data);
}

/** The line about child safety, true for this environment. `every`: on a screen about all apps, where one may have its own template. */
export function ChildSafetyLine({ every = false }: { every?: boolean }) {
  return <>{childSafetyWords(useScreeningState(), every ? CHILD_FOR_EVERY : undefined)}</>;
}

/** What applies in both modes, with child safety as it stands in this environment. */
export function AlwaysApplies() {
  const words = childSafetyWords(useScreeningState());
  return <>{words ? `${MODE_ALWAYS} ${words}` : MODE_ALWAYS}</>;
}

/** On an app's page: shown when screening works and the template it is screened on has no child-safety filter. */
export function ChildSafetyMissing() {
  const s = useScreeningState();
  if (s.kind !== "answering" || s.childSafety !== false) return null;
  return <p className="m-0 text-[12.5px] text-warn" role="status" data-child-safety-missing>{childSafetyWords(s)}</p>;
}

/** Shown only when screening is off, does not work here, or stands on an older answer while it is checked again: what that means for calls, and that child safety is not checked. */
export function ScreeningDown({ mode = null, child = true, className = "" }: { mode?: ScreeningMode | null; /** false where the line about child safety already stands beside it. */ child?: boolean; className?: string }) {
  const s = useScreeningState();
  const words = screeningDownWords(s, mode);
  if (!words) return null;
  const quiet = s.kind === "reading" || s.kind === "answering";
  const at = s.kind === "down" ? s.at : s.kind === "answering" ? s.again : "";
  return (
    <p className={`m-0 text-[12.5px] ${quiet || (s.kind === "off" && !(s.failClosed && mode === "enforce")) ? "text-dim" : "text-warn"} ${className}`} role="status" data-screening-down>
      {words}
      {child && !quiet && ` ${childSafetyWords(s)}`}
      {at && ` Checked at ${clockOf(at)}.`}
    </p>
  );
}
