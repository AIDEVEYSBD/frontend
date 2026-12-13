import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

/* W-approvals-ui-06: the outside approver's page renders the recorded `GET /api/answer/{token}` answer (gate fields,
   evidence, the bound address, the expiry) and a 410 with its plain sentence and no form. The body below is the
   `answer_get` recording of tests/l5-contract.test.ts with the address replaced by a reserved test domain. */

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/answer/t" }));

import { AnswerPage, linkTrouble } from "@/components/answer";
import { DoorError, readExternalGate } from "@/lib/api/l5";
import { buttons, html, textOf } from "./support";

const ANSWER_GET = {
  run: "formed-2026-10-21T06-42-43-alog", agent: "formed", node: "review", asks: "Risk review", shape: "form",
  fields: [{ name: "residual_risk", kind: "choice", required: true, choices: ["low", "medium", "high"] }, { name: "note", kind: "string" }],
  items: [], verdicts: [], transitions: {}, deadline: "2026-10-21T07:42:43Z", expires_at: "2026-10-21T07:42:43Z", email: "counsel@example.test",
  decided: { verdict: "benign" },
  evidence: {
    decided: { verdict: "benign" }, presented: { verdict: "benign" }, tainted_by: [],
    trail: [
      { id: "b60f4e4b46ab", t: 0, kind: "node.enter", node: "decide", title: "Decide", detail: "sequence · 1 steps", tool: "", summary: "sequence · 1 steps", tainted: false },
      { id: "007000000000", t: 0, kind: "suspend", node: "review", title: "Risk review", detail: "awaiting approval from risk-lead", tool: "", summary: "awaiting approval from risk-lead", tainted: false },
    ],
  },
  next: { approve: "the decision is emitted by review and the run ends done with it as the result", refuse: "the run ends failed: refused by the signer, with the note on the journal" },
};
const GONE = { error: "this link was used on 2026-10-21T06:42:43Z; ask the approver for another" };

const answering = (status: number, body: unknown) => vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
afterEach(() => vi.unstubAllGlobals());

describe("the answer page", () => {
  it("renders the recorded gate: its fields, evidence, the address it is bound to and when the link expires", async () => {
    answering(200, ANSWER_GET);
    const data = await readExternalGate("t");
    const markup = html(createElement(AnswerPage, { token: "t", initial: { data } }));
    const text = textOf(markup);
    expect(text).toContain("formed is waiting for your answer");
    expect(text).toContain("Risk review");
    expect(text).toContain("residual risk");
    expect(text).toContain("awaiting approval from risk-lead");
    expect(text).toContain("Answering as external:counsel@example.test");
    expect(text).toContain("The link works once and expires 21 Oct 2026, 07:42 UTC");
    expect(buttons(markup).some((b) => b.label === "Submit answer")).toBe(true);
  });
  it("a spent or expired link (410) shows the plain sentence and no form", async () => {
    answering(410, GONE);
    const e = await readExternalGate("t").catch((x) => x);
    expect(e).toBeInstanceOf(DoorError);
    const markup = html(createElement(AnswerPage, { token: "t", initial: { loadError: { status: e.status, message: e.message } } }));
    const text = textOf(markup);
    expect(text).toContain(linkTrouble(410));
    expect(text).toContain("ask the approver for another");
    expect(markup).not.toContain("<textarea");
    expect(markup).not.toContain("<button");
  });
});

/* W3-approvals-ui-31: the outside approver's page (frameless: components/shell/nav.ts FRAMELESS holds /answer/[token])
   draws its heading with the one page header, ShellPageHeader, which needs no frame: exactly one h1, inside it. */
describe("the answer page's header", () => {
  it("is ShellPageHeader's, the page's only h1", async () => {
    answering(200, ANSWER_GET);
    const data = await readExternalGate("t");
    const markup = html(createElement(AnswerPage, { token: "t", initial: { data } }));
    expect(markup.match(/<h1[\s>]/g)?.length).toBe(1);
    expect(markup).toMatch(/<header[^>]*data-page-header=""[^>]*>[\s\S]*?<h1[^>]*>formed is waiting for your answer<\/h1>/);
  });
});
