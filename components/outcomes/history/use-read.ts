"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { asApiError, isAbort, type ApiError } from "@/lib/api/http";

export interface Read<T> {
  /** The last answer. While another question is on its way it is the old one (`busy`), so nothing jumps. */
  data: T | null;
  error: ApiError | null;
  busy: boolean;
  again: () => void;
}

/**
 * One read, asked again when `key` (what is asked) or `beat` (the page's `refresh`) changes. The old picture stays until
 * the answer is there. A null key asks nothing. An answer to an older question is never shown.
 */
export function useRead<T>(key: string | null, beat: number, ask: (o: { signal: AbortSignal }) => Promise<T>): Read<T> {
  const [held, setHeld] = useState<{ key: string | null; data: T | null; error: ApiError | null }>({ key: null, data: null, error: null });
  const [tick, setTick] = useState(0);
  const asker = useRef(ask);
  useEffect(() => {
    asker.current = ask;
  });
  useEffect(() => {
    if (key === null) return;
    const ctl = new AbortController();
    asker.current({ signal: ctl.signal }).then(
      (data) => {
        if (!ctl.signal.aborted) setHeld({ key, data, error: null });
      },
      (e: unknown) => {
        if (ctl.signal.aborted) return;
        // Cancelled by the shell's change of page while this part stays: ask again.
        if (isAbort(e)) return setTick((t) => t + 1);
        setHeld((h) => ({ key, data: h.key === key ? h.data : null, error: asApiError(e) }));
      },
    );
    return () => ctl.abort();
  }, [key, beat, tick]);
  const again = useCallback(() => setTick((t) => t + 1), []);
  return { data: key === null ? null : held.data, error: held.key === key ? held.error : null, busy: key !== null && held.key !== key, again };
}
