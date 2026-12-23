import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));

import { approvalLine } from "@/components/apps/record";
import { unapprovedWord, type AppRow } from "@/components/apps/rows";

/** An app's approval says who gave it and when, or who can; the one who asked is never named as able to. */

const row = (approval: object) => ({ register: { approval: { state: "awaiting", digest: "", by: "", at: "", basis: "", proposed_by: ["Ben"], ...approval } } }) as unknown as AppRow;

describe("an app's approval", () => {
  it("approved: by whom and when", () => {
    expect(approvalLine(row({ state: "approved", by: "Ada", at: "2026-12-22T21:14:35Z" }), null)).toMatch(/^Approved by Ada, 2\d December 2026, .+\.$/);
  });
  it("waiting: who asked, and who the service says can approve", () => {
    const said = approvalLine(row({}), { role: "A second platform admin", people: ["Ada"], link: null });
    expect(said).toBe("Waiting for approval; asked for by Ben. Its calls are refused until then. Who can approve: A second platform admin: Ada.");
    expect(approvalLine(row({}), { role: "Nobody can approve it now. An access admin gives someone the right to", people: [], link: null })).toMatch(/until then\. Nobody can approve it now\. An access admin gives someone the right to\.$/);
    expect(approvalLine(row({}), null)).not.toContain("Who can approve");
  });
  it("rejected is not waiting", () => {
    expect(approvalLine(row({ state: "rejected" }), null)).toContain("Rejected.");
    expect(unapprovedWord(row({ state: "rejected" }))).toBe("Rejected");
  });
});
