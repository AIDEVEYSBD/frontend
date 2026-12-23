import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MODE_ALWAYS, MODE_SAYS, detectionFamily, detectionLook, detectionPageOf, workloadModesOf } from "@/lib/api/security-ui";
import { approveOff, modeOutcome, ruleModeOf, whoApproves } from "@/lib/rule-mode";
import { ApproveDialog, ModeBarView, ModeChoice } from "@/components/apps/rule-mode";
import { policyRows } from "@/components/apps/agent-policy";
import { WorkloadControlsList } from "@/components/security/workload-controls";
import { DetectionFacts } from "@/components/security/detections";
import { modeFieldsOf } from "@/components/security/screening-modes";
import { LetThroughStrip } from "@/components/run-let-through";
import { ActionBody, bundleView, openAction, recordsView } from "@/components/onboarding/status";
import { GovernanceDialog } from "@/components/inbox/answer-dialog";
import { GroupApproveDialog } from "@/components/inbox/group-dialog";
import { answerItem } from "@/lib/api/approvals-ui";
import { approveAttached } from "@/lib/api/l2";
import { rowOf, takeStep } from "@/lib/api/onboarding";
import { ScreeningStep, type StepProps } from "@/components/onboarding/steps";
import { attachBody, applicationBody, emptyDraft } from "@/components/onboarding/logic";
import { draftFromAgent } from "@/components/onboarding/resubmit";
import type { InboxItem } from "@/components/inbox/model";

