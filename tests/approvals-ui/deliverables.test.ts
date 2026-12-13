import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";

/* W3-approvals-ui-23: a draft refused under its workload's `draft_downloads: refuse` answers
   `409 {error, why: "draft", state: "draft"}` (results/deliverables.py content, raised through the route's refusals;
   api/approvals.md 10.22). There is no acknowledge mode: the sentence is the answer, with nothing to press. Sharing is
   proved in deliverable-share.test.ts (W3-approvals-ui-01). */

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/deliverables" }));
vi.mock("@/components/drill", async () => ({ ...(await import("./support")), DrillLink: () => null, useDrill: () => ({ open() {} }) }));

import { DownloadNoticeLine, ShareDialog } from "@/components/deliverables";
import { downloadNotice, historyLine } from "@/lib/deliverables";
import { historyStepOf } from "@/lib/api/l8b";
import { button, html, textOf } from "./support";

/** The served 409 body for a refused draft, field for field. */
const DRAFT_409 = {
  error: "this deliverable is a draft: its workload's policy serves a deliverable only once it is reviewed (draft_downloads is refuse)",
  why: "draft",
  state: "draft",
};

describe("downloading a draft the workload refuses", () => {
  it("shows the service's sentence and offers nothing more", () => {
    const n = downloadNotice({ status: 409, message: "x (409 from GET /api/deliverables/d-1/file)", body: DRAFT_409 });
    expect(n).toEqual({ text: DRAFT_409.error });
    const markup = html(createElement(DownloadNoticeLine, { notice: n }));
    expect(textOf(markup)).toBe(DRAFT_409.error);
    expect(markup).not.toContain("<button");
    expect(markup).not.toMatch(/anyway|acknowledge/i);
  });
  it("other refusals read as before (digest changed)", () => {
    expect(downloadNotice({ status: 409, message: "m", body: { why: "digest", digest: "sha256:aaaaaaaaaaaaaaaa", found: "sha256:bbbbbbbbbbbbbbbb" } }).text).toMatch(/The file changed since it was written/);
  });
});

describe("the share dialog", () => {
  it("offers a user or a group, a note, and a Share button that waits for an id", () => {
    const markup = html(createElement(ShareDialog, { id: "d-1", title: "Report", onClose() {} }));
    expect(markup).toContain('role="dialog"');
    expect(textOf(markup)).toContain("Share Report");
    expect(textOf(markup)).toContain("Note (optional)");
    expect(button(markup, "Share")?.disabled).toBe(true);
    expect(button(markup, "Cancel")).toBeTruthy();
  });
});

/* W-approvals-ui-48: a step kept on the history and not applied says why. */
describe("a history step not applied", () => {
  it("names the reason in its line", () => {
    const line = historyLine(historyStepOf({ state: "withdrawn", by: "Reviewer", applied: false, at: "2026-10-21T06:42:43Z" }));
    expect(line).toMatch(/^Withdrawn by Reviewer\. Not applied: only a forward move by the run that wrote it changes the state; this one is kept as the record of the attempt · /);
    expect(historyLine(historyStepOf({ state: "withdrawn", by: "Reviewer", applied: true }))).not.toContain("Not applied");
  });
});
