import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

import { ApproveDialog } from "@/components/approve";
import { Eligibility, GovernanceDialog } from "@/components/inbox/answer-dialog";
import { answeredItems, serviceItems, OVERRIDE } from "@/components/inbox/model";
import { gateOf } from "@/lib/api/l5";
import { readFileSync } from "node:fs";
import { button, html, noop, served, textOf } from "./support";

/* W-approvals-ui-32: platform-admin override answers are marked; with gate_admin_override=refused the platform admin's
   dialog shows the service's reason and disabled buttons (contracts/16 section 11.10, RW-02). */

describe("override answers are marked", () => {
  it("an answered gate or request with answered_as platform_admin_override carries the mark", () => {
    const out = answeredItems({
      closed: [{ run: "r1", approved: true, shape: "decision", by_name: "Platform Admin", at: "2026-12-10T10:00:00Z", answered_as: OVERRIDE }, { run: "r2", approved: true, shape: "decision", by_name: "Second Admin", at: "2026-12-10T09:00:00Z" }],
      requests: [{ id: "ar-1", kind: "gate", state: "answered", approved: true, workload: { id: "w", name: "W" }, answer: {}, answered_by: { kind: "person", name: "Platform Admin", answered_as: OVERRIDE }, answered_at: "2026-12-10T08:00:00Z" }],
    });
    expect(out.map((a) => [a.id, a.override])).toEqual([
      ["r1", true],
      ["r2", false],
      ["ar-1", true],
    ]);
    expect(readFileSync("components/inbox/inbox-page.tsx", "utf8")).toContain("a.override && <Tag tone=\"warn\">Platform-admin override</Tag>");
  });
  it("an inbox item carries answered_as as the service sends it", () => {
    expect(serviceItems([{ kind: "run_gate", id: "r1", answered_as: OVERRIDE }])[0].answered_as).toBe(OVERRIDE);
  });
  it("a waiting item whose answer would be recorded as an override (approvals' answers_as) is marked before answering (verify-1 N2)", () => {
    const marked = served("approval_request", "ar-5", { decisions: ["approve", "reject"], answers_as: OVERRIDE, detail: { shape: "decision" } });
    expect(marked.answers_as).toBe(OVERRIDE);
    expect(textOf(html(createElement(Eligibility, { item: marked })))).toContain("Your answer is recorded as a platform-admin override");
    expect(textOf(html(createElement(GovernanceDialog, { item: marked, ...noop })))).toContain("Your answer is recorded as a platform-admin override");
    expect(textOf(html(createElement(Eligibility, { item: served("approval_request", "ar-6", { answers_as: null }) })))).not.toContain("override");
    // A person the service bars sees its reason, not the mark.
    expect(textOf(html(createElement(Eligibility, { item: served("approval_request", "ar-7", { can_answer: false, why_not: "Not yours.", answers_as: OVERRIDE }) })))).not.toContain("override");
  });
});

describe("gate_admin_override refused", () => {
  const why = "gate_admin_override is refused: a platform admin may not answer a gate that names claims:reviewer";
  it("the platform admin's gate dialog shows the service's reason with disabled buttons", () => {
    const gate = gateOf({ run: "r-9", agent: "claims", node: "pay", shape: "decision", approvers: ["claims:reviewer"] });
    const m = html(createElement(ApproveDialog, { gates: [gate], readings: { "r-9": { can_answer: false, why_not: why, nobody_can_answer: false, nobody_why: null } }, onClose() {}, onAnswered() {} }));
    expect(button(m, "Approve")?.disabled).toBe(true);
    expect(textOf(m)).toContain(why);
  });
  it("and an application gate the same", () => {
    const m = html(createElement(GovernanceDialog, { item: served("approval_request", "ar-9", { can_answer: false, why_not: why, decisions: ["approve", "reject"], detail: { shape: "decision" } }), ...noop }));
    expect(button(m, "Approve")?.disabled).toBe(true);
    expect(textOf(m)).toContain(why);
  });
});
