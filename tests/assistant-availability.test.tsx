import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * The assistant's launcher reads the availability the root layout read on the server (`data-assistant` on <html>,
 * lib/accent-server.ts) instead of asking GET /api/assistant on a first load (contracts/11 P8: the frame's own
 * requests count toward six). Without it, the launcher asks once, as before. A minimal DOM, as tests/shell-frame.test.tsx.
 */

vi.mock("next/navigation", () => ({ usePathname: () => "/overview", useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ prefetch() {}, push() {} }) }));

const g = globalThis as unknown as Record<string, unknown>;
let root: Root | null = null;
let attrs: Record<string, string> = {};

beforeEach(() => {
  vi.resetModules();
  attrs = {};
  g.IS_REACT_ACT_ENVIRONMENT = true;
  const html = { getAttribute: (n: string) => attrs[n] ?? null, removeAttribute: (n: string) => void delete attrs[n], dataset: {} };
  g.document = { nodeType: 9, documentElement: html, addEventListener() {}, removeEventListener() {} };
  g.window = globalThis;
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.HTMLIFrameElement = class {};
  g.localStorage = { setItem() {}, getItem: () => null, removeItem() {} };
  g.sessionStorage = g.localStorage;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  vi.unstubAllGlobals();
  for (const k of ["document", "window", "HTMLIFrameElement", "localStorage", "sessionStorage", "addEventListener", "removeEventListener"]) delete g[k];
});

async function mount(): Promise<{ availability: { checked: boolean; available: boolean; model: string | null; reads: unknown[] } }> {
  const { useAssistant } = await import("@/lib/use-assistant");
  const seen: { current: unknown } = { current: null };
  function Probe() {
    seen.current = useAssistant();
    return null;
  }
  const el = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} };
  root = createRoot(el as unknown as HTMLElement);
  await act(async () => root!.render(createElement(Probe)));
  await act(async () => {});
  return seen.current as { availability: { checked: boolean; available: boolean; model: string | null; reads: unknown[] } };
}

describe("the assistant's availability on a first load", () => {
  it("rendered by the layout: taken from <html>, GET /api/assistant never sent, the attribute consumed", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (asked.push(u), new Response("{}"))));
    attrs["data-assistant"] = JSON.stringify({ available: true, model: "m1", reads: [{ name: "runs", description: "Runs" }] });
    const chat = await mount();
    expect(asked).toEqual([]);
    expect(chat.availability).toMatchObject({ checked: true, available: true, model: "m1" });
    expect(chat.availability.reads).toHaveLength(1);
    expect(attrs["data-assistant"]).toBeUndefined();
  });

  it("not rendered (the server read failed or was late): asked once in the browser", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (asked.push(u), new Response(JSON.stringify({ available: false, reason: "No model is offered." }), { headers: { "content-type": "application/json" } }))));
    const chat = await mount();
    expect(asked).toEqual(["/api/assistant"]);
    expect(chat.availability).toMatchObject({ checked: true, available: false });
  });
});
