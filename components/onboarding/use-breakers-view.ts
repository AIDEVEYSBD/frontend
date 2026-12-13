"use client";

import { useResource, type Resource } from "@/lib/data/resource";
import { BREAKERS, breakersOf, type BreakersRead } from "@/lib/api/l7b";

/** How often the breakers view asks again while the tab is visible (CONTRACTS.md section 4 row 12: live views every 5 s). */
export const BREAKERS_POLL_MS = 5000;

/**
 * The breakers view through the shell's read hook: read on load, then every 5 s while the tab is visible, paused while
 * it is hidden and read once when it is visible again; the timer goes with the page. In its own module so a test can
 * replace it and prove the page reads through it (W3-onboarding-18).
 */
export function useBreakersView(): Resource<BreakersRead> {
  return useResource<BreakersRead>(BREAKERS.view().path, breakersOf, { pollMs: BREAKERS_POLL_MS });
}
