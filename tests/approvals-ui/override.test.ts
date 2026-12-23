import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

import { ApproveDialog } from "@/components/approve";
import { Eligibility, GovernanceDialog } from "@/components/inbox/answer-dialog";
import { answeredOf, serviceItems, OVERRIDE } from "@/components/inbox/model";
import { AnsweredTable } from "@/components/inbox/answered";
import { gateOf } from "@/lib/api/l5";
import { button, html, noop, served, textOf } from "./support";

/* W-approvals-ui-32: platform-admin override answers are marked; with gate_admin_override=refused the platform admin's
   dialog shows the service's reason and disabled buttons (contracts/16 section 11.10, RW-02). */

describe("override answers are marked", () => {
  it("an answered item the listing serves with answered_as platform_admin_override carries the mark", () => {
    const out = answeredOf([
      { kind: "run_gate", id: "r1:3", title: "Gate", answered_by: { name: "Platform Admin" }, answered_at: "2026-12-10T10:00:00Z", approved: true, answered_as: OVERRIDE, run: "r1" },
      { kind: "run_gate", id: "r2:3", title: "Gate", answered_by: { name: "Second Admin" }, answered_at: "2026-12-10T09:00:00Z", approved: true, answered_as: null, run: "r2" },
      { kind: "gate", id: "ar-1", title: "Pay", answered_by: { name: "Platform Admin" }, answered_at: "2026-12-10T08:00:00Z", approved: true, answered_as: OVERRIDE },
    ]);
    expect(out.map((a) => [a.id, a.override])).toEqual([
      ["r1:3", true],
      ["r2:3", false],
      ["ar-1", true],
    ]);
    const m = html(createElement(AnsweredTable, { items: out }));
    expect(m.match(/Platform-admin override/g)).toHaveLength(2);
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

describe("an own sign-in request", () => {
  it("may be refused by whoever asked for or changed it, and not approved", () => {
    const own = (can_refuse: boolean) => served("sso_app", "ar-1", { can_answer: false, can_refuse, why_not: "you proposed this", decisions: ["approve", "reject"] });
    const off = (can_refuse: boolean, label: string) => new RegExp(`<button[^>]*disabled=""[^>]*>[^<]*${label}<`).test(html(createElement(GovernanceDialog, { item: own(can_refuse), ...noop })));
    expect([off(true, "Refuse"), off(true, "Approve"), off(false, "Refuse")]).toEqual([false, true, true]);
  });
});
