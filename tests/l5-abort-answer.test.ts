import { afterEach, describe, expect, it, vi } from "vitest";
import { abortAnswer, answerGate, type AbortAnswer, type Answer } from "@/lib/api/l5";

/** W-shell-26: the abort shape is part of `Answer`, so a dialog sends it without a cast, and it goes to the door unchanged. */
afterEach(() => vi.unstubAllGlobals());

describe("the abort answer", () => {
  it("is an Answer as typed, with the reason only when one is given", () => {
    const a: AbortAnswer = abortAnswer("the scope changed");
    const typed: Answer = a;
    expect(typed).toEqual({ aborted: true, reason: "the scope changed" });
    expect(abortAnswer("   ")).toEqual({ aborted: true });
    expect(abortAnswer()).toEqual({ aborted: true });
  });

  it("goes to POST /api/approvals/{run} as sent, with no top-level `approved`", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: Request | string, init?: RequestInit) => {
      const body = input instanceof Request ? await input.text() : String(init?.body ?? "");
      sent.push(JSON.parse(body));
      return new Response(JSON.stringify({ run: "r1", ok: true, state: "aborted", continuing: false }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const r = await answerGate("r1", abortAnswer("not needed"), "not needed");
    expect(sent[0]).toEqual({ answer: { aborted: true, reason: "not needed" }, note: "not needed" });
    expect(r.ok).toBe(true);
    expect(r.state).toBe("aborted");
  });
});
