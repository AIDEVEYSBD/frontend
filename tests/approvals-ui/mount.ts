/**
 * Mounting a hook for real in the node test environment: react-dom's client renderer over a stub document whose
 * visibility a test sets, with timers faked by the caller. The pattern of tests/keepalive-watchdog.test.ts, for the
 * approvals-ui hooks (useGates, useAttention, the inbox's live read). Components mounted here render nothing.
 */
import { act, createElement, type FunctionComponent } from "react";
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
}

export class StubDocument extends StubTarget {
  nodeType = 9;
  visibilityState: "visible" | "hidden" = "visible";
  /** Hide or show the tab, as the browser does: the state changes, then `visibilitychange` fires. */
  set(state: "visible" | "hidden") {
    this.visibilityState = state;
    act(() => this.dispatch("visibilitychange"));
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

/** Put the stub document and window in place; returns the document. Call `unstage` after. */
export function stage(): StubDocument {
  const doc = new StubDocument();
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.document = doc;
  g.window = globalThis;
  g.HTMLIFrameElement = class {};
  return doc;
}

export function unstage(): void {
  delete g.document;
  delete g.window;
  delete g.HTMLIFrameElement;
}

/** Mount a component that renders nothing (a probe calling the hook under test); returns its root. */
export function mount(doc: StubDocument, probe: FunctionComponent): Root {
  const root = createRoot(new StubElement(doc) as unknown as HTMLElement);
  act(() => root.render(createElement(probe)));
  return root;
}

/** Let `ms` of faked time pass, settling what it starts. */
export async function pass(ms: number, advance: (ms: number) => Promise<unknown>): Promise<void> {
  await act(async () => {
    await advance(ms);
  });
}
