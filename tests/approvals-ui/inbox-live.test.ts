import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import type { Root } from "react-dom/client";

/* W3-approvals-ui-16: the inbox reads the service's stream (I2 frame format: `event: inbox` with
   {at, total, can_answer, by_kind, scoped, added, gone, changed}; a keepalive comment every 15 s; `event: end`), falls
   back to polling GET /api/inbox/counts every 10 s after two missed keepalives, and holds no stream and no poll while
   the tab is hidden. W3-approvals-ui-14: the first load reads GET /api/inbox and no facts list.
   W3-approvals-ui-18: the deadlines-paused line. The hook is mounted for real (react-dom client renderer over a stub
   document, timers faked). */

import { COUNTS_EVERY_MS, QUICK_ENDS, QUICK_MS, REOPEN_MS, STREAM_RETRY_MS, badgeKey, frameOf, useInboxLive, withoutGone, type InboxLive } from "@/components/inbox/live";
import { DEADLINES_PAUSED_LINE, DeadlinesPausedLine } from "@/components/inbox/inbox-page";
import { mount, pass, stage, unstage, type StubDocument } from "./mount";
import { listing, served } from "./i2-inbox";

let doc: StubDocument;
let root: Root | null = null;
let live: InboxLive | null = null;
/** Where the probe hands its hook's value each render (a setter, so the component reassigns nothing outside itself). */
const seen = (l: InboxLive) => {
  live = l;
};
const calls: string[] = [];
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const count = (path: string) => calls.filter((u) => u === path).length;
const STREAM = "/api/inbox/stream?for_s=300";

/** The open streams' writers: a test pushes frames into the newest one. */
const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
const enc = new TextEncoder();
const push = (text: string) => act(() => streams[streams.length - 1].enqueue(enc.encode(text)));
const frame = (data: Record<string, unknown>) => `event: inbox\ndata: ${JSON.stringify({ at: "2026-12-11T10:00:00Z", total: 0, can_answer: 0, by_kind: {}, scoped: false, added: [], gone: [], changed: [], ...data })}\n\n`;

let inboxItems: Record<string, unknown>[] = [];
let counts: Record<string, unknown> = { total: 0 };
let streamAnswer: "stream" | "refuse" = "stream";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  doc = stage();
  calls.length = 0;
  streams.length = 0;
  inboxItems = [served("run_gate", "r1"), served("peer", "p1")];
  counts = { total: 2 };
  streamAnswer = "stream";
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (url.startsWith("/api/inbox/stream")) {
      if (streamAnswer === "refuse") return new Response(JSON.stringify({ error: "not built: the stream" }), { status: 501, headers: { "content-type": "application/json" } });
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          streams.push(c);
          init?.signal?.addEventListener("abort", () => {
            try {
              c.error(new DOMException("aborted", "AbortError"));
            } catch {
              /* already closed */
            }
          });
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    const body = url === "/api/inbox/counts" ? counts : url === "/api/inbox" ? listing(inboxItems) : { error: `unexpected ${url}` };
    return new Response(JSON.stringify(body), { status: url === "/api/inbox" || url === "/api/inbox/counts" ? 200 : 500, headers: { "content-type": "application/json" } });
  });
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  live = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  unstage();
});

const Probe = () => {
  seen(useInboxLive());
  return null;
};

const ids = () => (live?.read?.items ?? []).map((i) => `${i.kind}:${i.id}`);

