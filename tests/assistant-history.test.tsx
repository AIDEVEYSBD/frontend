import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * W-shell-47 (O-69-shell, REQ-375): the assistant's history of the person's own exchanges, taking one up again, and
 * questions offered while typing. The service's read (`GET /api/assistant/history`, O-69-pipeline / W-pipeline-30)
 * is stubbed with a recorded answer (contracts/16 section 0.2); unserved, it shows as not available.
 */

vi.mock("next/navigation", () => ({ usePathname: () => "/overview", useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ prefetch() {}, push() {} }) }));

/** A recorded answer of the history read: the shape of `assistant_exchanges` the person may see, newest first. */
const RECORDED = {
  exchanges: [
    { id: 42, at: "2026-12-10T09:30:00Z", page: "/approvals", question: "Which gates failed review today?", answer: "Two gates: g-1 and g-2.", outcome: "answered", reason: "", model: "m1" },
    { id: 41, at: "2026-12-09T16:05:00Z", page: "/overview", question: "Show me failed runs this week", answer: "", outcome: "failed", reason: "the model did not answer", model: "m1" },
    { id: 40, at: "2026-12-09T15:00:00Z", page: "/overview", question: "   ", answer: "x", outcome: "answered" },
  ],
};

const ready = <T,>(data: T) => ({ status: "ready" as const, data, error: null, refreshing: false, reload: () => {} });

describe("the history list (W-shell-47)", () => {
  it("lists the caller's exchanges as the service answers them, newest first, marking one that was not answered", async () => {
    const { historyOf } = await import("@/lib/use-assistant");
    const { HistoryList } = await import("@/components/assistant-history");
    const rows = historyOf(RECORDED);
    expect(rows.map((r) => r.id)).toEqual(["42", "41"]);
    const html = renderToStaticMarkup(createElement(HistoryList, { history: ready(rows), onResume: () => {}, disabled: false }));
    expect(html.indexOf("Which gates failed review today?")).toBeLessThan(html.indexOf("Show me failed runs this week"));
    expect(html).toContain("not answered");
    expect(html).toContain("10 Dec 2026");
  });

  it("an answer without a list is an error, never an empty history", async () => {
    const { historyOf } = await import("@/lib/use-assistant");
    expect(() => historyOf({ rows: [] })).toThrow(/without a list of exchanges/);
    const { HistoryList } = await import("@/components/assistant-history");
    expect(renderToStaticMarkup(createElement(HistoryList, { history: ready([]), onResume: () => {}, disabled: false }))).toContain("You have asked nothing yet.");
  });

  it("unserved (the service answers 404 'no address'): the not-available state through DataState", async () => {
    const { errorFor } = await import("@/lib/api/shell");
    const { HistoryList } = await import("@/components/assistant-history");
    const err = errorFor("GET", "/api/assistant/history", 404, "Not Found", { error: "this service has no address GET /api/assistant/history" });
    expect(err.unavailable).toBe(true);
    const html = renderToStaticMarkup(createElement(HistoryList, { history: { status: "unavailable", data: undefined, error: err, refreshing: false, reload: () => {} }, onResume: () => {}, disabled: false }));
    expect(html).toContain("not available on this service yet");
    expect(html).toContain("/api/assistant/history");
  });
});

describe("questions offered while typing (W-shell-47)", () => {
  it("the person's own earlier questions first, then the page's; only those holding what is typed; none under two characters", async () => {
    const { suggestionsFor } = await import("@/lib/use-assistant");
    const earlier = ["Which gates failed review today?", "Show me failed runs this week"];
    const page = ["What failed overnight?", "Who approved the last change?"];
    expect(suggestionsFor("fail", earlier, page)).toEqual(["Which gates failed review today?", "Show me failed runs this week", "What failed overnight?"]);
    expect(suggestionsFor("APPROVED", earlier, page)).toEqual(["Who approved the last change?"]);
    expect(suggestionsFor("f", earlier, page)).toEqual([]);
    expect(suggestionsFor("Show me failed runs this week", earlier, page)).toEqual([]);
  });

  it("drawn under the question box as the person types", async () => {
    const { historyOf } = await import("@/lib/use-assistant");
    const { InlineSuggestions } = await import("@/components/assistant-history");
    const html = renderToStaticMarkup(createElement(InlineSuggestions, { draft: "gates", history: ready(historyOf(RECORDED)), suggested: [], onPick: () => {} }));
    expect(html).toContain('aria-label="Suggested questions"');
    expect(html).toContain("Which gates failed review today?");
    expect(renderToStaticMarkup(createElement(InlineSuggestions, { draft: "zzz", history: ready(historyOf(RECORDED)), suggested: [], onPick: () => {} }))).toBe("");
  });
});

/* ── resume: a minimal DOM, as tests/shell-frame.test.tsx ── */

const g = globalThis as unknown as Record<string, unknown>;
let root: Root | null = null;
beforeEach(() => {
  vi.resetModules();
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.document = { nodeType: 9, documentElement: { getAttribute: () => null, removeAttribute() {}, dataset: {} }, addEventListener() {}, removeEventListener() {} };
  g.window = globalThis;
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.HTMLIFrameElement = class {};
  g.localStorage = { setItem() {}, getItem: () => null, removeItem() {} };
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  vi.unstubAllGlobals();
  for (const k of ["document", "window", "HTMLIFrameElement", "localStorage", "addEventListener", "removeEventListener"]) delete g[k];
});

describe("taking an earlier exchange up again (W-shell-47)", () => {
  it("its question and answer become the conversation, and the next question is sent after them", async () => {
    const posted: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      if (init?.method === "POST") posted.push(JSON.parse(String(init.body)));
      if (u === "/api/assistant" && init?.method !== "POST") return new Response(JSON.stringify({ available: true, model: "m1", reads: [] }), { headers: { "content-type": "application/json" } });
      return new Response('data: {"done": true}\n\n', { headers: { "content-type": "text/event-stream" } });
    }));
    const { useAssistant, historyOf } = await import("@/lib/use-assistant");
    const seen: { chat: ReturnType<typeof useAssistant> | null } = { chat: null };
    function Probe() {
      seen.chat = useAssistant();
      return null;
    }
    const el = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} };
    root = createRoot(el as unknown as HTMLElement);
    await act(async () => root!.render(createElement(Probe)));
    await act(async () => {});
    const [first] = historyOf(RECORDED);
    await act(async () => seen.chat!.resume(first));
    expect(seen.chat!.turns.map((t) => [t.role, t.content])).toEqual([["user", "Which gates failed review today?"], ["assistant", "Two gates: g-1 and g-2."]]);
    await act(async () => seen.chat!.ask("And which of them were mine?"));
    await act(async () => {});
    expect((posted[0] as { messages: unknown[] }).messages).toEqual([
      { role: "user", content: "Which gates failed review today?" },
      { role: "assistant", content: "Two gates: g-1 and g-2." },
      { role: "user", content: "And which of them were mine?" },
    ]);
  });
});
