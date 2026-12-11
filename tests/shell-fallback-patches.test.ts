import { describe, expect, it } from "vitest";
import { attentionOf } from "@/lib/api/l5";
import { deliverableListOf } from "@/lib/api/l8b";

/**
 * W-shell-V2-05 (verify-2 N5): two patch requests approvals-ui aimed at shell's fallback files, applied here.
 * W-approvals-ui-15: the attention kinds of the integrated backend (screening's agentfactory/control/attention.py), with
 * no `injection` kind. W-approvals-ui-36: the deliverables list keeps `scoped`, so the page can say "None you can see".
 */

const row = (over: Record<string, unknown>) => ({ id: "x", title: "t", detail: "", agent: "", run: "", since: "2026-12-10T09:00:00Z", severity: 6, ...over });

describe("GET /api/attention: the wave 2 kinds (W-approvals-ui-15)", () => {
  it("an alert is an alert, its door the service's acknowledge (then resolve), with the row's data kept", () => {
    const a = attentionOf(row({ id: "alert:a1", kind: "alert", agent: "", data: { alert: "a1", family: "injection", workload_id: null, scope: "no_workload" }, action: { method: "POST", path: "/api/alerts/a1/acknowledge", body: null, says: "Acknowledge the alert" } }));
    expect([a.kind, a.action.kind, a.action.method, a.action.path, a.action.href]).toEqual(["alert", "open", "POST", "/api/alerts/a1/acknowledge", undefined]);
    expect(a.data).toMatchObject({ family: "injection", workload_id: null, scope: "no_workload" });
    expect(attentionOf(row({ kind: "alert", action: { method: "POST", path: "/api/alerts/a1/resolve" } })).action.path).toBe("/api/alerts/a1/resolve");
  });

  it("review and delivery keep their doors; a run-less approval request opens the Approvals page and is never posted empty", () => {
    expect(attentionOf(row({ kind: "review", action: { method: "POST", path: "/api/attention/review/7/clear" } })).kind).toBe("review");
    expect(attentionOf(row({ kind: "delivery", action: { method: "POST", path: "/api/attention/delivery%3Aoutbox%3A3/dismiss" } })).kind).toBe("delivery");
    const r = attentionOf(row({ kind: "approval_request", action: { method: "POST", path: "/api/approvals/requests/ar-1/answer", body: null } }));
    expect([r.kind, r.action.kind, r.action.href]).toEqual(["approval_request", "open", "/approvals"]);
  });

  it("there is no injection kind: an old row naming it is not read as one", () => {
    expect(attentionOf(row({ kind: "injection", action: { method: "GET", path: "/api/detections" } })).kind).not.toBe("injection");
  });
});

describe("GET /api/deliverables keeps scoped (W-approvals-ui-36)", () => {
  it("true or false as the service says it; absent when it does not say", () => {
    expect(deliverableListOf({ deliverables: [], count: 0, scoped: true }).scoped).toBe(true);
    expect(deliverableListOf({ deliverables: [], count: 0, scoped: false }).scoped).toBe(false);
    expect("scoped" in deliverableListOf({ deliverables: [], count: 0 })).toBe(false);
  });
});
