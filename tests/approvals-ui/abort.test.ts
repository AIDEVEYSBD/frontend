import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

/* W3-approvals-ui-15: stopping a run from the gate dialog sends the typed abort answer (lib/api/l5.ts `abortAnswer`,
   W-shell-26), never a cast: `stopAtGate` is what the dialog's stop calls, and its body is `{answer: abortAnswer(reason),
   note: reason}` at the gate's door. */

import { stopAtGate } from "@/components/approve";
import { abortAnswer } from "@/lib/api/l5";

afterEach(() => vi.unstubAllGlobals());

describe("stopping a run at its gate", () => {
  it("posts abortAnswer(reason) with the reason as the note", async () => {
    const sent: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body = input instanceof Request ? await input.text() : String(init.body ?? "");
      sent.push({ url, body: JSON.parse(body) });
      return new Response(JSON.stringify({ run: "r-1", ok: true, state: "aborted", continuing: false }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const r = await stopAtGate("r-1", "  the scope changed  ");
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toEqual({ answer: abortAnswer("the scope changed"), note: "the scope changed" });
    expect(r.state).toBe("aborted");
  });
  it("is the dialog's stop, with no cast left in the dialog", () => {
    const src = readFileSync("components/approve.tsx", "utf8");
    expect(src).not.toContain("as unknown as Answer");
    expect(src).toMatch(/await stopAtGate\(gate\.run, draft\.note\)/);
  });
});
