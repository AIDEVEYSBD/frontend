import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useResource, type Resource, type ResourceOptions } from "@/components/shell/resource";
import { startNavigation } from "@/lib/api/shell";

/**
 * useResource mounted for real (react-dom's client renderer, timers faked), against a stub of the few DOM parts a
 * hook that renders nothing touches: the container's event listeners and the document's visibility. The retry, poll
 * and hidden-tab rules live in how the hook's effects run together, which the pure helpers alone do not show.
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
let seen: Resource<unknown>;
let calls: string[];

function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function mount(path: string, reply: () => Response, opts: ResourceOptions = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(String(url));
      return reply();
    }),
  );
  function Probe() {
    seen = useResource<unknown>(path, undefined, opts);
    return null;
  }
  const container = new StubElement(doc);
  root = createRoot(container as unknown as HTMLElement);
  act(() => root.render(createElement(Probe)));
}

/** Advance faked time and let the answers that land in it settle. */
async function wait(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function setVisible(visible: boolean) {
  doc.visibilityState = visible ? "visible" : "hidden";
  act(() => doc.dispatch("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  doc = new StubDocument();
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.document = doc;
  g.window = globalThis;
  g.HTMLIFrameElement = class {};
  calls = [];
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete g.document;
  delete g.window;
  delete g.HTMLIFrameElement;
});

describe("useResource, mounted", () => {
  it("retries a busy answer exactly once, after its Retry-After, then leaves the failure with Try again", async () => {
    mount("/api/zz/busy", () => answer(503, { error: "the service is busy" }, { "retry-after": "2" }));
    await wait(0);
    expect(calls).toHaveLength(1);
    expect(seen.status).toBe("error");
    expect(seen.retryAt).not.toBeNull();
    await wait(1900);
    expect(calls).toHaveLength(1);
    await wait(200);
    expect(calls).toHaveLength(2);
    expect(seen.retryAt ?? null).toBeNull();
    await wait(20_000);
    expect(calls).toHaveLength(2);
    expect(seen.status).toBe("error");
    expect(seen.error?.text).toBe("the service is busy");
    // Try again after the spent retry: one request, which earns one new automatic retry, then nothing.
    act(() => seen.reload());
    await wait(0);
    expect(calls).toHaveLength(3);
    await wait(2100);
    expect(calls).toHaveLength(4);
    await wait(20_000);
    expect(calls).toHaveLength(4);
  });

  it("holds the busy retry while the tab is hidden and asks once when it is visible again", async () => {
    mount("/api/zz/busy", () => answer(503, { error: "the service is busy" }, { "retry-after": "2" }));
    await wait(0);
    setVisible(false);
    await wait(6000);
    expect(calls).toHaveLength(1);
    setVisible(true);
    await wait(0);
    expect(calls).toHaveLength(2);
    await wait(10_000);
    expect(calls).toHaveLength(2);
  });

  it("stops polling for good once the address answers that it is not served", async () => {
    mount("/api/inbox/counts", () => answer(404, { error: "this service has no address GET /api/inbox/counts" }), { pollMs: 10_000 });
    await wait(0);
    expect(seen.status).toBe("unavailable");
    await wait(30_000);
    expect(calls).toHaveLength(1);
  });

  it("polls while visible, not while hidden, and keeps a failure on screen while it asks again", async () => {
    mount("/api/inbox/counts", () => answer(500, { error: "the database did not answer" }), { pollMs: 10_000 });
    await wait(0);
    expect(seen.status).toBe("error");
    await wait(10_000);
    expect(calls).toHaveLength(2);
    setVisible(false);
    await wait(30_000);
    expect(calls).toHaveLength(2);
    // The poll that fires on becoming visible: while it is in flight the failure stays, marked as refreshing.
    let during: Resource<unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (url: string) =>
          new Promise<Response>((resolve) => {
            calls.push(String(url));
            during = seen;
            setTimeout(() => resolve(answer(500, { error: "the database did not answer" })), 50);
          }),
      ),
    );
    setVisible(true);
    await wait(0);
    expect(calls).toHaveLength(3);
    expect(seen.status).toBe("error");
    expect(seen.refreshing).toBe(true);
    expect(during).not.toBeNull();
    await wait(60);
    expect(seen.refreshing).toBe(false);
    expect(seen.error?.text).toBe("the database did not answer");
  });

  it("keeps data on screen through a reload and answers ready", async () => {
    let n = 0;
    mount("/api/zz/list", () => answer(200, [++n]));
    await wait(0);
    expect(seen.data).toEqual([1]);
    act(() => seen.reload());
    expect(seen.refreshing).toBe(true);
    expect(seen.data).toEqual([1]);
    await wait(0);
    expect(seen.data).toEqual([2]);
    expect(seen.refreshing).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it("a failed re-ask keeps the rows it had, marked stale, until an ask succeeds (W-shell-34)", async () => {
    let n = 0;
    mount("/api/zz/stale", () => (++n === 2 ? answer(500, { error: "the database did not answer" }) : answer(200, [n])), { pollMs: 10_000 });
    await wait(0);
    expect(seen.data).toEqual([1]);
    expect(seen.stale).toBe(false);
    await wait(10_000);
    expect(seen.status).toBe("error");
    expect(seen.error?.text).toBe("the database did not answer");
    expect(seen.data).toEqual([1]);
    expect(seen.stale).toBe(true);
    await wait(10_000);
    expect(seen.status).toBe("ready");
    expect(seen.data).toEqual([3]);
    expect(seen.stale).toBe(false);
  });

  it("passes the list answer's scoped flag through (W-shell-28)", async () => {
    mount("/api/zz/scoped", () => answer(200, { items: [], scoped: true }));
    await wait(0);
    expect(seen.scoped).toBe(true);
  });
});

describe("a read cancelled from outside (W-shell-62)", () => {
  /** A fetch that hangs until its signal aborts, then rejects with AbortError; later calls answer at once. */
  function hangFirst(body: unknown) {
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        calls.push(String(url));
        n += 1;
        if (n > 1) return Promise.resolve(answer(200, body));
        return new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        });
      }),
    );
  }

  it("a page read aborted by a page change, its component still mounted, asks again and reaches ready", async () => {
    startNavigation("/w62-first");
    hangFirst({ rows: [1] });
    function Probe() {
      seen = useResource<unknown>("/api/w62", undefined, {});
      return null;
    }
    root = createRoot(new StubElement(doc) as unknown as HTMLElement);
    act(() => root.render(createElement(Probe)));
    await wait(0);
    expect(seen.status).toBe("loading");
    act(() => startNavigation("/w62-second"));
    await wait(0);
    await wait(0);
    expect(calls).toEqual(["/api/w62", "/api/w62"]);
    expect(seen.status).toBe("ready");
    expect(seen.data).toEqual({ rows: [1] });
  });

  it("a hook that cancelled its own read (its address changed) does not ask the old address again", async () => {
    startNavigation("/w62-third");
    hangFirst({ rows: [2] });
    let path = "/api/w62-old";
    function Probe() {
      seen = useResource<unknown>(path, undefined, {});
      return null;
    }
    root = createRoot(new StubElement(doc) as unknown as HTMLElement);
    act(() => root.render(createElement(Probe)));
    await wait(0);
    path = "/api/w62-new";
    act(() => root.render(createElement(Probe)));
    await wait(0);
    await wait(0);
    expect(calls).toEqual(["/api/w62-old", "/api/w62-new"]);
    expect(seen.status).toBe("ready");
  });
});
