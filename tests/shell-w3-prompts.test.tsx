import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

/** W3-shell-A-03 (onboarding PR1, C-03): the system prompts are read when their panel opens, not on the page's first load. */

const calls = vi.hoisted(() => ({ prompts: [] as string[] }));
vi.mock("@/lib/api/l4", () => ({
  systemPrompts: async (id: string) => {
    calls.prompts.push(id);
    return { count: 0, versions: [], says: "", leak_check: { window_days: 0, max_versions: 0 } };
  },
  setSystemPrompt: async () => ({ application: null, recorded: null }),
}));

const g = globalThis as Record<string, unknown>;
let root: Root | null = null;
beforeEach(() => {
  calls.prompts = [];
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.document = { nodeType: 9, documentElement: { getAttribute: () => null, removeAttribute() {}, dataset: {} }, addEventListener() {}, removeEventListener() {} };
  g.window = globalThis;
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.HTMLIFrameElement = class {};
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  for (const k of ["document", "window", "addEventListener", "removeEventListener", "HTMLIFrameElement"]) delete g[k];
});

async function mount(open: boolean) {
  const { usePromptHistory } = await import("@/components/system-prompts");
  function Probe() {
    usePromptHistory("chat-1", open);
    return null;
  }
  const el = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} };
  root = createRoot(el as unknown as HTMLElement);
  await act(async () => root!.render(createElement(Probe)));
  await act(async () => {});
}

describe("the system prompt panel reads on open (W3-shell-A-03)", () => {
  it("closed, as the page first loads it, it sends no read", async () => {
    await mount(false);
    expect(calls.prompts).toEqual([]);
  });

  it("opened, it reads the application's prompt history once", async () => {
    await mount(true);
    expect(calls.prompts).toEqual(["chat-1"]);
  });

  it("the page's first render offers the way to open it, and draws no skeleton of a read nobody asked for", async () => {
    const { SystemPromptPanel } = await import("@/components/system-prompts");
    const app = { id: "chat-1", name: "Chat", policy: { system_prompt: "" } } as unknown as Parameters<typeof SystemPromptPanel>[0]["app"];
    const html = renderToStaticMarkup(createElement(SystemPromptPanel, { app, onApplication: () => {} }));
    expect(html).toContain("Show the prompt and its versions");
    expect(html).not.toContain("af-pulse");
  });
});
