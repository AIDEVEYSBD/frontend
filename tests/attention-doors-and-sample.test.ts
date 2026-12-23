import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/drill", () => import("./approvals-ui/support"));

import { BatchDialog } from "@/components/inbox/answer-dialog";
import { itemKey } from "@/components/inbox/model";
import { attentionVerb, clearsHere, dismissalOf } from "@/lib/gates";
import { attentionOf } from "@/lib/api/l5";
import { html, noop, served, textOf } from "./approvals-ui/support";

const row = (over: Record<string, unknown>) => attentionOf({ id: "x", title: "t", since: "2026-12-10T09:00:00Z", severity: 6, ...over });
const post = (path: string) => ({ action: { method: "POST", path, body: null } });

describe("each attention row's button does what it says", () => {
  it("calls the door the service names for an alert, a reviewed block, a delivery and the screener's check", () => {
    const rows = [["alert", "/api/alerts/a1/acknowledge", "Acknowledge"], ["review", "/api/attention/review/7/clear", "Clear"], ["delivery", "/api/attention/delivery%3Aoutbox%3A3/dismiss", "Dismiss"], ["health", "/api/attention/health/recheck", "Check again"]];
    for (const [kind, path, verb] of rows) {
      const i = row({ kind, ...post(path) });
      expect([clearsHere(i), attentionVerb(i)]).toEqual([true, verb]);
    }
    expect(clearsHere(row({ kind: "approval_request", ...post("/api/approvals/requests/r/answer") }))).toBe(false);
  });
  it("an ended run opens, and is dismissed only where the service offers it", () => {
    const run = (data?: object) => row({ kind: "run", run: "r1", data, action: { method: "", path: "/runs?id=r1" } });
    expect(attentionVerb(run())).toBe("Open");
    expect(dismissalOf(run())).toBeNull();
    expect(dismissalOf(run({ dismiss: "/api/attention/run%3Ar1/dismiss" }))?.action.path).toBe("/api/attention/run%3Ar1/dismiss");
    expect(dismissalOf(run({ dismiss: "/api/runs/r1/kill" }))).toBeNull();
  });
});

describe("answering together reads a random sample first", () => {
  const items = [1, 2, 3].map((n) => served("policy_change", `pc-${n}`, { decisions: ["approve", "reject"] }));
  const draw = (seen: string[]) => html(createElement(BatchDialog, { items, sample: items.slice(0, 2).map(itemKey), seen: new Set(seen), onRead: () => {}, ...noop }));
  const approve = (out: string) => out.match(/<(button|span)[^>]*>(?=(?:<[^>]*>)*Approve 3)/)![0];
  it("holds the shared yes until every picked item was opened", () => {
    expect(textOf(draw([]))).toContain("2 picked at random to read before approving. 2 to go.");
    expect(approve(draw([itemKey(items[0])]))).toContain("disabled=");
    expect(approve(draw(items.slice(0, 2).map(itemKey)))).not.toContain("disabled=");
  });
});
