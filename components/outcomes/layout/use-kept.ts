"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { asApiError, isAbort, type ApiError } from "@/lib/api/http";

export interface Kept<T> {
  data: T | null;
  /** The last ask failed. With `data`, that is the answer before it. */
  error: ApiError | null;
  /** Asking for something else than what `data` answers. */
  busy: boolean;
  /** What `data` answers (`ask` at that time). */
  answers: string;
  reload: () => void;
}

/** A read that keeps the last answer on screen while the next one is on its way: another filter, another page, a new `refresh`. `ask` null asks nothing. */
export function useKept<T>(ask: string | null, refresh: number, read: (signal: AbortSignal) => Promise<T>): Kept<T> {
  const [held, setHeld] = useState<{ data: T | null; error: ApiError | null; answers: string; tried: string }>({ data: null, error: null, answers: "", tried: "" });
  const [tick, setTick] = useState(0);
  const reader = useRef(read);
  useEffect(() => {
    reader.current = read;
  });
  useEffect(() => {
    if (ask === null) return;
    const ctl = new AbortController();
    reader.current(ctl.signal).then(
      (data) => !ctl.signal.aborted && setHeld({ data, error: null, answers: ask, tried: ask }),
      (e: unknown) => {
        if (ctl.signal.aborted || isAbort(e)) return;
        setHeld((h) => ({ ...h, error: asApiError(e), tried: ask }));
      },
    );
    return () => ctl.abort();
  }, [ask, refresh, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: held.data, error: held.error, busy: ask !== null && held.tried !== ask, answers: held.answers, reload };
}
