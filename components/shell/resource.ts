"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, getJson, isAbort } from "@/lib/api/shell";

/**
 * One read of the service, as a page component holds it.
 *
 *   const r = useResource<Row[]>("/api/things", (b) => readRows(b));
 *   <DataState resource={r} empty="There are no things.">{(rows) => <Table rows={rows} />}</DataState>
 *
 * `status` is "loading" until the first answer, then "ready", "error" (the service's plain sentence in
 * `error.text`) or "unavailable" (the address answers 404 "no address" or 501: not served yet). A reload keeps
 * the last answer on screen while it asks again (`refreshing`): the data, or the failure, so neither the layout nor a
 * failure marker flickers on each poll. A null path asks nothing (a read that waits for something else).
 *
 * Retries (contracts/12-console.md section 7, "no silent retries"): a failure stays until `reload()` is called, with
 * one exception. A busy answer (429 or 503 with `Retry-After`) earns exactly one automatic retry once `Retry-After`
 * has passed, shown on screen as "Busy, retrying in N s" (`retryAt`). If that retry fails too, the failure stays and
 * the person gets Try again. The retry waits while the tab is hidden.
 *
 * `pollMs` asks again on that interval while the tab is visible, pauses while it is hidden, and asks once when it
 * becomes visible again (a live operational view; CONTRACTS.md: 5 s live views, 10 s inbox, 30 s lists). A poll
 * never asks before a busy answer's `Retry-After` has passed, and stops for good once the address answers that it is
 * not served (`unavailable`). A poll that fails shows its failure like the first read did.
 */

export type ResourceStatus = "loading" | "ready" | "error" | "unavailable";

export interface Resource<T> {
  status: ResourceStatus;
  data: T | undefined;
  error: ApiError | null;
  /** A reload is in flight while the last data stays on screen. */
  refreshing: boolean;
  /** When the one automatic retry of a busy answer will ask (ms since epoch), or null when none is due. */
  retryAt?: number | null;
  reload: () => void;
}

export interface ResourceOptions {
  /** "page" (default): cancelled when the person leaves the page. "app": a read that outlives pages. */
  scope?: "page" | "app";
  /** Ask again every this many milliseconds while the tab is visible. */
  pollMs?: number;
}

/** What follows a failed read: when the one automatic retry asks (ms since epoch), or null for none. */
export function autoRetryAt(err: Pick<ApiError, "status" | "retryAfterS">, wasAutoRetry: boolean, now: number): number | null {
  if (wasAutoRetry || err.retryAfterS === undefined) return null;
  if (err.status !== 429 && err.status !== 503) return null;
  return now + err.retryAfterS * 1000;
}

/** Whether a poll may ask now: the tab is visible, no busy answer asked it to wait (or holds a retry), and the address is served. */
export function pollMayAsk(state: { visible: boolean; now: number; quietUntil: number; status: ResourceStatus; retryDue: boolean }): boolean {
  return state.visible && !state.retryDue && state.now >= state.quietUntil && state.status !== "unavailable";
}

interface Held<T> {
  status: ResourceStatus;
  data: T | undefined;
  error: ApiError | null;
  retryAt: number | null;
  /** The path this state answers, so a new path starts from "loading" instead of showing the old path's data. */
  path: string | null;
  /** The ask this state answers (`askKey`); a newer ask in flight means the state is being refreshed. */
  key: string | null;
}

/** One ask of a path: the path and the hook's ask counter. */
const askKey = (path: string, tick: number) => `${tick}:${path}`;

function asApiError(e: unknown, path: string): ApiError {
  if (e instanceof ApiError) return e;
  const why = (e as Error)?.message || "unknown";
  return new ApiError({ status: 0, method: "GET", path, text: `The answer from GET ${path.split("?")[0]} could not be read (${why}).`, unavailable: false });
}

