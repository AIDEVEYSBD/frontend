import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

/* W3-approvals-ui-01: sharing a deliverable goes to the door the service mounts, `POST /api/deliverables/{id}/shares`
   (agentfactory/api/routes/results.py share_deliverable; api/approvals.md 10.38), with its body `{with: {user} | {group},
   note?}`; the 201 answer (results/deliverables.py _share_view) and a 403 sentence are shown as the service said them.
   Share is drawn without asking `GET /api/doors` (doors.json has no shares row); a person without the sharer's
   permission sees it off with the reason (W3-approvals-ui-02: shell's Button marks that `aria-disabled` with a title). */

const state = vi.hoisted(() => ({ permissions: ["view"] as string[] }));
vi.mock("@/lib/use-session", () => ({
  useSession: () => ({ session: { sub: "u", email: "auditor@example.test", name: "Auditor", permissions: state.permissions, appRoles: ["auditor"] }, loaded: true, failure: null, can: (p: string) => state.permissions.includes(p), signOut: async () => {} }),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/deliverables" }));
vi.mock("@/components/drill", async () => ({ ...(await import("./support")), DrillLink: () => null, useDrill: () => ({ open() {} }) }));

import { DeliverableDetailView, SHARE_PERMISSION, ShareOutcomeLine, SharesList } from "@/components/deliverables";
import { deliverableViewOf } from "@/lib/api/l8b";
import { shareBody, shareDeliverable, sharesOf } from "@/lib/api/approvals-ui";
import { button, html, offWithReason, textOf } from "./support";

afterEach(() => vi.unstubAllGlobals());

const deliverable = deliverableViewOf({ id: "d-1", run: "r-1", agent: "report-writer", title: "Quarterly report", state: "reviewed", history: [{ state: "draft", entry: "e-1", applied: true }], file: { available: true } });
const view = () => html(createElement(DeliverableDetailView, { deliverable }));

/** The 201 answer of the shares door, field for field as `_share_view` builds it. */
const made = { id: 7, deliverable: "d-1", with: { kind: "user", id: "u-7", label: "Dana Reviewer" }, note: "for the audit", by: { sub: "s-1", email: "approver@example.test", name: "Ari Approver" }, at: "2026-12-11T10:00:00Z" };

/** Every fetch the client makes, answered with `status` and `body`. */
function recordFetch(status: number, body: unknown) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, method: String(init.method ?? "GET"), body: init.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  });
  return calls;
}

describe("sharing a deliverable, against the served door", () => {
  it("posts /shares with {with: {user}} and a note, and shows the 201's share", async () => {
    const calls = recordFetch(201, made);
    const o = await shareDeliverable("d-1", { type: "user", id: " u-7 " }, " for the audit ");
    expect(calls).toEqual([{ url: "/api/deliverables/d-1/shares", method: "POST", body: { with: { user: "u-7" }, note: "for the audit" } }]);
    expect(o.ok).toBe(true);
    expect(textOf(html(createElement(ShareOutcomeLine, { outcome: o })))).toBe("Shared with Dana Reviewer (user u-7) for viewing.");
  });
  it("posts {with: {group}} without a note when none is given", async () => {
    const calls = recordFetch(201, { ...made, with: { kind: "group", id: "auditors", label: "auditors" }, note: "" });
    await shareDeliverable("d-1", { type: "group", id: "auditors" });
    expect(calls[0].url).toBe("/api/deliverables/d-1/shares");
    expect(calls[0].body).toEqual({ with: { group: "auditors" } });
    expect(shareBody({ type: "group", id: "g" }, "  ")).toEqual({ with: { group: "g" } });
  });
  it("shows a 403 as the service's sentence", async () => {
    const said = "the user 'u-9' does not hold view at the workload 'claims-bot', so the deliverable is not shared with them: a share never widens who may see it";
    recordFetch(403, { error: said });
    const o = await shareDeliverable("d-1", { type: "user", id: "u-9" });
    expect(o.ok).toBe(false);
    if (o.ok) return;
    expect(o.status).toBe(403);
    expect(textOf(html(createElement(ShareOutcomeLine, { outcome: o })))).toBe(`Refused: ${said}`);
  });
  it("lists who it was shared with from GET /shares, and says when nobody", () => {
    const shares = sharesOf({ shares: [made] });
    expect(textOf(html(createElement(SharesList, { shares })))).toBe("Dana Reviewer (user u-7), by Ari Approver · 11 Dec 2026, 10:00 UTC · for the audit");
    expect(sharesOf({ shares: [] })).toEqual([]);
  });
});

describe("the Share control on a deliverable", () => {
  it("is drawn without asking GET /api/doors, and on for a person holding the sharer's permission", () => {
    state.permissions = ["view", SHARE_PERMISSION];
    expect(button(view(), "Share")?.disabled).toBe(false);
    expect(offWithReason(view(), "Share")).toBe(false);
  });
  it("is off with the reason for a person without it", () => {
    state.permissions = ["view"];
    expect(offWithReason(view(), "Share", `Needs the "${SHARE_PERMISSION}" permission. Your roles: auditor.`)).toBe(true);
  });
});
