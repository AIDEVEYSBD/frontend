import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

import { GovernanceDialog, HoldDialog, WorkloadHoldDialog } from "@/components/inbox/answer-dialog";
import { button, html, noop, served, textOf } from "./support";

/* An approval names each app whose sign-in it changes, old and new; a reached limit says when a raise of it already waits. */

const oidc = (over: Record<string, unknown> = {}) => ({ protocol: "oidc", client_id: "sso_a", name: "Desk web", keys: [{ kid: "k1", sha256: "a1" }], redirect_uris: ["https://old.test/cb"], post_logout_redirect_uris: [], backchannel_logout_uri: null, home_url: "https://desk.test", jwks_uri: null, ...over });
const saml = (over: Record<string, unknown> = {}) => ({ protocol: "saml", entity_id: "https://sp.test", acs_urls: ["https://sp.test/acs"], slo_url: null, slo_backchannel_url: null, certificate: { sha256: "c1", subject: "CN=old", expires_at: "2027-01-01T00:00:00Z" }, ...over });
const SIGNINS = [
  { app: "desk", label: "Case desk", opens: false, was: [oidc(), oidc({ client_id: "sso_b", name: "Untouched", redirect_uris: ["https://same.test/cb"] })], now: [oidc({ redirect_uris: ["https://new.test/cb"], keys: [{ kid: "k2", sha256: "b2" }] }), oidc({ client_id: "sso_b", name: "Untouched", redirect_uris: ["https://same.test/cb"] })] },
  { app: "claims", label: "Claims", opens: false, was: [saml()], now: [saml({ certificate: { sha256: "c2", subject: "CN=new", expires_at: null } })] },
  { app: "fresh", label: "Fresh app", opens: true, was: [], now: [oidc({ client_id: "sso_f", redirect_uris: ["https://fresh.test/cb"] })] },
];
const held = (subject: Record<string, unknown>, over = {}) => served("grant", "ar-w1", { permission: "iam", decisions: ["approve", "reject"], detail: { subject: { op: "change", what: "import", ...subject } }, ...over });
const dialog = (item: ReturnType<typeof served>) => html(createElement(GovernanceDialog, { item, ...noop }));

describe("the sign-ins an access change changes", () => {
  for (const [name, subject] of [["workbook", { call: "workbook", args: [{ changes: [{ op: "oidc" }] }] }], ["one change", { call: "update_app", args: [{}] }]] as const)
    it(`${name}: each app by name, with the old and the new address, key and certificate`, () => {
      const t = textOf(dialog(held({ ...subject, signins: SIGNINS })));
      expect(t).toContain("Sign-in of Case desk changes");
      expect(t).toContain("Returns people to Now https://old.test/cb After approval https://new.test/cb");
      expect(t).toContain("Keys Now k1, fingerprint a1 After approval k2, fingerprint b2");
      expect(t).toContain("Certificate Now CN=old, expires 2027-01-01, fingerprint c1 After approval CN=new, fingerprint c2");
      expect(t).toContain("Fresh app goes live");
      expect(t).toContain("https://fresh.test/cb");
      expect(t).toContain("Home page https://desk.test");
      expect(t).not.toContain("https://same.test/cb");
    });
  it("what cannot be shown cannot be approved, says why, and can be refused", () => {
    const why = "This request doesn't show whose sign-in it changes, so it can't be approved. Refuse it, and have it sent again.";
    const m = dialog(held({ call: "workbook", args: [{ changes: [{ op: "oidc" }] }] }, { can_answer: false, can_refuse: true, why_not: why }));
    expect(button(m, "Approve")?.disabled).toBe(true);
    expect(button(m, "Refuse")?.disabled).toBe(false);
    expect(textOf(m)).toContain(why);
  });
});

describe("a raise that already waits", () => {
  const raise_waits = { change: "pc_1", asked_by: "ann@example.test", title: "desk: raise the daily spending limit from $2 to $5 for 30 days" };
  it("a workload's limit: says who asked for what, Raise is off, Keep and Stop stay on", () => {
    const item = (w: unknown) => served("workload_budget_hold", "ar-h1", { decisions: ["raise", "keep", "stop"], detail: { hold: { limit: 2, used: 2 }, raise_waits: w } });
    const m = html(createElement(WorkloadHoldDialog, { item: item(raise_waits), ...noop }));
    expect(textOf(m)).toContain("A raise already waits in Approvals, asked by ann@example.test");
    expect(textOf(m)).toContain(raise_waits.title);
    expect(textOf(m)).not.toContain("Raise the limit to");
    expect([button(m, "Raise")?.disabled, button(m, "Keep the limit")?.disabled, button(m, "Stop the run")?.disabled]).toEqual([true, false, false]);
    expect(textOf(html(createElement(WorkloadHoldDialog, { item: item(null), ...noop })))).not.toContain("already waits");
  });
  it("a run's limit: Continue is off while one waits, Stop stays on", () => {
    const at = (w: unknown) => html(createElement(HoldDialog, { item: served("budget_hold", "h1", { detail: { raise_waits: w } }), hold: { id: "h1" } as never, ...noop }));
    expect([button(at(raise_waits), "Continue with a higher ceiling")?.disabled, button(at(raise_waits), "Stop the run")?.disabled]).toEqual([true, false]);
    expect(button(at(null), "Continue with a higher ceiling")?.disabled).toBe(false);
  });
  it("the request reads as a reached limit, without the hold's id", () => {
    const t = textOf(dialog(served("policy_change", "pc_1", { title: raise_waits.title, detail: { target_kind: "limit_raise", target_id: "ar_0123", summary: [raise_waits.title] } })));
    expect(t).toContain("Changes A reached limit");
    expect(t).not.toContain("ar_0123");
  });
});
