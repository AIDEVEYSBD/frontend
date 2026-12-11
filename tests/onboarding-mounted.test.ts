import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BREAKERS_POLL_MS, useBreakersView } from "@/components/breakers";
import { useApprovalView } from "@/components/tool-servers";
import type { Resource } from "@/components/shell/resource";
import type { BreakersRead } from "@/lib/api/l7b";

/**
 * Onboarding's hooks mounted for real (react-dom's client renderer, timers faked), against a stub of the few DOM parts
 * a hook that renders nothing touches: the container's event listeners and the document's visibility. The node test
 * environment has no DOM, so the components that draw these hooks are not mounted; each component reads through the
 * hook exported here and nothing else (`Breakers` through `useBreakersView`, a tool server row through
 * `useApprovalView`).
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
  count(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

/** A document that reads as hidden the way a backgrounded tab does: `hidden` and `visibilityState` both. */
class StubDocument extends StubTarget {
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
let doc: StubDocument;
let root: Root | null;
let calls: string[];

function answer(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function serve(reply: (url: string) => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(String(url));
      return reply(String(url));
    }),
  );
}

function mount(el: ReturnType<typeof createElement>) {
  root = createRoot(new StubElement(doc) as unknown as HTMLElement);
  act(() => root!.render(el));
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
  root = null;
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete g.document;
  delete g.window;
  delete g.HTMLIFrameElement;
});

/* ═══════════════════ /breakers (W-onboarding-C-04) ═══════════════════ */

/** `GET /api/breakers` as agentfactory/control/breakers.py answers it: one breaker open. */
const BREAKERS = {
  open: { "case-desk.lookup": "2026-12-10T10:00:05+00:00" },
  thresholds: { failures: 5, calls: 0, window_seconds: 60, cooldown_seconds: 30 },
  openings: [],
  truncated: false,
};

describe("/breakers polls only while the tab is visible (W-onboarding-C-04)", () => {
  let seen: Resource<BreakersRead>;
  function Probe() {
    seen = useBreakersView();
    return null;
  }

  it("reads on load, asks every 5 s while visible, sends nothing while hidden, asks once on return, and leaves no timer or listener after unmount", async () => {
    serve(() => answer(200, BREAKERS));
    mount(createElement(Probe));
    await wait(0);
    expect(calls).toEqual(["/api/breakers"]);
    expect(seen.status).toBe("ready");
    expect(Object.keys(seen.data?.open ?? {})).toEqual(["case-desk.lookup"]);
    expect(BREAKERS_POLL_MS).toBe(5000);
    await wait(5000);
    expect(calls).toHaveLength(2);

    setVisible(false);
    expect(doc.hidden).toBe(true);
    await wait(30_000);
    expect(calls).toHaveLength(2);

    setVisible(true);
    await wait(0);
    expect(calls).toHaveLength(3);
    await wait(4900);
    expect(calls).toHaveLength(3);
    await wait(100);
    expect(calls).toHaveLength(4);

    act(() => root!.unmount());
    root = null;
    expect(vi.getTimerCount()).toBe(0);
    expect(doc.count("visibilitychange")).toBe(0);
    await wait(30_000);
    expect(calls).toHaveLength(4);
  });

  it("shows a failed read in the service's words, and stops asking for good when the address is not served", async () => {
    serve(() => answer(500, { error: "the breaker table could not be read" }));
    mount(createElement(Probe));
    await wait(0);
    expect(seen.status).toBe("error");
    expect(seen.error?.text).toBe("the breaker table could not be read");
    act(() => root!.unmount());

    calls = [];
    serve(() => answer(404, { error: "this service has no address GET /api/breakers" }));
    mount(createElement(Probe));
    await wait(0);
    expect(seen.status).toBe("unavailable");
    expect(seen.error?.text).toBe("Not available on this service yet: GET /api/breakers answers 404.");
    await wait(30_000);
    expect(calls).toHaveLength(1);
  });
});

/* ═══════════════════ a tool server's approval after a 409 changed (W-onboarding-V2-01) ═══════════════════ */

const REG = "sha256:" + "a".repeat(64);
const REG2 = "sha256:" + "b".repeat(64);
const PIN = "sha256:" + "c".repeat(64);
type Server = { registration_digest?: string; pin: { digest: string } | null };

