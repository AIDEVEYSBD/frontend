/**
 * Mounting onboarding's hooks for real in the node test environment (react-dom's client renderer, timers faked), against
 * a stub of the few DOM parts a hook that renders nothing touches: the container's event listeners and the document's
 * visibility. The same harness as tests/onboarding-mounted.test.ts, shared by the wave 3 cases.
 */
import { vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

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
  count(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

/** A document that reads as hidden the way a backgrounded tab does: `hidden` and `visibilityState` both. */
export class StubDocument extends StubTarget {
  nodeType = 9;
  visibilityState: "visible" | "hidden" = "visible";
  get hidden(): boolean {
    return this.visibilityState === "hidden";
  }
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
const teardowns: (() => void)[] = [];

export interface Stage {
  doc: StubDocument;
  /** The window's listeners (when the node global has none of its own). */
  win: { dispatch: (type: string) => void; count: (type: string) => number };
  calls: string[];
  /** Answer every fetch with `reply(url, method)`; each call's URL (as given) is recorded in `calls`. */
  serve: (reply: (url: string, method: string) => Response | Promise<Response>) => void;
  /** Mount a component (a probe that renders null). */
  mount: (el: ReturnType<typeof createElement>) => void;
  /** Re-render the mounted root with a new element (new props). */
  rerender: (el: ReturnType<typeof createElement>) => void;
  /** Advance faked time and let the answers that land in it settle. */
  wait: (ms: number) => Promise<void>;
  setVisible: (visible: boolean) => void;
  unmount: () => void;
}

export function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-request-id": "req-test" } });
}

/** Set the stage up (call in beforeEach) and hand back its controls; `teardown` (afterEach) puts every global back. */
export function stage(): Stage {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  const doc = new StubDocument();
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.document = doc;
  g.window = globalThis;
  g.HTMLIFrameElement = class {};
  // The window's own listeners (focus, for instance), where the node global has none.
  const win = new StubTarget();
  const added = typeof g.addEventListener !== "function";
  if (added) {
    g.addEventListener = win.addEventListener.bind(win);
    g.removeEventListener = win.removeEventListener.bind(win);
    teardowns.push(() => {
      delete g.addEventListener;
      delete g.removeEventListener;
    });
  }
  let root: Root | null = null;
  const calls: string[] = [];
  const s: Stage = {
    doc,
    win,
    calls,
    serve: (reply) =>
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input instanceof Request ? input.url : input);
          calls.push(url);
          return reply(url, (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase());
        }),
      ),
    mount: (el) => {
      root = createRoot(new StubElement(doc) as unknown as HTMLElement);
      act(() => root!.render(el));
    },
    rerender: (el) => act(() => root!.render(el)),
    wait: async (ms) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    },
    setVisible: (visible) => {
      doc.visibilityState = visible ? "visible" : "hidden";
      act(() => doc.dispatch("visibilitychange"));
    },
    unmount: () => {
      if (root) act(() => root!.unmount());
      root = null;
    },
  };
  teardowns.push(() => s.unmount());
  return s;
}

export function teardown(): void {
  while (teardowns.length) teardowns.pop()!();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete g.document;
  delete g.window;
  delete g.HTMLIFrameElement;
}
