import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";

/* W-approvals-ui-V1-02 (verify-1 D2): the Share control on a deliverable shows only while the platform serves sharing
   (`GET /api/doors` lists POST /api/deliverables/{id}/share as built), and is off, with the reason, for a person
   without the `approve` permission. */

const state = vi.hoisted(() => ({ built: null as boolean | null, permissions: ["view"] as string[] }));
vi.mock("@/lib/use-doors", () => ({ useDoorBuilt: () => state.built, useDoorOff: () => ({ off: false, why: undefined }) }));
vi.mock("@/lib/use-session", () => ({
  useSession: () => ({ session: { sub: "u", email: "auditor@example.test", name: "Auditor", permissions: state.permissions, appRoles: ["auditor"] }, loaded: true, failure: null, can: (p: string) => state.permissions.includes(p), signOut: async () => {} }),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/deliverables" }));
vi.mock("@/components/drill", async () => ({ ...(await import("./support")), DrillLink: () => null, useDrill: () => ({ open() {} }) }));

import { DeliverableDetailView, SHARE_PERMISSION } from "@/components/deliverables";
import { deliverableViewOf } from "@/lib/api/l8b";
import { button, html } from "./support";

const deliverable = deliverableViewOf({ id: "d-1", run: "r-1", agent: "report-writer", title: "Quarterly report", state: "reviewed", history: [{ state: "draft", entry: "e-1", applied: true }], file: { available: true } });
const view = () => html(createElement(DeliverableDetailView, { deliverable }));
const shareAttrs = (markup: string) => [...markup.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].find((m) => m[2].replace(/<[^>]+>/g, "").trim() === "Share")?.[1];

describe("the Share control on a deliverable", () => {
  it("is absent while the platform has not said sharing is built (unknown or not built)", () => {
    state.permissions = ["view", "approve"];
    for (const built of [null, false]) {
      state.built = built;
      expect(button(view(), "Share")).toBeUndefined();
    }
  });
  it("is off with the reason for a view-only person once sharing is built", () => {
    state.built = true;
    state.permissions = ["view"];
    const attrs = shareAttrs(view());
    expect(attrs).toMatch(/\sdisabled=""/);
    expect(attrs).toContain(`Needs the &quot;${SHARE_PERMISSION}&quot; permission. Your roles: auditor.`);
  });
  it("is on for a person who may approve once sharing is built", () => {
    state.built = true;
    state.permissions = ["view", "approve"];
    expect(button(view(), "Share")?.disabled).toBe(false);
  });
});
