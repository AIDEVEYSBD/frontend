import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";

/* W-approvals-ui-56: refusing an application gate of a form or verdicts shape goes through the dialog's own Refuse,
   which needs a reason and sends an abort `{answer: {aborted: true, reason}}`. Static rendering cannot click, so the
   button stand-in below keeps each button's handler and the test presses Refuse itself. */

const pressed = vi.hoisted(() => ({ handlers: new Map<string, () => unknown>() }));
vi.mock("@/components/drill", () => import("./support"));
vi.mock("@/components/ui", async (real) => {
  const { createElement: h } = await import("react");
  const text = (n: ReactNode): string => (Array.isArray(n) ? n.map(text).join("") : typeof n === "string" || typeof n === "number" ? String(n) : "");
  return {
    ...(await real<Record<string, unknown>>()),
    Button: ({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; onClick?: () => unknown }) => {
      if (onClick) pressed.handlers.set(text(children).trim(), onClick);
      return h("button", { disabled: Boolean(disabled) }, children);
    },
  };
});

import { RequestFormDialog } from "@/components/inbox/answer-dialog";
import { refusalExtras } from "@/lib/api/approvals-ui";
import { button, html, noop, served } from "./support";

afterEach(() => {
  vi.unstubAllGlobals();
  pressed.handlers.clear();
});

const FORM_GATE = served("approval_request", "ar-7", { decisions: ["answer"], detail: { shape: "form", fields: [{ name: "amount", type: "number", label: "Amount" }] } });

describe("refusing an application gate from its dialog", () => {
  it("Refuse is off until a reason is typed, while Submit is on", () => {
    const m = html(createElement(RequestFormDialog, { item: FORM_GATE, ...noop }));
    expect(button(m, "Refuse")?.disabled).toBe(true);
    expect(button(m, "Submit")?.disabled).toBe(false);
  });

  it("the dialog's Refuse posts an abort to the item's answer path, never a plain answer", async () => {
    html(createElement(RequestFormDialog, { item: FORM_GATE, ...noop }));
    const posts: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      posts.push({ url, body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ result: {} }), { status: 200, headers: { "content-type": "application/json" } });
    });
    await pressed.handlers.get("Refuse")!();
    expect(posts).toEqual([{ url: "/api/inbox/approval_request/ar-7/answer", body: { decision: "answer", ...refusalExtras("") } }]);
    expect(posts[0].body).toMatchObject({ answer: { aborted: true } });
  });

  it("the abort carries the person's reason, trimmed, as the reason and the note", () => {
    expect(refusalExtras("  duplicate claim ")).toEqual({ answer: { aborted: true, reason: "duplicate claim" }, note: "duplicate claim" });
  });
});
