import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import type { Root } from "react-dom/client";
import { QUICK_ENDS, REOPEN_MS, STREAM_RETRY_MS, useInboxLive } from "@/components/inbox/live";
import { mount, pass, stage, unstage, type StubDocument } from "./mount";
import { listing, served } from "./i2-inbox";

/* Verify-2's repro of N9 (W3-approvals-ui-V2-02), kept in the team suite: a 200 text/event-stream that sends the
   service's `retry: 10000` line and ends cleanly at once. Before the fix the hook reopened it with no delay (201 opens
   in zero faked milliseconds, and with a first frame per stream 201 reads of GET /api/inbox). Now each reopen waits
   REOPEN_MS, and QUICK_ENDS quick ends in a row fall back to polling, which tries the stream again after
   STREAM_RETRY_MS. Variant B: each stream sends its first frame before it ends, so each open also reads the inbox. */

let doc: StubDocument;
let root: Root | null = null;
const calls: string[] = [];
let withFrame = false;
const enc = new TextEncoder();
const opens = () => calls.filter((u) => u.startsWith("/api/inbox/stream")).length;
const reads = () => calls.filter((u) => u === "/api/inbox").length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  doc = stage();
  calls.length = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.startsWith("/api/inbox/stream")) {
      return new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(enc.encode("retry: 10000\n\n"));
            if (withFrame) c.enqueue(enc.encode(`event: inbox\ndata: ${JSON.stringify({ at: "x", total: 1, can_answer: 1, by_kind: {}, scoped: false, added: [], gone: [], changed: [] })}\n\n`));
            c.close();
          },
        }),
        { status: 200, headers: { "content-type": "text/event-stream" } },
      );
    }
    const body = url === "/api/inbox" ? listing([served("peer", "p1")]) : { total: 1, can_answer: 1, by_kind: { peer: 1 } };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  unstage();
});

const Probe = () => {
  useInboxLive();
  return null;
};

async function run(): Promise<{ atOnce: number; inTwoMinutes: number; readsInTwoMinutes: number }> {
  root = mount(doc, Probe);
  for (let k = 0; k < 3; k++) await pass(0, (ms: number) => vi.advanceTimersByTimeAsync(ms));
  const atOnce = opens();
  // A second at a time, so each state change renders as it happens (one long act would hold them to its end).
  for (let t = 0; t < 120; t++) await pass(1_000, (ms: number) => vi.advanceTimersByTimeAsync(ms));
  return { atOnce, inTwoMinutes: opens(), readsInTwoMinutes: reads() };
}

/* In two minutes: QUICK_ENDS opens REOPEN_MS apart (0, 10, 20 s), polling from 20 s, the stream tried again at 80 s and
   again QUICK_ENDS quick ends (80, 90, 100 s), polling from 100 s: 2 x QUICK_ENDS opens, and one inbox read per polling
   start, plus one per stream's first frame in variant B. Before the fix: 201 opens at once. */
const TIMES_ROUND = 2;

it("A: a stream that ends cleanly at once is not reopened in a loop", async () => {
  withFrame = false;
  expect(REOPEN_MS * (QUICK_ENDS - 1) * TIMES_ROUND + STREAM_RETRY_MS).toBeLessThan(120_000);
  const r = await run();
  expect(r.atOnce).toBe(1);
  expect(r.inTwoMinutes).toBe(TIMES_ROUND * QUICK_ENDS);
  expect(r.readsInTwoMinutes).toBe(TIMES_ROUND);
});

it("B: a stream that sends one frame and ends is not reopened in a loop, nor the inbox read in one", async () => {
  withFrame = true;
  const r = await run();
  expect(r.atOnce).toBe(1);
  expect(r.inTwoMinutes).toBe(TIMES_ROUND * QUICK_ENDS);
  expect(r.readsInTwoMinutes).toBe(TIMES_ROUND * QUICK_ENDS + TIMES_ROUND);
});