describe("the inbox stream (W3-approvals-ui-16)", () => {
  it("first load: the stream's first frame makes the one read of GET /api/inbox, and no facts list is read (W3-approvals-ui-14)", async () => {
    root = mount(doc, Probe);
    await pass(0, advance);
    expect(calls).toEqual(["/api/inbox/stream?for_s=300"]);
    await push(frame({ total: 2, added: [{ kind: "run_gate", id: "r1" }, { kind: "peer", id: "p1" }] }));
    await pass(0, advance);
    expect(calls).toEqual(["/api/inbox/stream?for_s=300", "/api/inbox"]);
    expect(ids()).toEqual(["run_gate:r1", "peer:p1"]);
    expect(live?.mode).toBe("stream");
  });

  it("an added item appears without a poll; a gone one leaves at once, with no read", async () => {
    root = mount(doc, Probe);
    await pass(0, advance);
    await push(frame({ total: 2, added: [{ kind: "run_gate", id: "r1" }, { kind: "peer", id: "p1" }] }));
    await pass(0, advance);
    inboxItems = [...inboxItems, served("policy_change", "pc-9")];
    await push(frame({ total: 3, added: [{ kind: "policy_change", id: "pc-9" }] }));
    await pass(0, advance);
    expect(ids()).toContain("policy_change:pc-9");
    expect(count("/api/inbox")).toBe(2);
    expect(count("/api/inbox/counts")).toBe(0);
    await push(frame({ total: 2, gone: [{ kind: "peer", id: "p1" }] }));
    await pass(0, advance);
    expect(ids()).not.toContain("peer:p1");
    expect(count("/api/inbox")).toBe(2);
  });

  it("keepalives hold the stream; two missed keepalives switch to counts polling every 10 s", async () => {
    root = mount(doc, Probe);
    await pass(0, advance);
    await push(frame({ total: 2, added: [{ kind: "run_gate", id: "r1" }] }));
    for (let n = 0; n < 4; n++) {
      await pass(15_000, advance);
      await push(": keepalive 2026-12-11T10:00:15Z\n\n");
    }
    expect(live?.mode).toBe("stream");
    expect(count("/api/inbox/counts")).toBe(0);
    await pass(30_000, advance);
    expect(live?.mode).toBe("polling");
    const before = count("/api/inbox/counts");
    await pass(COUNTS_EVERY_MS, advance);
    expect(count("/api/inbox/counts")).toBe(before + 1);
    // A changed count reads the inbox again.
    const reads = count("/api/inbox");
    counts = { total: 5 };
    await pass(COUNTS_EVERY_MS, advance);
    expect(count("/api/inbox")).toBe(reads + 1);
  });

  it("a stream the service refuses falls back to counts polling at once", async () => {
    streamAnswer = "refuse";
    root = mount(doc, Probe);
    await pass(0, advance);
    expect(live?.mode).toBe("polling");
    // The badge is taken just before the inbox is read, so an unchanged badge reads nothing more.
    expect(calls.slice(1)).toEqual(["/api/inbox/counts", "/api/inbox"]);
    await pass(COUNTS_EVERY_MS, advance);
    expect(count("/api/inbox/counts")).toBe(2);
    expect(count("/api/inbox")).toBe(1);
  });

  it("event: end opens the next stream after the service's reconnect time (V2-02)", async () => {
    root = mount(doc, Probe);
    await pass(0, advance);
    await push(`event: end\ndata: {"at":"2026-12-11T10:05:00Z","reconnect":true}\n\n`);
    await act(() => streams[0].close());
    await pass(REOPEN_MS - 1, advance);
    expect(count("/api/inbox/stream?for_s=300")).toBe(1);
    await pass(1, advance);
    expect(count("/api/inbox/stream?for_s=300")).toBe(2);
    expect(live?.mode).toBe("stream");
  });

  it("a stream that ends at once is reopened only after the reconnect time; three quick ends in a row poll instead (V2-02)", async () => {
    root = mount(doc, Probe);
    await pass(0, advance);
    for (let n = 0; n < QUICK_ENDS; n++) {
      // The verifier's repro: each stream sends its first frame and ends at once.
      await push(frame({ total: 2 }));
      await act(() => streams[n].close());
      await pass(0, advance);
      expect(count(STREAM)).toBe(n + 1);
      if (n < QUICK_ENDS - 1) {
        expect(live?.mode).toBe("stream");
        await pass(REOPEN_MS, advance);
        expect(count(STREAM)).toBe(n + 2);
      }
    }
    expect(live?.mode).toBe("polling");
    // One inbox read per stream's first frame, and polling's one read on starting: no more.
    expect(count("/api/inbox")).toBe(QUICK_ENDS + 1);
    expect(count(STREAM)).toBe(QUICK_ENDS);
    // Polling tries the stream again after its retry time, not before.
    await pass(STREAM_RETRY_MS - 1, advance);
    expect(count(STREAM)).toBe(QUICK_ENDS);
    await pass(1, advance);
    expect(count(STREAM)).toBe(QUICK_ENDS + 1);
  });

  it("a stream that lived its time resets the count of quick ends (V2-02)", async () => {
    root = mount(doc, Probe);
    await pass(0, advance);
    const quickEnd = async () => {
      await push(frame({ total: 2 }));
      await act(() => streams[streams.length - 1].close());
      await pass(REOPEN_MS, advance);
    };
    for (let n = 0; n < QUICK_ENDS - 1; n++) await quickEnd();
    // A healthy stream: keepalives every 15 s past QUICK_MS, then `event: end`.
    await push(frame({ total: 2 }));
    for (let t = 0; t <= QUICK_MS; t += 15_000) {
      await pass(15_000, advance);
      await push(": keepalive 2026-12-11T10:02:00Z\n\n");
    }
    await push(`event: end\ndata: {"at":"2026-12-11T10:05:00Z","reconnect":true}\n\n`);
    await act(() => streams[streams.length - 1].close());
    await pass(REOPEN_MS, advance);
    for (let n = 0; n < QUICK_ENDS - 1; n++) await quickEnd();
    expect(live?.mode).toBe("stream");
    expect(count(STREAM)).toBe(2 * (QUICK_ENDS - 1) + 2);
  });

  it("hidden while waiting to reopen: nothing opens; shown again, the stream opens at once (V2-02)", async () => {
    root = mount(doc, Probe);
    await pass(0, advance);
    await act(() => streams[0].close());
    await pass(0, advance);
    doc.set("hidden");
    calls.length = 0;
    await pass(3 * REOPEN_MS, advance);
    expect(calls).toEqual([]);
    doc.set("visible");
    await pass(0, advance);
    expect(calls).toEqual([STREAM]);
  });

  it("hidden and shown again while waiting to reopen: one stream opens, not a second when the wait runs out (V2-02)", async () => {
    root = mount(doc, Probe);
    await pass(0, advance);
    await act(() => streams[0].close());
    await pass(1_000, advance);
    doc.set("hidden");
    doc.set("visible");
    await pass(0, advance);
    expect(count(STREAM)).toBe(2);
    await pass(2 * REOPEN_MS, advance);
    expect(count(STREAM)).toBe(2);
  });

  it("unmounted while waiting to reopen: nothing opens (V2-02)", async () => {
    root = mount(doc, Probe);
    await pass(0, advance);
    await act(() => streams[0].close());
    await pass(0, advance);
    act(() => root!.unmount());
    root = null;
    calls.length = 0;
    await pass(3 * REOPEN_MS, advance);
    expect(calls).toEqual([]);
  });

  it("hidden: no stream and no poll; shown again, the stream reopens", async () => {
    root = mount(doc, Probe);
    await pass(0, advance);
    doc.set("hidden");
    calls.length = 0;
    await pass(120_000, advance);
    expect(calls).toEqual([]);
    expect(live?.mode).toBe("stream");
    doc.set("visible");
    await pass(0, advance);
    expect(calls).toEqual(["/api/inbox/stream?for_s=300"]);
  });

  it("hidden while polling: no poll", async () => {
    streamAnswer = "refuse";
    root = mount(doc, Probe);
    await pass(0, advance);
    doc.set("hidden");
    calls.length = 0;
    await pass(60_000, advance);
    expect(calls).toEqual([]);
  });

  it("an empty inbox: the stream's first frame lists nothing and is still read, so the page learns nothing waits (V1-01)", async () => {
    inboxItems = [];
    counts = { total: 0 };
    root = mount(doc, Probe);
    await pass(0, advance);
    // I2's first frame for an empty inbox (api/routes/approvals.py inbox_stream: seen starts as None, every list empty).
    await push(frame({ total: 0 }));
    await pass(0, advance);
    expect(calls).toEqual(["/api/inbox/stream?for_s=300", "/api/inbox"]);
    expect(live?.read).not.toBeNull();
    expect(live?.read?.items).toEqual([]);
    expect(live?.mode).toBe("stream");
  });

  it("only the first frame of a stream is read when it lists nothing; each new stream's first frame is read again (V1-01)", async () => {
    inboxItems = [];
    counts = { total: 0 };
    root = mount(doc, Probe);
    await pass(0, advance);
    await push(frame({ total: 0 }));
    await pass(0, advance);
    await push(frame({ total: 0 }));
    await pass(0, advance);
    expect(count("/api/inbox")).toBe(1);
    await push(`event: end\ndata: {"at":"2026-12-11T10:05:00Z","reconnect":true}\n\n`);
    await act(() => streams[0].close());
    await pass(REOPEN_MS, advance);
    await push(frame({ total: 0 }));
    await pass(0, advance);
    expect(count("/api/inbox/stream?for_s=300")).toBe(2);
    expect(count("/api/inbox")).toBe(2);
  });

  it("polling: one item answered while another of the same kind arrives is caught when the stream is tried again (V1-07)", async () => {
    streamAnswer = "refuse";
    inboxItems = [served("run_gate", "r1")];
    counts = { total: 1, can_answer: 1, by_kind: { run_gate: 1 }, scoped: false };
    root = mount(doc, Probe);
    await pass(0, advance);
    expect(ids()).toEqual(["run_gate:r1"]);
    // r1 answered, r2 arrives: the badge is the same, so polling alone cannot see it.
    inboxItems = [served("run_gate", "r2")];
    await pass(COUNTS_EVERY_MS, advance);
    expect(ids()).toEqual(["run_gate:r1"]);
    // The stream is tried again; the service now serves it, and its first frame reads the inbox.
    streamAnswer = "stream";
    await pass(STREAM_RETRY_MS - COUNTS_EVERY_MS, advance);
    expect(live?.mode).toBe("stream");
    await push(frame({ total: 1, added: [{ kind: "run_gate", id: "r2" }] }));
    await pass(0, advance);
    expect(ids()).toEqual(["run_gate:r2"]);
    // Back on the stream (its keepalives arriving): no more counts polling.
    const polled = count("/api/inbox/counts");
    for (let n = 0; n < 3; n++) {
      await pass(15_000, advance);
      await push(": keepalive 2026-12-11T10:02:00Z\n\n");
    }
    expect(count("/api/inbox/counts")).toBe(polled);
    expect(live?.mode).toBe("stream");
  });

  it("polling: a stream still refused on its retry reads the inbox and polls again (V1-07)", async () => {
    streamAnswer = "refuse";
    inboxItems = [served("run_gate", "r1")];
    counts = { total: 1, can_answer: 1, by_kind: { run_gate: 1 }, scoped: false };
    root = mount(doc, Probe);
    await pass(0, advance);
    inboxItems = [served("run_gate", "r2")];
    await pass(STREAM_RETRY_MS, advance);
    expect(count("/api/inbox/stream?for_s=300")).toBe(2);
    expect(live?.mode).toBe("polling");
    expect(ids()).toEqual(["run_gate:r2"]);
  });

  it("polling: a change of kind or of answerability with the same total reads the inbox (V1-07)", async () => {
    streamAnswer = "refuse";
    counts = { total: 2, can_answer: 2, by_kind: { run_gate: 1, peer: 1 }, scoped: false };
    root = mount(doc, Probe);
    await pass(0, advance);
    const reads = count("/api/inbox");
    counts = { total: 2, can_answer: 2, by_kind: { run_gate: 2 }, scoped: false };
    await pass(COUNTS_EVERY_MS, advance);
    expect(count("/api/inbox")).toBe(reads + 1);
    counts = { total: 2, can_answer: 1, by_kind: { run_gate: 2 }, scoped: false };
    await pass(COUNTS_EVERY_MS, advance);
    expect(count("/api/inbox")).toBe(reads + 2);
    expect(badgeKey({ total: 1, by_kind: { b: 1, a: 2 } })).toBe(badgeKey({ by_kind: { a: 2, b: 1 }, total: 1 }));
  });

  it("reads the frame as I2 sends it", () => {
    expect(frameOf(frame({ total: 3, added: [{ kind: "peer", id: "p" }], gone: [{ kind: "x", id: "y" }], changed: [] }).split("data: ")[1].trim())).toEqual({ total: 3, added: [{ kind: "peer", id: "p" }], gone: [{ kind: "x", id: "y" }], changed: [] });
    expect(frameOf("not json")).toBeNull();
    const r = { failure: "", kinds: [], items: [{ kind: "peer", id: "p" }, { kind: "peer", id: "q" }] as never, scoped: null, deadlinesPaused: false, retryAfterS: 0 };
    expect(withoutGone(r, [{ kind: "peer", id: "p" }]).items.map((i) => i.id)).toEqual(["q"]);
  });

  it("the page reads the inbox through this hook only: no polling loop of its own and no facts lists", () => {
    const src = readFileSync("components/inbox/inbox-page.tsx", "utf8");
    expect(src).toContain("useInboxLive()");
    expect(src).not.toMatch(/setTimeout\(cycle|readInbox\(/);
    expect(readFileSync("lib/api/approvals-ui.ts", "utf8")).not.toMatch(/SOURCES|LIST_EVERY_MS|withFacts|answeredItems/);
  });
});

describe("deadlines paused (W3-approvals-ui-18)", () => {
  it("one short line for deadlines_paused: true, nothing for false", () => {
    expect(renderToStaticMarkup(createElement(DeadlinesPausedLine, { paused: true }))).toContain(DEADLINES_PAUSED_LINE);
    expect(renderToStaticMarkup(createElement(DeadlinesPausedLine, { paused: false }))).toBe("");
    expect(readFileSync("components/inbox/inbox-page.tsx", "utf8")).toContain("<DeadlinesPausedLine paused={read?.deadlinesPaused === true} />");
  });
});