describe("a tool server row asks again after a 409 changed, never stuck and never re-posting (W-onboarding-V2-01)", () => {
  let seen: ReturnType<typeof useApprovalView>;
  let setServer: (s: Server) => void;
  function Probe({ first, reread }: { first: Server; reread: () => Promise<unknown> | void }) {
    const [s, set] = useState<Server>(first);
    setServer = set;
    seen = useApprovalView(s, reread);
    return null;
  }
  /** The list read again after `ms`, answering `next` (or failing): what `useMcp().refresh` does. */
  const readAgain = (ms: number, next: Server | Error) =>
    vi.fn(
      () =>
        new Promise<void>((resolve, reject) =>
          setTimeout(() => {
            if (next instanceof Error) return reject(next);
            setServer(next);
            resolve();
          }, ms),
        ),
    );

  it("holds Approve while the list is read again, then asks again over the same view when the read shows no change (the dead end verify-2 found)", async () => {
    serve(() => answer(500, {}));
    const reread = readAgain(50, { registration_digest: REG, pin: { digest: PIN } });
    mount(createElement(Probe, { first: { registration_digest: REG, pin: { digest: PIN } }, reread }));
    expect(seen.held).toBe(false);
    act(() => seen.refused("the registration is not the one you reviewed"));
    expect(seen.held).toBe(true);
    expect(seen.moved).toMatchObject({ said: "the registration is not the one you reviewed", reloaded: false });
    await wait(40);
    expect(seen.held).toBe(true);
    await wait(20);
    expect(seen.held).toBe(false);
    expect(seen.moved).toMatchObject({ reloaded: true, same: true });
    expect(seen.reviewed).toEqual({ registration: REG, pin: PIN });
    expect(reread).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
  });

  it("asks again over the server as the read shows it when its digests moved, and binds the next approval to them", async () => {
    serve(() => answer(500, {}));
    const reread = readAgain(50, { registration_digest: REG2, pin: { digest: PIN } });
    mount(createElement(Probe, { first: { registration_digest: REG, pin: { digest: PIN } }, reread }));
    act(() => seen.refused("moved"));
    await wait(60);
    expect(seen.held).toBe(false);
    expect(seen.moved).toMatchObject({ reloaded: true, same: false });
    expect(seen.reviewed).toEqual({ registration: REG2, pin: PIN });
    expect(calls).toEqual([]);
  });

  it("waits for the read the refusal started: another read landing first does not release Approve", async () => {
    serve(() => answer(500, {}));
    const reread = readAgain(100, { registration_digest: REG2, pin: { digest: PIN } });
    mount(createElement(Probe, { first: { registration_digest: REG, pin: { digest: PIN } }, reread }));
    act(() => seen.refused("moved"));
    // A read already in flight (the window regained focus) lands first, with the old digests.
    act(() => setServer({ registration_digest: REG, pin: { digest: PIN } }));
    await wait(50);
    expect(seen.held).toBe(true);
    await wait(60);
    expect(seen.held).toBe(false);
    expect(seen.reviewed).toEqual({ registration: REG2, pin: PIN });
  });

  it("releases Approve when the read fails too (the page shows the read's failure), so the dialog never stays at 'Reading it again'", async () => {
    serve(() => answer(500, {}));
    const reread = readAgain(30, new Error("the registry could not be read"));
    mount(createElement(Probe, { first: { registration_digest: REG, pin: null }, reread }));
    act(() => seen.refused("moved"));
    expect(seen.held).toBe(true);
    await wait(40);
    expect(seen.held).toBe(false);
    expect(seen.moved).toMatchObject({ reloaded: true, same: true });
  });

  it("opening the dialog again starts from the server as shown, with no refusal left over", async () => {
    serve(() => answer(500, {}));
    const reread = readAgain(10, { registration_digest: REG2, pin: null });
    mount(createElement(Probe, { first: { registration_digest: REG, pin: null }, reread }));
    act(() => seen.refused("moved"));
    await wait(20);
    act(() => seen.open());
    expect(seen.moved).toBeNull();
    expect(seen.held).toBe(false);
    expect(seen.reviewed).toEqual({ registration: REG2, pin: "" });
  });
});
