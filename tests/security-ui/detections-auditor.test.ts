import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { html } from "./harness";

/** The detections page for an auditor: filters usable, no write control (W-security-ui-03, W-security-ui-53). */

vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: ["auditor"], permissions: ["view"] }, loaded: true, failure: null, can: (x: string) => x === "view", signOut: async () => {} }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), usePathname: () => "/guardrails/detections", useSearchParams: () => new URLSearchParams() }));

describe("detections for an auditor", () => {
  it("the auditor's detections page offers no write control, and filters stay usable", async () => {
    const { Detections } = await import("@/components/security/detections");
    const out = html(createElement(Detections));
    const search = out.match(/<section role="search"[^>]*data-filters="detections"[\s\S]*?<\/section>/)?.[0] ?? "";
    expect(search).toBeTruthy();
    // Every field of the filters is enabled for a reader.
    const fields = search.match(/<(?:input|select|button)\b[^>]*>/g) ?? [];
    expect(fields.length).toBeGreaterThan(0);
    expect(fields.filter((f) => f.includes('disabled=""'))).toEqual([]);
    // Outside the filters the page has no control that writes: no form, no enabled button needing a permission.
    const rest = out.replace(search, "");
    expect(rest).not.toMatch(/<form\b/);
    expect(rest).not.toMatch(/Needs the &quot;(?:configure|approve|run)&quot; permission/);
  });
});
