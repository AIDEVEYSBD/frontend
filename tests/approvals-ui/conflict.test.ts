import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

import { afterAnswer, OutcomeLine, settled } from "@/components/inbox/answer-dialog";
import { answerItem } from "@/lib/api/approvals-ui";
import { serviceItems } from "@/components/inbox/model";
import { buttons, html, served, textOf } from "./support";
import { TOOL_SERVER } from "./i2-inbox";

/* W-approvals-ui-08: after a 409 the answer buttons go, the service's sentence shows with Reload and Close, and the
   page reads everything again. */

afterEach(() => vi.unstubAllGlobals());

describe("a 409 answer", () => {
  it("is read as moved on, with the service's sentence", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ error: "policy change pc-1 is not pending: approved by Second Admin" }), { status: 409, headers: { "content-type": "application/json" } }));
    const o = await answerItem(served("policy_change", "pc-1"), "approve", { note: "" });
    expect(o).toMatchObject({ ok: false, status: 409, conflict: true });
    expect(settled(o)).toBe(true);
  });

  it("shows the sentence with Reload and Close", () => {
    const m = html(createElement(OutcomeLine, { outcome: { ok: false, status: 409, message: "policy change pc-1 is not pending: approved by Second Admin", notServed: false, conflict: true }, done: "Approved", onReload() {}, onClose() {} }));
    expect(textOf(m)).toContain("policy change pc-1 is not pending: approved by Second Admin");
    expect(buttons(m).map((b) => b.label)).toEqual(["Reload", "Close"]);
  });

  it("asks the page for a forced full read, and a taken answer for its own", () => {
    const page = { onAnswered: vi.fn(), onReload: vi.fn() };
    afterAnswer({ ok: false, status: 409, message: "moved on", notServed: false, conflict: true }, page);
    expect(page.onReload).toHaveBeenCalledTimes(1);
    expect(page.onAnswered).not.toHaveBeenCalled();
    afterAnswer({ ok: true, body: {} }, page);
    expect(page.onAnswered).toHaveBeenCalledTimes(1);
    afterAnswer({ ok: false, status: 403, message: "not yours", notServed: false, conflict: false }, page);
    expect(page.onReload).toHaveBeenCalledTimes(1);
    expect(settled({ ok: false, status: 403, message: "not yours", notServed: false, conflict: false })).toBe(false);
  });
});

describe("a 409 'changed' on a tool server's approval (W-approvals-ui-C-01)", () => {
  it("reads 'Changed since you opened it' for the kinds approved at a reviewed digest (W3-approvals-ui-A-01)", () => {
    const m = html(createElement(OutcomeLine, { outcome: { ok: false, status: 409, message: "saved again", notServed: false, conflict: true }, done: "Approved", conflictTitle: "Changed since you opened it (409)" }));
    expect(textOf(m)).toContain("Changed since you opened it (409)");
  });

  it("ends answering and asks for a forced read, without posting again", async () => {
    const [i] = serviceItems([TOOL_SERVER]);
    const item = { ...i, detail: { ...i.detail, registration_digest: "sha256:reg" } };
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      posts.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ error: 'the pinned tool list of "desk" is not the one you reviewed (it is now at sha256:newer); nothing was approved: read it again', control: "changed", digest: "sha256:newer" }), { status: 409, headers: { "content-type": "application/json" } });
    });
    const o = await answerItem(item, "approve", { note: "", tool: { risks: { close_ticket: "destructive" }, max_data_class: "confidential" } });
    expect(o).toMatchObject({ ok: false, status: 409, conflict: true });
    expect(settled(o)).toBe(true);
    const page = { onAnswered: vi.fn(), onReload: vi.fn() };
    afterAnswer(o, page);
    expect(page.onReload).toHaveBeenCalledTimes(1);
    expect(page.onAnswered).not.toHaveBeenCalled();
    expect(posts).toEqual([{ decision: "approve", risks: { close_ticket: "destructive" }, max_data_class: "confidential", registration_digest: "sha256:reg", digest: "sha256:new" }]);
  });
});
