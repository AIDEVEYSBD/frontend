import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The signed-in person: an admin who may configure and approve. Whose email it is decides the second-person bars.
const me = vi.hoisted(() => ({ email: "lead@example.com" }));
vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = () => ({ name: "Lead", email: me.email, sub: "sso:lead", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure", "approve"] });
  return { ...real, useSession: () => ({ session: session(), loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/onboarding" }));

import { bundleOf, inboxReadings } from "@/lib/api/onboarding";
import { ActionBody, bundleView, changeOff, openAction, StatusScreen, type View } from "@/components/onboarding/status";
import { PlanApprovals } from "@/components/onboarding/review";
import { keyWorks } from "@/components/onboarding/wizard";
import { utc, type BundleRead } from "@/components/onboarding/logic";
import { buttons as controlsOf } from "./onboarding/markup";

/** `GET /api/onboarding/{id}` as workloads answers it (api/workloads.md section 6). */
const bundleAnswer = (patch: Record<string, unknown> = {}, step: Record<string, unknown> = {}): BundleRead =>
  bundleOf({
    bundle_id: "ob-1",
    workload_id: "app-1",
    use_case_id: null,
    proposed_by: { email: "lead@example.com", kind: "person" },
    created_at: "2026-12-10T10:00:00Z",
    state: "awaiting_approval",
    workload_state: "proposed",
    key_prefix: "afapp_12345678",
    steps: [
      {
        step: "workload_approval",
        what: "approve the application",
        permission: "configure",
        second_person: true,
        not: ["lead@example.com"],
        eligible: ["second@example.com"],
        blocked_by: "",
        state: "awaiting",
        address: "POST /api/workloads/register/app-1/approve",
        body: { digest: "sha256:abcdef0123456789abcdef" },
        ...step,
      },
    ],
    ...patch,
  });

const screen = (view: View | null, extra: Partial<Parameters<typeof StatusScreen>[0]> = {}) =>
  renderToStaticMarkup(createElement(StatusScreen, { kind: "application", id: "app-1", view, error: "", notFound: "", readings: {}, inboxError: "", appApproval: "record", reload: () => {}, ...extra })).replace(/&#x27;/g, "'");
// Buttons by their visible label (the screen-reader reason is not part of it). Off = disabled, or aria-disabled with its
// reason (the shell's Button, W-shell-39; tests/onboarding/markup.ts).
const buttons = (markup: string) => controlsOf(markup);
const enabled = (markup: string, text: string) => buttons(markup).filter((b) => b.text.includes(text) && !b.off);
/** The buttons labelled `text` that are off, each with the reason it gives. */
const offWithReason = (markup: string, text: string) => buttons(markup).filter((b) => b.text.includes(text) && b.off).map((b) => b.reason);

describe("an id that does not exist (W-onboarding-30)", () => {
  it("says there is none, links back, and shows no progress or key caption", () => {
    const out = screen(null, { kind: "agent", id: "no-such-agent", notFound: "There is no agent no-such-agent" });
    expect(out).toContain("There is no agent no-such-agent.");
    expect(out).toContain('href="/workloads"');
    expect(out).toContain("Back to Workloads");
    expect(out).not.toContain("Approval progress");
    expect(out).not.toContain("Shown once");
  });
});

describe("the action dialogs (W-onboarding-60, W-onboarding-64)", () => {
  it("open clean: a refusal or note never carries into the next one", () => {
    const view = bundleView("application", bundleAnswer(), "second@example.com", {});
    const first = { ...openAction({ what: "approve", on: view.waiting[0] }), error: "409: changed since", note: "x" };
    expect(first.error).toBeTruthy();
    expect(openAction({ what: "changes", on: view.waiting[0] })).toEqual({ action: { what: "changes", on: view.waiting[0] }, error: "", note: "" });
    expect(openAction(null)).toEqual({ action: null, error: "", note: "" });
  });

  it("have one button of their own: the action; dismissing is the dialog's Close", () => {
    const view = bundleView("application", bundleAnswer(), "second@example.com", {});
    for (const what of ["approve", "changes"] as const) {
      const out = renderToStaticMarkup(createElement(ActionBody, { state: openAction({ what, on: view.waiting[0] }), busy: false, onNote: () => {}, onAct: () => {} }));
      // Approving also draws the two mode choices, which are radios, not actions.
      const own = buttons(out.replace(/<button[^>]*role="radio"[\s\S]*?<\/button>/g, ""));
      expect(own).toHaveLength(1);
      expect(own[0].text).toBe(what === "approve" ? "Approve" : "Send back");
    }
  });
});

describe("Request changes follows the inbox's answer for the item (W-onboarding-32)", () => {
  const view = bundleView("application", bundleAnswer(), "second@example.com", {});
  const w = view.waiting[0];

  it("is off while the inbox is read, when it cannot be read, and when it does not list the item", () => {
    expect(changeOff(w, null, "")).toBe("reading the approvals inbox");
    expect(changeOff(w, null, "503")).toMatch(/could not be read: 503/);
    expect(changeOff(w, {}, "")).toBe("the approvals inbox does not list this item");
  });

  it("is on when the inbox lists the item and can answer it, and the button follows", () => {
    const listed = inboxReadings({ items: [{ kind: "workload", id: "app-1", can_answer: true, decisions: ["approve", "request_changes"], changes_requested: [] }] }, [{ kind: "workload", id: "app-1" }]);
    expect(changeOff(w, listed, "")).toBe("");
    me.email = "second@example.com";
    expect(enabled(screen(view, { readings: listed }), "Request changes")).toHaveLength(1);
    expect(enabled(screen(view, { readings: {} }), "Request changes")).toHaveLength(0);
    expect(offWithReason(screen(view, { readings: {} }), "Request changes")).toEqual([expect.stringContaining("the approvals inbox does not list this item")]);
    me.email = "lead@example.com";
  });

  it("marks a pending change request on the progress row, with who and when in UTC (W-onboarding-55, W-onboarding-54)", () => {
    const asked = inboxReadings(
      { items: [{ kind: "workload", id: "app-1", can_answer: true, decisions: ["approve"], changes_requested: [{ by: { name: "Second" }, at: "2026-12-10T12:30:00Z", note: "name the owner" }] }] },
      [{ kind: "workload", id: "app-1" }],
    );
    const out = screen(view, { readings: asked });
    expect(out).toContain("Changes asked");
    expect(out).toContain("Second asked for changes at 2026-12-10 12:30 UTC");
    expect(utc("2026-12-10T12:30:45Z")).toBe("2026-12-10 12:30 UTC");
  });
});

describe("the second-person control switched off (W-onboarding-73)", () => {
  it("lets the proposer approve, and Review says the proposer may give it", () => {
    const off = bundleAnswer({}, { second_person: false, not: [] });
    const view = bundleView("application", off, "lead@example.com", {});
    expect(view.waiting[0].barred).toBe("");
    const out = screen(view);
    expect(enabled(out, "Approve")).toHaveLength(1);
    expect(out).not.toMatch(/second person|someone else approves/i);
    const plan = renderToStaticMarkup(createElement(PlanApprovals, { plan: { valid: true, digest: "sha256:0123456789abcdef0123", problems: [], steps: [{ step: "workload_approval", what: "approve the application", permission: "configure", second_person: false, eligible: ["lead@example.com"], blocked_by: "" }] } }));
    expect(plan).toContain("the proposer may give it");
    // The digest in the header is labelled as the bundle's, not the workload's (W-onboarding-65).
    expect(plan).toMatch(/bundle <code[^>]*>sha256:0123456789ab/);
  });

  it("bars the proposer while it is on", () => {
    const view = bundleView("application", bundleAnswer(), "lead@example.com", {});
    expect(view.waiting[0].barred).toBe("You proposed this, so someone else approves it");
    expect(enabled(screen(view), "Approve")).toHaveLength(0);
    expect(offWithReason(screen(view), "Approve")).toEqual([expect.stringContaining("You proposed this, so someone else approves it")]);
  });
});

describe("a machine proposer (W-onboarding-74)", () => {
  it("names the key and the persons behind it, and none of them may approve", () => {
    const b = bundleAnswer({ proposed_by: { email: "afk_build01", kind: "key" } }, { not: ["afk_build01", "lead@example.com"] });
    const view = bundleView("application", b, "lead@example.com", {});
    expect(view.machine).toEqual({ key: "afk_build01", behind: ["lead@example.com"] });
    const out = screen(view);
    expect(out).toMatch(/Proposed by the key .*afk_build01.*, on behalf of lead@example.com; none of them may approve it\./);
    expect(enabled(out, "Approve")).toHaveLength(0);
    const why = offWithReason(out, "Approve");
    expect(why).toHaveLength(1);
    expect(why[0]).toMatch(/\S/);
  });
});

describe("the key caption on the status page (W-onboarding-42, W-onboarding-53)", () => {
  it("follows application_approval, and the result's key chip turns green only when the key works", () => {
    const view = bundleView("application", bundleAnswer(), "second@example.com", {});
    expect(screen(view, { appApproval: "enforce" })).toContain("Its calls are refused until a platform admin approves it.");
    expect(screen(view, { appApproval: "record" })).toContain("It works now; its approval is recorded");
    expect(screen(view, { appApproval: null })).toContain("which this service does not list");
    expect(screen(view)).toContain("A new key is minted by rotation on the workload's page.");
    expect([keyWorks({ kind: "application", approvedNow: false }, "record"), keyWorks({ kind: "application", approvedNow: false }, "enforce"), keyWorks({ kind: "application", approvedNow: false }, null), keyWorks({ kind: "agent", approvedNow: false }, "record"), keyWorks({ kind: "agent", approvedNow: true }, null)]).toEqual([true, false, false, false, true]);
  });
});
