import { describe, expect, it } from "vitest";
import { approveInTurn, groupItems, inTurn, turnLine, whoMust, workloadOf, type PartState } from "@/components/inbox/groups";
import type { InboxItem } from "@/components/inbox/model";
import type { BundleRead } from "@/components/onboarding/logic";

const item = (kind: string, id: string, extra: Partial<InboxItem> = {}): InboxItem => ({
  kind: kind as InboxItem["kind"], id, subject: { type: kind, id, name: id }, title: `${kind} ${id}`, asked_by: null, asked_at: null, deadline: null, state: "waiting",
  can_answer: true, why_not: null, nobody_can_answer: null, nobody_why: null, permission: "approve", decisions: ["approve", "reject"], answer_path: `/api/inbox/${kind}/${id}/answer`,
  source_path: "", changes_requested: [], answered_as: null, answers_as: null, keeps_note: [], detail: {}, ...extra,
});

const wl = item("workload", "case-bot", { subject: { type: "workload", id: "case-bot", name: "Case bot" }, permission: "configure" });
const uc = item("use_case", "uc-1", { detail: { workload: "case-bot" } });
const other = item("grant", "g-1", { detail: { subject: { op: "grant", grant_id: "x" } } });

const bundle: BundleRead = {
  bundle_id: "b1", workload_id: "case-bot", use_case_id: "uc-1", proposed_by: {}, created_at: "", state: "awaiting", workload_state: "proposed", key_prefix: null,
  steps: [
    { step: "workload_approval", what: "", permission: "configure", second_person: true, not: [], eligible: ["Admin One"], blocked_by: "", state: "awaiting", address: "", body: {} },
    { step: "use_case_approval", what: "", permission: "approve", second_person: true, not: [], eligible: ["Approver Two"], blocked_by: "", state: "awaiting", address: "", body: {} },
  ],
};

describe("inbox: one onboarding is one item", () => {
  it("groups a workload's approval with its use case's, and leaves other requests alone", () => {
    const groups = groupItems([uc, other, wl]);
    expect(groups.map((g) => g.key)).toEqual(["workload:case-bot", "grant:g-1"]);
    expect(groups[0].items.map((i) => i.id)).toEqual(["uc-1", "case-bot"]);
    expect(groups[0].name).toBe("Case bot");
    expect(workloadOf(other)).toBeNull();
  });
  it("approves the workload first, then its use case (the bundle's order)", () => {
    expect(inTurn([uc, wl], null).map((i) => i.id)).toEqual(["case-bot", "uc-1"]);
    expect(inTurn([uc, wl], bundle).map((i) => i.id)).toEqual(["case-bot", "uc-1"]);
  });
});

describe("inbox: an onboarding that joins an existing use case is one item too (12-18)", () => {
  it("groups the binding of the workload to the use case with the workload's approval, the workload first", () => {
    const agent = item("workload", "sast-ui-test", { subject: { type: "workload", id: "sast-ui-test", name: "SAST UI test" }, permission: "configure" });
    const binding = item("use_case_binding", "sast-ui-test", {
      subject: { type: "workload", id: "sast-ui-test", name: "SAST UI test" },
      detail: { use_case: { id: "uc-sast", name: "Static code analysis", workload: "sast" }, workload: { id: "sast-ui-test", name: "SAST UI test", kind: "agent" } },
    });
    const groups = groupItems([binding, agent]);
    expect(groups.map((g) => g.key)).toEqual(["workload:sast-ui-test"]);
    expect(workloadOf(binding)).toBe("sast-ui-test");
    expect(inTurn([binding, agent], null).map((i) => i.kind)).toEqual(["workload", "use_case_binding"]);
    const joined: BundleRead = { ...bundle, workload_id: "sast-ui-test", steps: [bundle.steps[0], { ...bundle.steps[1], step: "use_case_binding_approval" }] };
    expect(inTurn([binding, agent], joined).map((i) => i.kind)).toEqual(["workload", "use_case_binding"]);
  });
});

describe("inbox: one press approves each part in turn", () => {
  it("stops at a refusal, says what went through, and a second press finishes the rest", async () => {
    const sent: string[] = [];
    let refuse = true;
    const answer = async (i: InboxItem) => {
      sent.push(i.id);
      if (i.id === "uc-1" && refuse) return { ok: false, message: "the use case changed" };
      return { ok: true };
    };
    const first = await approveInTurn([uc, wl], {}, bundle, answer);
    expect(first["case-bot"]).toEqual({ state: "approved" });
    expect(first["uc-1"]).toEqual({ state: "failed", message: "the use case changed" });
    expect(turnLine([uc, wl], first)).toBe("1 of 2 approved. Press Approve again to finish the rest.");
    refuse = false;
    const second = await approveInTurn([uc, wl], first, bundle, answer);
    expect(sent).toEqual(["case-bot", "uc-1", "uc-1"]);
    expect(turnLine([uc, wl], second)).toBe("Every part is approved.");
  });
  it("after a refusal, the parts after it are not tried", async () => {
    const third = item("use_case", "uc-2", { detail: { workload: "case-bot" } });
    const out = await approveInTurn([wl, uc, third], {}, null, async (i) => (i.id === "case-bot" ? { ok: false, message: "no" } : { ok: true }));
    expect(out["uc-1"]).toEqual({ state: "not tried" });
    expect(out["uc-2"]).toEqual({ state: "not tried" });
  });
  it("a part this person may not take names who can, from the bundle, and the rest goes on", async () => {
    const notMine = { ...uc, can_answer: false, why_not: "approving a use case needs the 'approve' permission, which your role does not hold" };
    const out: Record<string, PartState> = await approveInTurn([wl, notMine], {}, bundle, async () => ({ ok: true }));
    expect(out["case-bot"]).toEqual({ state: "approved" });
    expect(out["uc-1"]).toEqual({ state: "not yours", who: "Approver Two can approve this part." });
    expect(turnLine([wl, notMine], out)).toBe("1 of 2 approved; the rest needs someone else.");
    expect(whoMust(notMine, null)).toMatch(/someone who may approve use cases/);
  });
});

describe("inbox: a group is grouped before the view is chosen", () => {
  it("shows an onboarding under Mine when any part is yours, whole, and never under Others too", async () => {
    const { groupsFor } = await import("@/components/inbox/groups");
    const notMine = { ...uc, can_answer: false };
    const all = () => true;
    const mine = groupsFor([wl, notMine, other], "mine", all);
    expect(mine.map((g) => g.key)).toEqual(["workload:case-bot", "grant:g-1"]);
    expect(mine[0].items.map((i) => i.id)).toEqual(["case-bot", "uc-1"]);
    expect(groupsFor([wl, notMine, other], "others", all)).toEqual([]);
    const onlyOthers = groupsFor([{ ...wl, can_answer: false }, notMine], "others", all);
    expect(onlyOthers.map((g) => g.items.length)).toEqual([2]);
    // A filter that matches one part keeps the whole group.
    expect(groupsFor([wl, notMine], "mine", (i) => i.kind === "use_case")[0].items.length).toBe(2);
  });
});
