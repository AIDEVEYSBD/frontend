import { describe, expect, it, vi } from "vitest";
import { createElement, type FunctionComponent } from "react";
import { readFileSync } from "node:fs";

vi.mock("@/components/drill", () => import("./support"));

import { Eligibility, GovernanceDialog, HoldDialog, MissingDialog, RequestFormDialog, WorkloadHoldDialog } from "@/components/inbox/answer-dialog";
import { answerable } from "@/components/inbox/model";
import { html, noop, served, textOf } from "./support";

/* W-approvals-ui-07, -59, -30, -54: who may answer, in the service's words only. */

const NOBODY = { can_answer: false, why_not: "You started this run, so another person decides.", nobody_can_answer: true, nobody_why: "nobody can answer this item: 2 people hold approve, and each is barred" };

describe("Nobody can answer this, and your own reason", () => {
  it("renders two short lines: nobody, and the person's reason", () => {
    const t = textOf(html(createElement(Eligibility, { item: served("approval_request", "ar-1", NOBODY) })));
    expect(t).toBe("Nobody can answer this You started this run, so another person decides.");
    expect(answerable(served("peer", "p", NOBODY))).toEqual({ tone: "err", head: "Nobody can answer this", own: "You started this run, so another person decides." });
  });

  const dialogs: [string, FunctionComponent<never>, Record<string, unknown>][] = [
    ["application gate (form)", RequestFormDialog as never, { kind: "approval_request", detail: { shape: "form", fields: [] } }],
    ["native hold", HoldDialog as never, { kind: "budget_hold" }],
    ["workload hold", WorkloadHoldDialog as never, { kind: "workload_budget_hold", decisions: ["raise", "keep", "stop"] }],
    ["governance", GovernanceDialog as never, { kind: "policy_change" }],
    ["missing gate", MissingDialog as never, { kind: "run_gate" }],
  ];
  it.each(dialogs)("the %s dialog shows why nobody can", (_, Dialog, extra) => {
    const item = served(String(extra.kind), "x", { ...NOBODY, ...extra });
    const t = textOf(html(createElement(Dialog as FunctionComponent<Record<string, unknown>>, { item, hold: undefined, why: "not read", ...noop })));
    expect(t).toContain("Why nobody can 2 people hold approve, and each is barred");
    expect(t).toContain("You started this run, so another person decides.");
  });
});

describe("only the service's reading", () => {
  it("can_answer true is green; a reading the service did not send is neutral and says so", () => {
    expect(html(createElement(Eligibility, { item: served("peer", "p", { can_answer: true }) }))).toContain("Yours to answer");
    const unknown = served("peer", "p", { can_answer: undefined });
    expect(textOf(html(createElement(Eligibility, { item: unknown })))).toBe("The service did not say whether you may answer; it checks when you do.");
    expect(answerable(unknown).tone).toBe("neutral");
  });

  it("the console computes no eligibility of its own in the inbox and has no deadlines_paused line", () => {
    const files = ["components/inbox/model.ts", "components/inbox/answer-dialog.tsx", "components/inbox/inbox-page.tsx", "lib/api/approvals-ui.ts"].map((f) => readFileSync(f, "utf8")).join("\n");
    expect(files).not.toMatch(/gateReading|attachmentReading|holdReading|useCaseReading|toolServerReading|peerReading|connectionReading|gateAccess|reading_by/);
    expect(files).not.toContain("deadlines_paused");
    expect(files).not.toContain("deadlinesPaused");
  });
});
