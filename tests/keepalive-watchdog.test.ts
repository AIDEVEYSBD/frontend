import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";
import { useLive, type LiveResource } from "@/components/shell/resource";
import { LiveLine } from "@/components/shell/states";
import { KeepaliveWatch } from "@/lib/api/sse";

/**
 * W-shell-29 (O-50-shell, REQ-049): a live view on a server-sent event stream falls back to polling after 30 s with
 * nothing on the stream (two missed 15 s keepalives), says so in one line, and its polling pauses while the tab is
 * hidden. useLive mounted for real (react-dom's client renderer, timers faked) against a stub document.
 */

type Listener = () => void;
class StubTarget {
  private listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, fn: Listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: Listener) {
    this.listeners.get(type)?.delete(fn);
  }
  dispatch(type: string) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn();
  }
}
class StubDocument extends StubTarget {
  nodeType = 9;
  visibilityState: "visible" | "hidden" = "visible";
}
class StubElement extends StubTarget {
  nodeType = 1;
  nodeName = "DIV";
  tagName = "DIV";
  constructor(public ownerDocument: StubDocument) {
    super();
  }
}

const g = globalThis as unknown as Record<string, unknown>;
let doc: StubDocument;
let root: Root;
let seen: LiveResource<unknown>;
let reads: number;
let streamOpens: number;
let push: (text: string) => void;

function mount() {
  reads = 0;
  streamOpens = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/inbox/stream") {
        streamOpens += 1;
        const encoder = new TextEncoder();
        let ctl!: ReadableStreamDefaultController<Uint8Array>;
        const body = new ReadableStream<Uint8Array>({ start: (c) => void (ctl = c) });
        init?.signal?.addEventListener("abort", () => ctl.error(new DOMException("aborted", "AbortError")));
        push = (text) => ctl.enqueue(encoder.encode(text));
        return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      reads += 1;
      return new Response(JSON.stringify({ can_answer: reads }), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  function Probe() {
    seen = useLive<unknown>("/api/inbox/counts", "/api/inbox/stream", undefined, { pollMs: 10_000, scope: "app" });
    return null;
  }
  root = createRoot(new StubElement(doc) as unknown as HTMLElement);
  act(() => root.render(createElement(Probe)));
}

async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  doc = new StubDocument();
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.document = doc;
  g.window = globalThis;
  g.HTMLIFrameElement = class {};
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete g.document;
  delete g.window;
  delete g.HTMLIFrameElement;
});

describe("the keepalive watchdog", () => {
  it("no keepalive in 30 s switches to polling at the view's interval, and says so in one line", async () => {
    mount();
    await wait(0);
    expect(seen.live).toBe("stream");
    expect(streamOpens).toBe(1);
    expect(reads).toBe(1);
    await wait(29_000);
    expect(seen.live).toBe("stream");
    await wait(1_100);
    expect(seen.live).toBe("polling");
    await wait(10_000);
    expect(reads).toBe(2);
    await wait(10_000);
    expect(reads).toBe(3);
    expect(renderToStaticMarkup(createElement(LiveLine, { pollMs: seen.pollMs }))).toContain("Live updates stopped; checking every 10 s.");
  });

  it("a keepalive comment resets the watch; an event asks the view again", async () => {
    mount();
    await wait(0);
    for (let i = 0; i < 4; i += 1) {
      await wait(15_000);
      push(": keepalive\n\n");
    }
    await wait(0);
    expect(seen.live).toBe("stream");
    expect(reads).toBe(1);
    push('event: changed\ndata: {"kind":"gate"}\n\n');
    await wait(0);
    expect(reads).toBe(2);
    await wait(31_000);
    expect(seen.live).toBe("polling");
  });

  it("polling pauses while the tab is hidden", async () => {
    mount();
    await wait(30_100);
    expect(seen.live).toBe("polling");
    const before = reads;
    doc.visibilityState = "hidden";
    act(() => doc.dispatch("visibilitychange"));
    await wait(60_000);
    expect(reads).toBe(before);
    doc.visibilityState = "visible";
    act(() => doc.dispatch("visibilitychange"));
    await wait(0);
    expect(reads).toBe(before + 1);
  });

  it("the watch fires once, and never after stop()", async () => {
    let fired = 0;
    const w = new KeepaliveWatch(() => (fired += 1), 30_000);
    await vi.advanceTimersByTimeAsync(20_000);
    w.touch();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fired).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fired).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fired).toBe(1);
    const s = new KeepaliveWatch(() => (fired += 1), 30_000);
    s.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fired).toBe(1);
  });
});
