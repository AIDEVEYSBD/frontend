"use client";

import { useEffect, useRef } from "react";

/** The service's words for a screener check that has not ended (control/attention.py CHECKING). */
export const CHECKING = "the screener is being checked now";
const AGAIN_MS = 3000;

/** Whether an answer still waits for the screener's check: its words stand somewhere in it. */
export const stillChecking = (answer: unknown): boolean => Boolean(answer) && JSON.stringify(answer).includes(CHECKING);

/** Read again every few seconds while `checking`, so a page that did not wait for a slow check fills itself in when it ends. */
export function useAgainWhile(checking: boolean, reload: () => void) {
  const now = useRef(reload);
  useEffect(() => {
    now.current = reload;
  });
  useEffect(() => {
    if (!checking) return;
    const t = setInterval(() => now.current(), AGAIN_MS);
    return () => clearInterval(t);
  }, [checking]);
}
