"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, isAbort, openStream } from "@/lib/api/http";
import { KeepaliveWatch, readEvents, type SseEvent } from "@/lib/api/sse";
import { readInbox, type InboxRead } from "@/lib/api/approvals-ui";
import { tabHidden } from "@/lib/gates";

/**
 * The inbox kept current (W3-approvals-ui-16): the service's stream first, counts polling as the fallback, both through
 * the shell's layer (`openStream`, `readEvents`, `KeepaliveWatch`; `getJson`).
 *
 * - `GET /api/inbox/stream?for_s=300` (api/approvals.md 10.39): each `event: inbox` frame names the items `added`,
 *   `gone` and `changed`. An item gone is dropped from the rows at once; an item added or changed makes one read of
 *   `GET /api/inbox` (the frame carries ids only, and a row shows the item's facts). The first frame of each stream is
 *   always read, whatever it lists: for an empty inbox it lists nothing (api/routes/approvals.py `inbox_stream`), and
 *   the page must still learn that nothing waits. `event: end` ends the stream, and a new one opens REOPEN_MS later,
 *   the reconnect time the service's stream names (`retry: 10000`), as the browser's EventSource waits it.
 * - A stream that ends within QUICK_MS of opening is a quick end; QUICK_ENDS of them in a row switch to polling, so a
 *   stream that keeps ending at once is not reopened in a loop (nor its first frame read each time).
 * - Two missed 15 s keepalives (30 s of silence), or a stream that cannot be opened, switch to polling
 *   `GET /api/inbox/counts` every 10 s (CONTRACTS section 4 row 12); a changed badge (total, can_answer or any kind's
 *   count) reads the inbox again. Counts carry no item ids, so one item answered while another of the same kind
 *   arrives leaves the badge unchanged: every STREAM_RETRY_MS the stream is tried again, and its first frame reads the
 *   inbox. A stream that works again ends the polling; one that still fails reads the inbox and polls again.
 * - While the tab is hidden there is no stream and no poll; showing it reads again and reopens the stream.
 */

export const STREAM_PATH = "/api/inbox/stream?for_s=300";
export const COUNTS_PATH = "/api/inbox/counts";
export const COUNTS_EVERY_MS = 10_000;
/** While polling, how long before the stream is tried again (each try reads the inbox, so rows are never staler). */
export const STREAM_RETRY_MS = 60_000;
/**
 * After a stream ends, how long before the next one opens: the reconnect time the service's stream sends first
 * (`retry: 10000`, api/routes/approvals.py `inbox_stream`). The shell's parser (lib/api/sse.ts) does not hand `retry:`
 * lines on, so the value is held here; the new stream's first frame reads the inbox, so nothing is missed meanwhile.
 */
export const REOPEN_MS = 10_000;
/** A stream that ends sooner than this after opening (two keepalives' time; a healthy one lives `for_s`, 300 s) ended quickly. */
export const QUICK_MS = 30_000;
/** Quick ends in a row before the inbox falls back to polling (which tries the stream again after STREAM_RETRY_MS). */
export const QUICK_ENDS = 3;

type Key = { kind: string; id: string };

/** One `event: inbox` frame, read defensively; null when its data is not the frame's shape. */
export interface InboxFrame {
  total: number | null;
  added: Key[];
  gone: Key[];
  changed: Key[];
}

const keys = (v: unknown): Key[] =>
  Array.isArray(v) ? v.filter((x): x is Key => Boolean(x) && typeof (x as Key).kind === "string" && typeof (x as Key).id === "string").map((x) => ({ kind: x.kind, id: x.id })) : [];

export function frameOf(data: string): InboxFrame | null {
  try {
    const o = JSON.parse(data) as Record<string, unknown>;
    if (!o || typeof o !== "object") return null;
    return { total: typeof o.total === "number" ? o.total : null, added: keys(o.added), gone: keys(o.gone), changed: keys(o.changed) };
  } catch {
    return null;
  }
}

/** What a counts answer is compared by: every figure of the badge, so a change of kind or of answerability is seen. */
export function badgeKey(c: unknown): string {
  const o = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
  const byKind = o.by_kind && typeof o.by_kind === "object" ? Object.entries(o.by_kind as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)) : null;
  return JSON.stringify([typeof o.total === "number" ? o.total : null, typeof o.can_answer === "number" ? o.can_answer : null, byKind]);
}