export function useResource<T = unknown>(path: string | null, read?: (body: unknown) => T, opts: ResourceOptions = {}): Resource<T> {
  const [held, setHeld] = useState<Held<T>>(() => ({ status: "loading", data: undefined, error: null, retryAt: null, path, key: null }));
  const [tick, setTick] = useState(0);
  // The latest reader, without making each render's new function a reason to ask again.
  const reader = useRef(read);
  const scope = opts.scope ?? "page";
  // No poll before this time (ms since epoch): set from a 429/503 answer's Retry-After.
  const quietUntil = useRef(0);
  // The next ask is the automatic retry of a busy answer (so its own failure earns no further retry).
  const autoNext = useRef(false);

  // What this render shows. A new path shows "loading" until its first answer, never the old path's data. A newer
  // ask of the same path keeps the last answer on screen (data, or the failure with its "!" marker) and says it is
  // refreshing; the busy retry it may hold is in flight, so none is due.
  const samePath = held.path === path;
  const status: ResourceStatus = samePath ? held.status : "loading";
  const refreshing = samePath && status !== "loading" && path !== null && held.key !== askKey(path, tick);
  const retryAt = samePath && !refreshing ? held.retryAt : null;

  // The status and due retry as of the last render, for the poll to read without re-arming its timer.
  const statusNow = useRef<ResourceStatus>(status);
  const retryDue = useRef(false);
  useEffect(() => {
    reader.current = read;
    statusNow.current = status;
    retryDue.current = retryAt !== null;
  });

  useEffect(() => {
    if (path === null) return;
    const ctl = new AbortController();
    const wasAuto = autoNext.current;
    autoNext.current = false;
    const key = askKey(path, tick);
    getJson<T>(path, { signal: ctl.signal, scope, read: (b) => (reader.current ? reader.current(b) : (b as T)) }).then(
      (data) => setHeld({ status: "ready", data, error: null, retryAt: null, path, key }),
      (e: unknown) => {
        if (isAbort(e)) {
          // Cancelled by something other than this hook (a page change, while this component stays on screen):
          // ask again, so the read never stays "loading" for good. A hook that cancelled its own read has moved on.
          if (!ctl.signal.aborted) setTick((t) => t + 1);
          return;
        }
        const err = asApiError(e, path);
        if (err.retryAfterS !== undefined) quietUntil.current = Date.now() + err.retryAfterS * 1000;
        const due = autoRetryAt(err, wasAuto, Date.now());
        setHeld({ status: err.unavailable ? "unavailable" : "error", data: undefined, error: err, retryAt: due, path, key });
      },
    );
    return () => ctl.abort();
  }, [path, tick, scope]);

  const reload = useCallback(() => {
    autoNext.current = false;
    setTick((t) => t + 1);
  }, []);

  // The one automatic retry of a busy answer: when Retry-After has passed, and only while the tab is visible.
  useEffect(() => {
    if (retryAt === null) return;
    let timer = 0;
    const fire = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", fire);
      autoNext.current = true;
      setTick((t) => t + 1);
    };
    const arm = () => {
      timer = window.setTimeout(() => {
        if (document.visibilityState === "visible") fire();
        else document.addEventListener("visibilitychange", fire);
      }, Math.max(0, retryAt - Date.now()));
    };
    arm();
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", fire);
    };
  }, [retryAt]);

  const pollMs = opts.pollMs;
  useEffect(() => {
    if (path === null || !pollMs || pollMs <= 0) return;
    const may = () => pollMayAsk({ visible: document.visibilityState === "visible", now: Date.now(), quietUntil: quietUntil.current, status: statusNow.current, retryDue: retryDue.current });
    const timer = window.setInterval(() => {
      if (may()) reload();
    }, pollMs);
    const onVisibility = () => {
      if (may()) reload();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [path, pollMs, reload]);

  if (!samePath) return { status, data: undefined, error: null, refreshing: false, retryAt: null, reload };
  return { status, data: held.data, error: held.error, refreshing, retryAt, reload };
}
