import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

/* W-approvals-ui-38: an unreviewed draft's download (G-approvals-19) and share (G-approvals-25). */

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/deliverables" }));
vi.mock("@/components/drill", async () => ({ ...(await import("./support")), DrillLink: () => null, useDrill: () => ({ open() {} }) }));

import { DownloadNoticeLine, ShareDialog, ShareOutcomeLine } from "@/components/deliverables";
import { UNREVIEWED_LINE, acknowledgedPath, downloadNotice, historyLine } from "@/lib/deliverables";
import { historyStepOf } from "@/lib/api/l8b";
import { shareBody, shareDeliverable } from "@/lib/api/approvals-ui";
import { button, html, textOf } from "./support";

afterEach(() => vi.unstubAllGlobals());

describe("downloading an unreviewed draft", () => {
  it("a 409 refusal shows the service's sentence and offers nothing more", () => {
    const n = downloadNotice({ status: 409, message: "x (409)", body: { why: "unreviewed", error: "This draft has not been reviewed; ask its reviewer." } });
    expect(n).toEqual({ kind: "refused", text: "This draft has not been reviewed; ask its reviewer." });
    const markup = html(createElement(DownloadNoticeLine, { notice: n, onAcknowledge() {}, onCancel() {} }));
    expect(textOf(markup)).toBe("This draft has not been reviewed; ask its reviewer.");
    expect(markup).not.toContain("<button");
  });
  it("a 409 that names the draft state (approvals W-approvals-69) reads the same way", () => {
    expect(downloadNotice({ status: 409, message: "", body: { error: "deliverable d-1 is a draft; it is served once reviewed", state: "draft" } })).toEqual({ kind: "refused", text: "deliverable d-1 is a draft; it is served once reviewed" });
  });
  it("the acknowledgement mode asks before downloading, and the second fetch carries the acknowledgement", () => {
    const n = downloadNotice({ status: 409, message: "", body: { why: "unreviewed", acknowledge: true } });
    expect(n).toEqual({ kind: "acknowledge", text: UNREVIEWED_LINE });
    const markup = html(createElement(DownloadNoticeLine, { notice: n, onAcknowledge() {}, onCancel() {} }));
    expect(textOf(markup)).toContain("Download it anyway?");
    expect(button(markup, "Download unreviewed")?.disabled).toBe(false);
    expect(button(markup, "Cancel")).toBeTruthy();
    expect(acknowledgedPath("/api/deliverables/d-1/file")).toBe("/api/deliverables/d-1/file?acknowledge=unreviewed");
    expect(acknowledgedPath("/api/deliverables/d-1/file?v=1")).toBe("/api/deliverables/d-1/file?v=1&acknowledge=unreviewed");
  });
  it("other refusals read as before (digest changed)", () => {
    expect(downloadNotice({ status: 409, message: "m", body: { why: "digest", digest: "sha256:aaaaaaaaaaaaaaaa", found: "sha256:bbbbbbbbbbbbbbbb" } }).text).toMatch(/The file changed since it was written/);
  });
});

describe("sharing a deliverable", () => {
  it("the dialog offers a user or a group and a Share button that waits for an id", () => {
    const markup = html(createElement(ShareDialog, { id: "d-1", title: "Report", onClose() {} }));
    expect(markup).toContain('role="dialog"');
    expect(textOf(markup)).toContain("Share Report");
    expect(button(markup, "Share")?.disabled).toBe(true);
    expect(button(markup, "Cancel")).toBeTruthy();
  });
  it("posts the share for viewing and hands back a 403 refusal as the service said it", async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ error: "you may not share this deliverable" }), { status: 403, headers: { "content-type": "application/json" } });
    });
    const o = await shareDeliverable("d-1", { type: "group", id: " auditors " });
    expect(calls).toEqual([{ url: "/api/deliverables/d-1/share", body: { to: { type: "group", id: "auditors" }, permission: "view" } }]);
    expect(o.ok).toBe(false);
    if (o.ok) return;
    expect(o.status).toBe(403);
    expect(textOf(html(createElement(ShareOutcomeLine, { outcome: o })))).toMatch(/^Refused: .*you may not share this deliverable/);
    expect(shareBody({ type: "user", id: "u-1" })).toEqual({ to: { type: "user", id: "u-1" }, permission: "view" });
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
