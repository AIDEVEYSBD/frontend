"use client";

import { useEffect, useRef } from "react";

/** How often a Security list asks again while the tab is visible (contracts/12-console.md section 5: lists 30 s). */
export const LIST_POLL_MS = 30_000;

/** What polling needs of the page: whether it is hidden, and word when that changes. */
export interface Visibility {
  readonly hidden: boolean;
  addEventListener(type: "visibilitychange", fn: () => void): void;
  removeEventListener(type: "visibilitychange", fn: () => void): void;
}

/**
 * Call `onTick` every `pollMs` while the page is visible: paused while it is hidden, once at once on return. Returns
 * the function that stops it. Zero or less does nothing.
 */
export function pollWhileVisible(page: Visibility, pollMs: number, onTick: () => void): () => void {
  if (pollMs <= 0) return () => {};
  let timer: ReturnType<typeof setInterval> | null = null;
  const start = () => {
    timer ??= setInterval(onTick, pollMs);
  };
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  const onVisibility = () => {
    if (page.hidden) return stop();
    onTick();
    start();
  };
  if (!page.hidden) start();
  page.addEventListener("visibilitychange", onVisibility);
  return () => {
    stop();
    page.removeEventListener("visibilitychange", onVisibility);
  };
}

/** `pollWhileVisible` for a component; the latest `onTick` is the one called. */
export function usePoll(pollMs: number, onTick: () => void): void {
  const latest = useRef(onTick);
  useEffect(() => {
    latest.current = onTick;
  });
  useEffect(() => pollWhileVisible(document, pollMs, () => latest.current()), [pollMs]);
}
