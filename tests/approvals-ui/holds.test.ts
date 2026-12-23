import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

import { Facts, holdLine, WorkloadHoldDialog } from "@/components/inbox/answer-dialog";
import { answerItem } from "@/lib/api/approvals-ui";
import { button, html, noop, served, textOf } from "./support";

/* W-approvals-ui-33: a workload budget hold answers raise, keep or stop (contracts/16 section 4). */

afterEach(() => vi.unstubAllGlobals());

const HOLD = { hold: { code: "over_budget", metric: "cost_usd", limit: 25, used: 25.4, window: "day" } };

/* W-approvals-ui-66: a workload hold lists neither "Approvers" nor "At the deadline", even when the request list it
   shares with application gates carries both; an application gate still lists them. */
describe("the facts of a workload hold", () => {
  const carried = { ...HOLD, approvers: ["platform_admin"], on_timeout: "refuse" };
  for (const approvers of [["platform_admin"], []]) {
    it(`shows neither Approvers nor At the deadline (approvers ${JSON.stringify(approvers)})`, () => {
      const item = served("workload_budget_hold", "ar-h9", { decisions: ["raise", "keep", "stop"], detail: { ...carried, approvers } });
      for (const m of [html(createElement(Facts, { item })), html(createElement(WorkloadHoldDialog, { item, ...noop }))]) {
        expect(textOf(m)).not.toContain("Approvers");
        expect(textOf(m)).not.toContain("At the deadline");
      }
    });
  }
  it("an application gate with the same facts lists both", () => {
    const t = textOf(html(createElement(Facts, { item: served("approval_request", "ar-g9", { detail: carried }) })));
    expect(t).toContain("Approvers");
    expect(t).toContain("At the deadline");
  });
});

describe("a workload budget hold", () => {
  it("whose decisions include stop shows Stop the run, solid red, and sends decision stop", async () => {
    const item = served("workload_budget_hold", "ar-h1", { decisions: ["raise", "keep", "stop"], detail: HOLD });
    const m = html(createElement(WorkloadHoldDialog, { item, ...noop }));
    expect(button(m, "Stop the run")?.disabled).toBe(true); // until a note is typed: the service refuses an answer without one
    expect(m).toMatch(/class="[^"]*bg-err[^"]*"[^>]*>Stop the run|Stop the run/);
    const stop = /<button[^>]*class="([^"]*)"[^>]*>Stop the run<\/button>/.exec(m);
    expect(stop?.[1]).toMatch(/err/);
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      sent.push([url, JSON.parse(String(init?.body))]);
      return new Response(JSON.stringify({ result: {} }), { status: 200, headers: { "content-type": "application/json" } });
    });
    await answerItem(item, "stop", { note: "over" });
    expect(sent).toEqual([["/api/inbox/workload_budget_hold/ar-h1/answer", { decision: "stop", note: "over" }]]);
  });

  it("without stop among its decisions offers only raise and keep", () => {
    const m = html(createElement(WorkloadHoldDialog, { item: served("workload_budget_hold", "ar-h2", { decisions: ["raise", "keep"], detail: HOLD }), ...noop }));
    expect(button(m, "Stop the run")).toBeUndefined();
    expect(button(m, "Keep the limit")).toBeDefined();
  });

  it("the starter's item has every answer disabled with the service's why_not", () => {
    const item = served("workload_budget_hold", "ar-h3", { decisions: ["raise", "keep", "stop"], detail: HOLD, can_answer: false, why_not: "You started the run that hit this limit, so another person decides." });
    const m = html(createElement(WorkloadHoldDialog, { item, ...noop }));
    for (const label of ["Stop the run", "Keep the limit", "Raise"]) expect(button(m, label)?.disabled, label).toBe(true);
    expect(textOf(m)).toContain("You started the run that hit this limit, so another person decides.");
  });
});

/* Owner, 23-12: raising a limit that was reached takes two admins. The service answers the raise 202 with the change it filed. */
describe("what an answer to a hold did", () => {
  const ok = (body: unknown) => ({ ok: true as const, body });
  it("says a raise waits for a second admin and the limit stands, never that it was raised", () => {
    const said = holdLine(ok({ error: "Sent for approval", change: { id: "pc-1", state: "pending", target: { kind: "limit_raise", id: "ar-h1" } }, waiting: ["raise_to"] }), "Raised to 50 for 24 h");
    expect(said).toBe("Sent to a second admin. The limit stays as it is until they approve it in Approvals");
  });
  it("says what was done when one admin decides, and for keep and stop", () => {
    expect(holdLine(ok({ result: { request: { id: "ar-h1", state: "answered" } } }), "Raised to 50 for 24 h")).toBe("Raised to 50 for 24 h");
    expect(holdLine(ok({ result: {} }), "Limit kept")).toBe("Limit kept");
  });
});
