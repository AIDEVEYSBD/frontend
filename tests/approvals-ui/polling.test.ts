import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import type { Root } from "react-dom/client";

/* W3-approvals-ui-08: `useGates` (GET /api/approvals) and `useAttention` (GET /api/attention) ask nothing while the tab is
   hidden, and read once when it is shown again. W3-approvals-ui-09: each takes a read the page already made and then asks
   nothing of its own (`useGates(active, everyMs, given)`; `AttentionPanel`'s `queue` reaches `useAttention(false)`).
   Hooks mounted for real (react-dom client renderer over a stub document, timers faked). */

import { useGates, type GatesRead } from "@/components/approve";
import { useAttention } from "@/components/attention";
import { mount, pass, stage, unstage, type StubDocument } from "./mount";

let doc: StubDocument;
let root: Root | null = null;
const calls: string[] = [];
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const count = (path: string) => calls.filter((u) => u.split("?")[0] === path).length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  doc = stage();
  calls.length = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    const body = url.startsWith("/api/attention") ? { items: [], not_built: [], truncated: false } : { pending: [], closed: [] };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  unstage();
});

describe("useGates and useAttention while the tab is hidden", () => {
  it("send nothing over 30 s hidden, and one read each on becoming visible", async () => {
    root = mount(doc, () => {
      useGates(true, 8000);
      useAttention(true, 5000);
      return null;
    });
    await pass(0, advance);
    expect([count("/api/approvals"), count("/api/attention")]).toEqual([1, 1]);
    doc.set("hidden");
    calls.length = 0;
    await pass(30_000, advance);
    expect(calls).toEqual([]);
    doc.set("visible");
    await pass(0, advance);
    expect([count("/api/approvals"), count("/api/attention")]).toEqual([1, 1]);
  });

  it("mounted on a hidden tab, ask nothing until it is shown", async () => {
    doc.visibilityState = "hidden";
    root = mount(doc, () => {
      useGates();
      useAttention();
      return null;
    });
    await pass(20_000, advance);
    expect(calls).toEqual([]);
    doc.set("visible");
    await pass(0, advance);
    expect(calls.length).toBe(2);
  });

  it("keep polling while visible (the pause is the hidden tab's, not a stop)", async () => {
    root = mount(doc, () => {
      useGates(true, 8000);
      return null;
    });
    await pass(16_100, advance);
    expect(count("/api/approvals")).toBe(3);
  });
});

describe("a read the page already made", () => {
  it("useGates given gates asks nothing and hands them back", async () => {
    const given: GatesRead = { gates: [], failed: "", reload() {} };
    let seen: GatesRead | null = null;
    root = mount(doc, () => {
      seen = useGates(true, 8000, given);
      return null;
    });
    await pass(30_000, advance);
    expect(calls).toEqual([]);
    expect(seen).toBe(given);
  });

  it("useAttention off (what AttentionPanel does with a queue given) asks nothing", async () => {
    root = mount(doc, () => {
      useAttention(false);
      return null;
    });
    await pass(30_000, advance);
    expect(calls).toEqual([]);
  });
});

describe("AttentionPanel with the page's queue", () => {
  it("draws the rows it was given and reads with its own hook switched off", async () => {
    const { createElement } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { readFileSync } = await import("node:fs");
    const { AttentionPanel } = await import("@/components/attention");
    const { attentionListOf } = await import("@/lib/api/l5");
    unstage();
    const list = attentionListOf({ items: [{ id: "lockdown", kind: "lockdown", agent: "", severity: 90, title: "The estate is locked down", detail: "incident drill", since: "2026-12-11T09:00:00Z", action: { kind: "lift", method: "POST", path: "/api/lockdown", body: null, says: "Lift the lockdown" } }], not_built: [], truncated: false });
    const markup = renderToStaticMarkup(createElement(AttentionPanel, { onAnswer: () => false, onOpenRun() {}, onNotice() {}, queue: { items: list.items, notBuilt: [], truncated: false, error: "", readAt: 1, reload() {} } }));
    expect(markup).toContain("The estate is locked down");
    expect(readFileSync("components/attention.tsx", "utf8")).toMatch(/const own = useAttention\(queue === undefined\);\s*const \{[^}]*\} = queue \?\? own;/);
    doc = stage();
  });
});
