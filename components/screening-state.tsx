"use client";

import { MODE_ALWAYS, type ScreeningMode } from "@/lib/api/security-ui";
import { childSafetyWords, screeningDownWords, screeningStateOf, type ScreeningState } from "@/lib/screening-state";
import { useScreenerHealth } from "./screener-health";

/** Whether screening works in this environment, as the service's own check says. */
export function useScreeningState(): ScreeningState {
  const health = useScreenerHealth();
  return screeningStateOf(health.status, health.data);
}

/** The line about child safety, true for this environment. */
export function ChildSafetyLine() {
  return <>{childSafetyWords(useScreeningState())}</>;
}

/** What applies in both modes, with child safety as it stands in this environment. */
export function AlwaysApplies() {
  const words = childSafetyWords(useScreeningState());
  return <>{words ? `${MODE_ALWAYS} ${words}` : MODE_ALWAYS}</>;
}

/** Shown only when screening is off or does not work here: what that means for calls, and that child safety is not checked. */
export function ScreeningDown({ mode = null, child = true, className = "" }: { mode?: ScreeningMode | null; /** false where the line about child safety already stands beside it. */ child?: boolean; className?: string }) {
  const s = useScreeningState();
  const words = screeningDownWords(s, mode);
  if (!words) return null;
  return (
    <p className={`m-0 text-[12.5px] ${s.kind === "off" && !(s.failClosed && mode === "enforce") ? "text-dim" : "text-warn"} ${className}`} role="status" data-screening-down>
      {words}
      {child && ` ${childSafetyWords(s)}`}
    </p>
  );
}
