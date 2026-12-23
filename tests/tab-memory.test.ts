import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A tab keeps nothing of one person for the next (lib/tab-memory.ts). From the security check of 23-12: /ask showed the
 * assistant's conversation to the next person who signed in in that tab. The browser's half is tests/signin/tabs.mjs.
 */
const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), get length() { return m.size; } };
};
let session: ReturnType<typeof store>;
let local: ReturnType<typeof store>;
const TALK = JSON.stringify([{ role: "user", content: "which key leaked" }, { role: "assistant", content: "the payroll one" }]);

beforeEach(() => {
  session = store();
  local = store();
  vi.resetModules();
  vi.stubGlobal("window", { sessionStorage: session, localStorage: local, addEventListener() {} });
  vi.stubGlobal("sessionStorage", session);
  vi.stubGlobal("localStorage", local);
  // Everything the console keeps in a tab today, and one it might keep tomorrow.
  for (const k of ["saros.onboarding.draft", "af-run-draft", "saros-signin-test-in-tab", "added.later"]) session.setItem(k, "x");
  session.setItem("saros.ask.v1", TALK);
  local.setItem("af.knowledge.namespace", "payroll");
  local.setItem("af.sidebar", '{"rail":true}');
});
afterEach(() => vi.unstubAllGlobals());

describe("what a tab keeps of a person", () => {
  it("is dropped when they leave; the look of the console stays", async () => {
    const { forgetPerson } = await import("@/lib/tab-memory");
    forgetPerson();
    expect(session.length).toBe(0);
    expect(local.getItem("af.knowledge.namespace")).toBeNull();
    expect(local.getItem("af.sidebar")).toBe('{"rail":true}');
  });

  it("is kept for the same person over a reload, dropped for another, and for whoever is not known", async () => {
    const { claimTab } = await import("@/lib/tab-memory");
    claimTab("user:1"); // kept by a release that did not say whose it was
    expect(session.getItem("saros.ask.v1")).toBeNull();
    session.setItem("saros.ask.v1", TALK);
    claimTab("user:1");
    expect(session.getItem("saros.ask.v1")).toBe(TALK);
    claimTab("user:2");
    expect(session.getItem("saros.ask.v1")).toBeNull();
  });

  it("the conversation in memory goes too, and is not written back as the page is left", async () => {
    const on: Record<string, () => void> = {};
    vi.stubGlobal("window", { sessionStorage: session, localStorage: local, addEventListener: (n: string, f: () => void) => void (on[n] = f) });
    const { createElement } = await import("react");
    const { renderToString } = await import("react-dom/server");
    vi.doMock("next/navigation", () => ({ usePathname: () => "/ask" }));
    // An answer that never ends: the store is busy, which is when it saves on the way out.
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
    const { useAssistant } = await import("@/lib/use-assistant");
    let chat!: ReturnType<typeof useAssistant>;
    renderToString(createElement(() => ((chat = useAssistant()), null)));
    chat.ask("which key leaked");
    expect(session.getItem("saros.ask.v1")).toContain("which key leaked");
    const { forgetPerson } = await import("@/lib/tab-memory");
    forgetPerson();
    on.pagehide!();
    expect(session.length).toBe(0);
  });
});