/** The read with the items a frame names as gone taken out. */
export function withoutGone(read: InboxRead, gone: readonly Key[]): InboxRead {
  if (!gone.length) return read;
  const out = new Set(gone.map((g) => `${g.kind}:${g.id}`));
  return { ...read, items: read.items.filter((i) => !out.has(`${i.kind}:${i.id}`)) };
}

export interface InboxLive {
  read: InboxRead | null;
  /** Why the last read failed outright (a thrown error, not the inbox's own failure, which is `read.failure`). */
  error: string;
  /** Read the inbox again now (after an answer, or a 409). */
  reload: () => void;
  mode: "stream" | "polling";
}

export function useInboxLive(): InboxLive {
  const [read, setRead] = useState<InboxRead | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"stream" | "polling">("stream");
  // Reads never land out of order: only the latest started read is kept.
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const r = await readInbox();
      if (mine === seq.current) {
        setRead(r);
        setError("");
      }
    } catch (e) {
      if (!isAbort(e) && mine === seq.current) setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let ctl: AbortController | null = null;
    let watch: KeepaliveWatch | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let reopen: ReturnType<typeof setTimeout> | null = null;
    let quickEnds = 0;
    let lastBadge: string | null = null;

    const halt = () => {
      ctl?.abort();
      ctl = null;
      watch?.stop();
      watch = null;
      if (poll !== null) clearInterval(poll);
      poll = null;
      if (retry !== null) clearTimeout(retry);
      retry = null;
      if (reopen !== null) clearTimeout(reopen);
      reopen = null;
    };

    const fallBack = () => {
      if (stopped) return;
      halt();
      setMode("polling");
    };

    /** One stream's frame reader: its first frame is always read (an empty inbox's first frame lists nothing). */
    const frameReader = () => {
      let first = true;
      return (e: SseEvent) => {
        if (e.event !== "inbox") return;
        const f = frameOf(e.data);
        if (!f) return;
        const wasFirst = first;
        first = false;
        if (wasFirst || f.added.length || f.changed.length) void load();
        else if (f.gone.length) setRead((r) => (r ? withoutGone(r, f.gone) : r));
      };
    };

    /** A stream ended cleanly: open the next one after REOPEN_MS, or fall back to polling after QUICK_ENDS quick ends. */
    const ended = (openedAt: number) => {
      watch?.stop();
      watch = null;
      quickEnds = Date.now() - openedAt < QUICK_MS ? quickEnds + 1 : 0;
      if (quickEnds >= QUICK_ENDS) fallBack();
      else reopen = setTimeout(openOne, REOPEN_MS);
    };

    const openOne = () => {
      reopen = null;
      if (stopped || tabHidden()) return;
      const openedAt = Date.now();
      const mine = new AbortController();
      ctl = mine;
      watch = new KeepaliveWatch(fallBack);
      const onFrame = frameReader();
      openStream(STREAM_PATH, { signal: mine.signal })
        .then((body) => readEvents(body, onFrame, () => watch?.touch()))
        .then(() => {
          // `event: end` (or the server closed it): the next one opens after the reconnect time.
          if (!mine.signal.aborted && !stopped) ended(openedAt);
        })
        .catch((e) => {
          if (mine.signal.aborted || stopped) return;
          void e;
          fallBack();
        });
    };

    const pollCounts = async () => {
      if (stopped || tabHidden()) return;
      try {
        const badge = badgeKey(await getJson<unknown>(COUNTS_PATH));
        if (badge !== lastBadge) {
          lastBadge = badge;
          void load();
        }
      } catch (e) {
        if (!isAbort(e)) setError((e as Error).message);
      }
    };

    /** Polling's first step: the badge is taken just before the inbox is read, so the first poll reads again only on a real
     *  change. A counts failure still reads the inbox, whose own answer says what failed. */
    const primeThenLoad = async () => {
      try {
        lastBadge = badgeKey(await getJson<unknown>(COUNTS_PATH));
      } catch (e) {
        if (isAbort(e)) return;
      }
      if (!stopped) void load();
    };

    const start = () => {
      halt();
      if (stopped || tabHidden()) return;
      if (mode === "stream") openOne();
      else {
        void primeThenLoad();
        poll = setInterval(() => void pollCounts(), COUNTS_EVERY_MS);
        retry = setTimeout(() => {
          if (!stopped) setMode("stream");
        }, STREAM_RETRY_MS);
      }
    };

    const onVisible = () => {
      if (tabHidden()) halt();
      else start();
    };

    start();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      halt();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [mode, load]);

  return { read, error, reload: () => void load(), mode };
}
