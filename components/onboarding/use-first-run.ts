"use client";

import { useState } from "react";
import { useResource } from "@/lib/data/resource";
import { recordView } from "@/components/access/withheld";
import { runIsOpen, type RunLike } from "@/lib/workloads";

/** How often an open run is read again: often while it works, less often while it waits on a person. */
export const FIRST_RUN_FAST_MS = 2500;
export const FIRST_RUN_SLOW_MS = 8000;

/** The poll for a run in this state: fast while running, slow while it waits on a person, none once settled or unread. */
export function firstRunCadence(run: RunLike | null | undefined): number {
  if (!run) return 0;
  const state = run.state ?? "";
  if (state === "running") return FIRST_RUN_FAST_MS;
  return runIsOpen(state) ? FIRST_RUN_SLOW_MS : 0;
}

/** A run record as the panel may draw it: withheld content fields taken out, and whether any was (access-ui's reader). */
export const firstRunOf = (body: unknown): { record: RunLike; withheld: boolean } => recordView((body && typeof body === "object" ? body : {}) as RunLike);

/**
 * The run the set-up started, read through the shell's read hook (`GET /api/runs/{id}`): on load, then at the run's
 * cadence while the tab is visible, paused while it is hidden and read once on return, never once settled; the timer
 * and the listener go with the panel (W3-onboarding-09). The record is read through access-ui's `recordView`, so a
 * reader without `replay.read` gets the withheld line, never a marker object drawn as text (W3-onboarding-10).
 */
export function useFirstRun(id: string): { run: RunLike | null; withheld: boolean; error: string; reading: boolean; retry: () => void } {
  // The cadence follows the last record read: when the run's state moves, the next render asks at the new cadence
  // (state set while rendering, React's pattern for a value derived from the previous render).
  const [pollMs, setPollMs] = useState(0);
  const read = useResource(id ? `/api/runs/${encodeURIComponent(id)}` : null, firstRunOf, { pollMs });
  const next = firstRunCadence(read.data?.record);
  if (next !== pollMs) setPollMs(next);
  return {
    run: read.data?.record ?? null,
    withheld: read.data?.withheld ?? false,
    error: read.status === "error" || read.status === "unavailable" ? (read.error?.text ?? "the run could not be read") : "",
    reading: read.status === "loading" && !read.data,
    retry: read.reload,
  };
}
