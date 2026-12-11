import { Fragment, act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { vi } from "vitest";

/**
 * What the Security area's tests share: answers shaped as the service gives them, a fetch stub that records what was
 * asked, text of a static render, and hooks mounted for real (react-dom's client renderer) against a stub of the few
 * DOM parts a component that renders nothing touches, the way tests/shell-resource.test.ts mounts useResource.
 */

export const answer = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-request-id": "req-test", ...headers } });

export type Asked = { url: string; method: string; body: unknown };

/** Stub fetch: `reply` answers each request; returns the list of what was asked. */
export function stubFetch(reply: (url: string, init: RequestInit) => Response | Promise<Response>): Asked[] {
  const asked: Asked[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | Request, init: RequestInit = {}) => {
      const u = typeof url === "string" ? url : url.url;
      asked.push({ url: u, method: String(init.method ?? (typeof url === "string" ? "GET" : url.method)), body: init.body === undefined ? undefined : JSON.parse(String(init.body)) });
      return reply(u, init);
    }),
  );
  return asked;
}

/** The visible text of a static render, entities decoded, whitespace collapsed. */
export function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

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

export class StubDocument extends StubTarget {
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

/** A page to mount hooks on: fake timers, a stub document, and a way to hide or show it. Call `close()` in afterEach. */
export function page() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  const doc = new StubDocument();
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.document = doc;
  g.window = globalThis;
  g.HTMLIFrameElement = class {};
  const roots: Root[] = [];
  return {
    doc,
    /** Mount components that render nothing (probes calling the hook under test). */
    mount(...probes: (() => null)[]) {
      const root = createRoot(new StubElement(doc) as unknown as HTMLElement);
      roots.push(root);
      act(() => root.render(createElement(Fragment, null, ...probes.map((p, i) => createElement(p, { key: i })))));
      return root;
    },
    /** Render one probe again with new props (a view switch). */
    rerender(root: Root, probe: () => null) {
      act(() => root.render(createElement(probe)));
    },
    async wait(ms: number) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    },
    setVisible(visible: boolean) {
      doc.visibilityState = visible ? "visible" : "hidden";
      act(() => doc.dispatch("visibilitychange"));
    },
    close() {
      for (const r of roots) act(() => r.unmount());
      vi.useRealTimers();
      vi.unstubAllGlobals();
      delete g.document;
      delete g.window;
      delete g.HTMLIFrameElement;
    },
  };
}
