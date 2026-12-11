"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { asApiError, getJson, isAbort, openStream, type ApiError } from "@/lib/api/shell";
import { KeepaliveWatch, readEvents } from "@/lib/api/sse";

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
 * not served (`unavailable`). A poll that fails shows its failure like the first read did, above the rows it already
 * had, which stay on screen marked out of date (`stale`) until an ask succeeds.
 */

export type ResourceStatus = "loading" | "ready" | "error" | "unavailable";

export interface Resource<T> {
  status: ResourceStatus;
  /** The last answer. After a failed re-ask it is still the earlier answer (`stale`), shown under the failure line. */
  data: T | undefined;
  error: ApiError | null;
  /** The last ask failed while an earlier answer is held: `data` is that earlier answer, out of date. */
  stale?: boolean;
  /**
   * The list answer's `scoped` field (contracts/16 section 6): true when the service filtered it to what this person may
   * see, so an empty list reads "None you can see"; false or absent (null) for an unfiltered answer.
   */
  scoped?: boolean | null;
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
  scoped: boolean | null;
  retryAt: number | null;
  /** The path this state answers, so a new path starts from "loading" instead of showing the old path's data. */
  path: string | null;
  /** The ask this state answers (`askKey`); a newer ask in flight means the state is being refreshed. */
  key: string | null;
}

/** One ask of a path: the path and the hook's ask counter. */
const askKey = (path: string, tick: number) => `${tick}:${path}`;

export function useResource<T = unknown>(path: string | null, read?: (body: unknown) => T, opts: ResourceOptions = {}): Resource<T> {
  const [held, setHeld] = useState<Held<T>>(() => ({ status: "loading", data: undefined, error: null, scoped: null, retryAt: null, path, key: null }));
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
    let scoped: boolean | null = null;
    const read = (b: unknown): T => {
      const flag = b && typeof b === "object" && !Array.isArray(b) ? (b as { scoped?: unknown }).scoped : undefined;
      scoped = typeof flag === "boolean" ? flag : null;
      return reader.current ? reader.current(b) : (b as T);
    };
    getJson<T>(path, { signal: ctl.signal, scope, read }).then(
      (data) => setHeld({ status: "ready", data, error: null, scoped, retryAt: null, path, key }),
      (e: unknown) => {
        if (isAbort(e)) {
          // Cancelled by something other than this hook (a page change, while this component stays on screen):
          // ask again, so the read never stays "loading" for good. A hook that cancelled its own read has moved on.
          if (!ctl.signal.aborted) setTick((t) => t + 1);
          return;
        }
        const err = asApiError(e, "GET", path);
        if (err.retryAfterS !== undefined) quietUntil.current = Date.now() + err.retryAfterS * 1000;
        const due = autoRetryAt(err, wasAuto, Date.now());
        // A failed re-ask keeps the earlier answer (shown stale under the failure line); an address that is no longer
        // served keeps nothing.
        setHeld((prev) => {
          const keep = !err.unavailable && prev.path === path;
          return { status: err.unavailable ? "unavailable" : "error", data: keep ? prev.data : undefined, error: err, scoped: keep ? prev.scoped : null, retryAt: due, path, key };
        });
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

  if (!samePath) return { status, data: undefined, error: null, stale: false, scoped: null, refreshing: false, retryAt: null, reload };
  return { status, data: held.data, error: held.error, stale: status === "error" && held.data !== undefined, scoped: held.scoped, refreshing, retryAt, reload };
}

/* ═══════════════════ live views: a stream, with polling when it goes quiet ═══════════════════ */

export interface LiveResource<T> extends Resource<T> {
  /** "stream": the event stream is open; "polling": it went quiet (no keepalive for 30 s) or was lost, so the view asks every `pollMs`. */
  live: "stream" | "polling";
  pollMs: number;
}

/**
 * A view kept current by a server-sent event stream (the inbox, a run): `path` is read with useResource, and each
 * event on `streamPath` asks it again. The service sends a keepalive comment every 15 s of silence; when nothing at
 * all arrives for 30 s (two missed keepalives: a buffering or refusing proxy in between) or the stream ends, the view
 * switches to polling `path` every `pollMs` (paused while the tab is hidden, as every poll is) and says so in one line
 * (`LiveLine` in components/shell/states.tsx). It stays on polling until the page is opened again.
 */
export function useLive<T = unknown>(path: string | null, streamPath: string | null, read: ((body: unknown) => T) | undefined, opts: { pollMs: number; scope?: "page" | "app" }): LiveResource<T> {
  const [live, setLive] = useState<"stream" | "polling">("stream");
  const resource = useResource<T>(path, read, { scope: opts.scope, pollMs: live === "polling" ? opts.pollMs : undefined });
  const { reload } = resource;
  useEffect(() => {
    if (live !== "stream" || path === null || streamPath === null) return;
    const ctl = new AbortController();
    const fallBack = () => {
      if (ctl.signal.aborted) return;
      ctl.abort();
      setLive("polling");
    };
    const watch = new KeepaliveWatch(fallBack);
    openStream(streamPath, { signal: ctl.signal })
      .then((body) => readEvents(body, () => reload(), () => watch.touch()))
      .then(fallBack, (e: unknown) => {
        if (!isAbort(e)) fallBack();
      })
      .finally(() => watch.stop());
    return () => {
      watch.stop();
      ctl.abort();
    };
  }, [live, path, streamPath, reload]);
  return { ...resource, live, pollMs: opts.pollMs };
}
