"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, isAbort } from "@/lib/api/shell";

/**
 * A change a person makes from a modal dialog (approve, revoke, save), as the dialog holds it.
 *
 *   const save = useMutation((body: Draft) => sendJson("POST", "/api/things", body));
 *   <Button loading={save.pending} onClick={() => save.run(draft).then(close, () => {})}>Save</Button>
 *   {save.error && <ErrorBlock error={save.error} />}
 *
 * `run` resolves with the answer or rejects with the ApiError (so the dialog stays open on a refusal); the same
 * error is held in `error` for the dialog to show in the service's words. No retries and no optimistic update: the
 * caller reloads what the change affects once it has succeeded. A second `run` while one is pending is refused
 * with an error rather than sent twice.
 */
export interface Mutation<A, R> {
  run: (args: A) => Promise<R>;
  pending: boolean;
  error: ApiError | null;
  /** Clear a shown failure (the dialog was closed or its fields changed). */
  reset: () => void;
}

function asApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  return new ApiError({ status: 0, method: "", path: "", text: `The change could not be made (${(e as Error)?.message || "unknown"}).`, unavailable: false });
}

export function useMutation<A, R>(send: (args: A) => Promise<R>): Mutation<A, R> {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const busy = useRef(false);
  // The latest sender, without making each render's new function a new `run`.
  const latest = useRef(send);
  useEffect(() => {
    latest.current = send;
  });

  const run = useCallback(async (args: A): Promise<R> => {
    if (busy.current) {
      const e = new ApiError({ status: 0, method: "", path: "", text: "This change is already being sent.", unavailable: false });
      setError(e);
      throw e;
    }
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      return await latest.current(args);
    } catch (e) {
      if (isAbort(e)) throw e;
      const err = asApiError(e);
      setError(err);
      throw err;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);

  const reset = useCallback(() => setError(null), []);
  return { run, pending, error, reset };
}