vi.mock("@/lib/use-session", async (original) => ({
  ...(await original<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { sub: "s", email: "second@example.com", appRoles: ["administrator"], permissions: ["view", "configure", "approve"] }, loaded: true, can: () => true, signOut: async () => {} }),
}));
// The modal portals into the page; here its title, body and foot are drawn in place.
vi.mock("@/components/drill", async (original) => ({
  ...(await original<typeof import("@/components/drill")>()),
  DrillModal: ({ title, children, foot }: { title: ReactNode; children: ReactNode; foot?: ReactNode }) => createElement("div", null, title, children, foot),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, replace() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
afterEach(() => vi.unstubAllGlobals());

const html = (e: ReactElement) => renderToStaticMarkup(e).replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const text = (m: string) => m.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const checked = (m: string) => (m.match(/aria-checked="true"/g) ?? []).length;
/** Whether the button whose label is exactly `label` is off. */
const off = (m: string, label: string) => {
  const found = [...m.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].filter((b) => text(b[2]).trim().startsWith(label));
  expect(found.length).toBeGreaterThan(0);
  return found.every((b) => /\sdisabled(=|\s|$)|aria-disabled="true"/.test(b[1]));
};
const rule = (mode: "monitor" | "enforce" | null, line = "") => ruleModeOf({ enforcement: { mode, chosen: mode !== null, line, exceptions: [] } })!;
const item = (extra: Partial<InboxItem> = {}): InboxItem => ({
  kind: "workload", id: "agent-1", subject: { type: "workload", id: "agent-1", name: "Agent one" }, title: "Approval of agent one", asked_by: null, asked_at: null, deadline: null, state: "awaiting_approval",
  can_answer: true, why_not: null, nobody_can_answer: null, nobody_why: null, permission: "configure", decisions: ["approve", "reject"], answer_path: "/api/inbox/workload/agent-1/answer",
  source_path: "", changes_requested: [], answered_as: null, answers_as: null, keeps_note: [], detail: { digest: "sha256:aa", policy: { screening_mode: "monitor" } }, ...extra,
});
const stub = (status: number, body: unknown) => {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string | Request, init?: RequestInit) => {
    calls.push({ url: typeof url === "string" ? url : url.url, body: init?.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  });
  return calls;
};

describe("1. approving takes a choice", () => {
  it("offers both with the owner's lines, neither picked, what registration asked for said, and what always applies", () => {
    const m = html(createElement(ModeChoice, { app: "", value: "", onChange: () => {}, asked: "monitor" }));
    expect(checked(m)).toBe(0);
    for (const s of ["Monitor and alert", "Enforce", MODE_SAYS.monitor, MODE_SAYS.enforce, MODE_ALWAYS, "Asked for when it was registered: Monitor and alert"]) expect(text(m)).toContain(s);
  });
  it("keeps Approve off, with a plain reason, in every place that approves one", () => {
    const why = approveOff("");
    const bundle = bundleView("agent", { bundle_id: "b", workload_id: "agent-1", use_case_id: null, proposed_by: {}, created_at: "", state: "awaiting", workload_state: "proposed", key_prefix: null, steps: [{ step: "workload_approval", what: "", permission: "configure", second_person: true, not: [], eligible: [], blocked_by: "", state: "awaiting", address: "POST /api/attached/agent-1/approve", body: { digest: "sha256:aa" } }] } as never, "second@example.com", {});
    const dialogs = [
      createElement(ApproveDialog, { app: "agent-1", name: "Agent one", asked: "enforce", line: "", onApprove: async () => {}, onClose: () => {} }),
      createElement(ActionBody, { state: openAction({ what: "approve", on: bundle.waiting[0] }), busy: false, onNote: () => {}, onAct: () => {} }),
      createElement(GovernanceDialog, { item: item(), onClose: () => {}, onAnswered: () => {}, onReload: () => {} }),
      createElement(GroupApproveDialog, { group: { key: "k", name: "Agent one", workload: "agent-1", items: [item()] }, onClose: () => {}, onAnswered: () => {}, onOpenPart: () => {} }),
    ];
    for (const d of dialogs) {
      const m = html(d);
      expect(checked(m)).toBe(0);
      expect(text(m)).toContain(why);
      expect(off(m, "Approve")).toBe(true);
    }
  });
  it("turns Approve on once picked, and asks a use case for no mode", () => {
    const w = recordsView("agent", { id: "agent-1", name: "A", owner: "", blocked: false, key_prefix: null, policy_digest: "d", approve_path: "/x", approval: null }, { id: "u", name: "U", state: "awaiting_approval", workload: "agent-1", owner: null, registered_by: null, approved_by: null }, "").waiting;
    const body = (on: (typeof w)[number], mode?: "monitor") => html(createElement(ActionBody, { state: { ...openAction({ what: "approve", on }), mode }, busy: false, onNote: () => {}, onAct: () => {} }));
    expect(off(body(w[0], "monitor"), "Approve")).toBe(false);
    expect(off(body(w[1]), "Approve")).toBe(false);
    expect(body(w[1])).not.toContain("data-mode-choice");
  });
  it("sends the choice at every door", async () => {
    const calls = stub(200, { agent: {}, workload: {} });
    await approveAttached("agent-1", "sha256:aa", "monitor");
    await takeStep({ step: "workload_approval", address: "POST /api/workloads/register/agent-1/approve", body: { digest: "sha256:aa" } } as never, "enforce");
    expect((await answerItem(item(), "approve", { note: "", mode: "monitor" })).ok).toBe(true);
    expect(calls.map((c) => c.body)).toEqual([{ digest: "sha256:aa", screening_mode: "monitor" }, { digest: "sha256:aa", screening_mode: "enforce" }, { decision: "approve", digest: "sha256:aa", screening_mode: "monitor" }]);
    expect(calls[2].url).toContain("/api/inbox/workload/agent-1/answer");
  });
  it("sends nothing without a choice, and shows the service's own refusal when it comes", async () => {
    const calls = stub(400, { error: "choose how rules apply before you approve", field: "screening_mode", code: "mode_not_chosen" });
    expect(await answerItem(item(), "approve", {})).toMatchObject({ ok: false, message: expect.stringContaining("Choose Monitor and alert or Enforce first.") });
    expect(calls).toHaveLength(0);
    expect(await answerItem(item(), "approve", { mode: "enforce" })).toMatchObject({ ok: false, status: 400, message: expect.stringContaining("choose how rules apply before you approve") });
    await expect(approveAttached("agent-1", "d", "enforce")).rejects.toThrow("choose how rules apply before you approve");
  });
});

describe("2. the mode on its page, and changing it", () => {
  const bar = (r: ReturnType<typeof rule>, approved = true) => html(createElement(ModeBarView, { rule: r, approved, onChange: () => {} }));
  it("shows the mode with Change; one never chosen says so and what applies meanwhile", () => {
    expect(text(bar(rule("monitor", "Saros records and alerts.")))).toMatch(/Monitor and alert .*Saros records and alerts\..*Change/);
    const none = "Not chosen yet: approved before this choice existed, so it works as it did before.";
    const old = html(createElement(ModeBarView, { rule: ruleModeOf({ screening_mode: "enforce", enforcement: { mode: null, chosen: false, line: none, exceptions: [] } })!, approved: true, onChange: () => {} }));
    expect(old.match(/Not chosen yet/g)).toHaveLength(1);
    expect(old).toContain("Approved before this choice existed, so it works as it did before. Until someone chooses, Enforce applies.");
    expect(text(bar(rule(null, none)))).toContain("Not chosen yet Approved before this choice existed");
    expect(rowOf({ id: "a", kind: "agent", screening_mode: "enforce", enforcement: { mode: null, chosen: false, line: none } }).rule_mode).toMatchObject({ mode: null });
  });
  it("while it waits, a stated mode is what was asked for, and there is nothing to change yet", () => {
    const m = text(bar(rule("monitor", "Saros records and alerts."), false));
    expect(m).toContain("Asked for: Monitor and alert");
    expect(m).not.toContain("Saros records and alerts.");
    expect(m).not.toContain("Change");
  });
  it("says who must approve, and never says done for a change that waits or failed", () => {
    expect(whoApproves("monitor", true)).toContain("second admin must approve");
    expect(whoApproves("monitor", null)).toContain("second admin must approve");
    expect(whoApproves("enforce", true)).toContain("Applies at once");
    expect(modeOutcome({ id: "pc-1", state: "pending" }, "monitor")).toMatchObject({ kind: "sent", text: expect.stringContaining("Sent for approval") });
    expect(modeOutcome({ id: "pc-1", state: "applied" }, "enforce").kind).toBe("done");
    for (const state of ["failed", "approved", ""]) expect(modeOutcome({ id: "pc-1", state }, "enforce").kind).toBe("failed");
  });
  it("lets Enforce be chosen for one never chosen, whose value in effect is already enforce", () => {
    const [w] = workloadModesOf({ workloads: [{ id: "a", kind: "agent", screening_mode: "enforce", screening_modes: {}, enforcement: { mode: null, chosen: false } }] })!;
    expect(w.unchosen).toBe(true);
    expect(modeFieldsOf(w, "enforce", {})).toEqual({ screening_mode: "enforce" });
  });
});

describe("3. nothing says stopped for an app on Monitor and alert", () => {
  const page = detectionPageOf({ detections: [
    { id: "1", workload_id: "agent-1", run_id: "r", completion_id: "c", place: "tool_call", control: "write_tools", family: "write_tools", action: "monitored", mode: "monitor", softened: true, reasons: ["it writes"], enforcement_point: "broker" },
    { id: "2", workload_id: "agent-1", run_id: "r", place: "prompt", control: "screener", family: "screener_unavailable", action: "monitored", mode: "monitor", softened: true, reasons: [] },
  ] })!;
  const stopped = /\b(blocked|refused|enforced at|softened|protected)\b/i;
  it("a flagged call reads as gone through; an unscreened one as not screened", () => {
    expect(detectionLook(page.detections[0]).label).toBe("went through, flagged");
    expect(detectionFamily(page.detections[0])).toBe("Write tool used");
    expect(detectionLook(page.detections[1]).label).toBe("went through, not screened");
    const facts = text(html(createElement(DetectionFacts, { d: page.detections[0] })));
    expect(facts).toContain("The call went through unchanged.");
    expect(facts).not.toMatch(stopped);
  });
  it("the run lists them as flagged, not stopped, and draws nothing when there are none", () => {
    const strip = (p: typeof page | null, error = "") => html(createElement(LetThroughStrip, { page: p, error, open: true, onToggle: () => {} }));
    expect(text(strip(page))).toMatch(/Flagged, not stopped 1 went through.*1 went through without being screened/);
    expect(text(strip(page))).not.toMatch(stopped);
    expect(strip({ ...page, detections: [] })).toBe("");
    const fetched = { ...page.detections[0], id: "noted", family: "tool_policy", reasons: ["Fetched a page after reading outside content (via web.search).", "Noted only."] };
    expect(text(strip({ ...page, detections: [fetched] }))).toMatch(/Flagged, not stopped 1 only noted/);
    expect(text(strip({ ...page, detections: [fetched] }))).not.toContain("Enforce would have");
    expect(text(html(createElement(DetectionFacts, { d: fetched })))).toContain("In Enforce it would go through too.");
    expect(text(strip(null, "503"))).toContain("could not be read");
  });
  it("its policy and controls in force say flagged", () => {
    const a = { id: "agent-1", grants: [], gate_at: "write", models: [], fallbacks: [], limits: {}, screening_mode: "monitor", enforcement: { mode: "monitor", chosen: true, line: "" } } as never;
    const rows = Object.fromEntries(policyRows(a, { controls: [], presets: [] } as never, ""));
    expect(rows.Gate).toBe("Write, risky and destructive calls: flagged, not held");
    expect(rows["Content and risk rules"]).toBe(`Monitor and alert: ${MODE_SAYS.monitor}`);
    const list = (value: string) => html(createElement(WorkloadControlsList, { controls: [{ key: "screening_mode", label: "Screening mode", value, source: "workload policy" }] }));
    expect(text(list("monitor"))).toContain("flag a call and let it through");
    expect(list("enforce")).not.toContain("data-monitored");
  });
});

describe("4. the onboarding form asks with the same two names", () => {
  const step = (screeningMode: "" | "monitor") => html(createElement(ScreeningStep, { draft: { ...emptyDraft("application"), screeningMode }, set: () => {}, choices: {} } as unknown as StepProps));
  it("one setting, nothing picked, and says the approver chooses", () => {
    expect(checked(step(""))).toBe(0);
    expect(checked(step("monitor"))).toBe(1);
    expect(text(step(""))).toMatch(/Monitor and alert .*Enforce .*The person who approves it chooses/);
    expect(step("").match(/role="radiogroup"/g)).toHaveLength(1);
  });
  it("sends the mode only when picked, either one; a waiting record nobody chose for opens unpicked", () => {
    for (const mode of ["monitor", "enforce"] as const) expect(attachBody({ ...emptyDraft("agent"), screeningMode: mode }, []).screening_mode).toBe(mode);
    expect("screening_mode" in attachBody(emptyDraft("agent"), [])).toBe(false);
    expect("screening_mode" in (applicationBody(emptyDraft("application")).policy as object)).toBe(false);
    expect(draftFromAgent({ id: "a", screening_mode: "enforce", enforcement: { mode: null, chosen: false } }, "o").screeningMode).toBe("");
  });
});
