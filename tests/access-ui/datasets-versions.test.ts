import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import answers from "./fixtures/knowledge-answers.json";
import { approveDatasetVersion, datasetHistoryOf, readDraftsWait, type DatasetHistory } from "@/lib/api/access-ui";

/*
 * W-access-ui-03 (fix round 2): a dataset's versions, grants and approval (api/knowledge.md §9.8), over knowledge's own answers
 * (fixtures/knowledge-answers.json, recorded by fixtures/record_knowledge_answers.py in knowledge's test harness).
 */

const session = vi.hoisted(() => ({ email: "", sub: "" }));
vi.mock("@/lib/use-session", () => ({
  useSession: () => ({ session: session.email ? { email: session.email, sub: session.sub, permissions: ["view", "approve"] } : null, loaded: true, failure: null, can: () => true, signOut: async () => {} }),
}));

const { DatasetVersions, UPLOADER_LINE, approveBlock, approveOutcome, grantsText } = await import("@/components/access/dataset-versions");

const root = path.join(__dirname, "..", "..");
const src = (p: string) => readFileSync(path.join(root, p), "utf8");
const html = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node);
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const D = answers.datasets;
const draft = datasetHistoryOf(D.detail_with_draft.body) as DatasetHistory;
const dsId = D.uploaded.body.id;
/** Off for a reason, in either form the shell's Button draws (`disabled=""`, or `aria-disabled="true"` with the reason as its description). */
const offWithReason = (button: string, why: string) => /\sdisabled=""|\saria-disabled="true"/.test(button.match(/^<button[^>]*>/)?.[0] ?? "") && button.includes(why);
/** The Approve button of version `v`'s row, as rendered. */
const approveButton = (markup: string, v: number) => (markup.split(`data-version="${v}"`)[1] ?? "").split("</tr>")[0].match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Approve(?:(?!<\/button>)[\s\S])*<\/button>/)?.[0] ?? "";

describe("W-access-ui-03: the dataset's versions, grants and Approve", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    session.email = "";
    session.sub = "";
  });

  it("recorded versions read with their state, sha256, owner, uploader and approver; newest first", () => {
    expect(draft.versions.map((v) => [v.version, v.state])).toEqual([[2, "draft"], [1, "approved"]]);
    expect(draft.latestApproved).toBe(1);
    const [v2, v1] = draft.versions;
    expect(v2).toMatchObject({ accountable: "network team", uploadedBy: { email: "admin@example.com" }, approvedBy: null });
    expect(v1.approvedBy?.email).toBe("admin@example.com");
    expect(v1.sha256).toMatch(/^[0-9a-f]{64}$/);
    const out = text(html(createElement(DatasetVersions, { id: dsId, history: draft, onApproved: () => {} })));
    expect(out).toContain("Versions 2");
    expect(out).toContain("Readable by: Any workload");
    expect(out).toMatch(/2 .*draft .*network team .*Admin Person .*waiting/);
    expect(out).toMatch(/1 latest approved .*approved .*network team/);
  });

  it("grants: * is any workload; named workloads are listed", () => {
    expect(grantsText(draft.grants)).toBe("Any workload");
    const after = datasetHistoryOf(D.detail_after.body) as DatasetHistory;
    expect(after.grants).toEqual(["wl-firewall"]);
    expect(grantsText(after.grants)).toBe("wl-firewall");
    expect(after.versions.map((v) => [v.version, v.state, v.approvedBy?.email, v.note])).toEqual([[2, "approved", "second@example.com", "checked the export"], [1, "approved", "admin@example.com", ""]]);
  });

  it("a dataset on record before 0203 reads as approved version 1, approved by the migration, granted to any workload", () => {
    const old = datasetHistoryOf(D.detail_before_0203.body) as DatasetHistory;
    expect(old.versions.map((v) => [v.version, v.state, v.approvedBy?.email])).toEqual([[1, "approved", "migration 0203"]]);
    expect(grantsText(old.grants)).toBe("Any workload");
    expect(text(html(createElement(DatasetVersions, { id: "ds-old", history: old, onApproved: () => {} })))).toContain("migration 0203");
  });

  it("the uploader sees Approve disabled with the reason (the service's 403 second_person, said first)", () => {
    session.email = "admin@example.com";
    session.sub = "admin-sub";
    expect(approveBlock(draft.versions[0], "admin-sub", true)).toMatch(/^You uploaded this version, so another person must approve it/);
    expect(D.approve_by_uploader).toMatchObject({ status: 403, body: { code: "second_person" } });
    // The line is the service's own refusal (datasets/versions.py SECOND_PERSON), capitalised.
    expect(UPLOADER_LINE.toLowerCase()).toBe(`${(D.approve_by_uploader.body as { error: string }).error}.`.toLowerCase());
    const b = approveButton(html(createElement(DatasetVersions, { id: dsId, history: draft, onApproved: () => {}, draftsWait: true })), 2);
    expect(offWithReason(b, "You uploaded this version, so another person must approve it")).toBe(true);
    // No Approve on an approved version.
    expect(approveButton(html(createElement(DatasetVersions, { id: dsId, history: draft, onApproved: () => {}, draftsWait: true })), 1)).toBe("");
  });

  it("W3-access-ui-08: a button off for a reason counts as off in either form, and one with neither attribute does not", () => {
    const why = "You uploaded this version, so another person must approve it";
    expect(offWithReason(`<button type="button" disabled="" title="${why}">Approve</button>`, why)).toBe(true);
    expect(offWithReason(`<button type="button" aria-disabled="true" aria-describedby="r1" title="${why}">Approve<span id="r1" class="sr-only">${why}</span></button>`, why)).toBe(true);
    // The mutant: the reason drawn, but the button still pressable.
    expect(offWithReason(`<button type="button" title="${why}">Approve</button>`, why)).toBe(false);
    // Off without its reason is not this state either.
    expect(offWithReason(`<button type="button" aria-disabled="true">Approve</button>`, why)).toBe(false);
  });

  it("W3-access-ui-23: blocked only while drafts wait, matched by subject; the controls are read from the service", async () => {
    const v = draft.versions[0];
    expect(v.uploadedBy?.sub).toBe("admin-sub");
    expect(approveBlock(v, "admin-sub", false)).toBeNull(); // control off: on
    expect(approveBlock(v, "admin-sub", true)).toBe(UPLOADER_LINE); // control on: off, with the service's reason
    expect(approveBlock(v, "other-sub", true)).toBeNull(); // the same address under another subject is another person
    expect(approveBlock(v, "admin-sub", null)).toBeNull(); // controls not read: the service's 403 speaks
    session.email = "admin@example.com";
    session.sub = "other-sub";
    expect(offWithReason(approveButton(html(createElement(DatasetVersions, { id: dsId, history: draft, onApproved: () => {}, draftsWait: true })), 2), "another person")).toBe(false);
    session.sub = "admin-sub";
    expect(offWithReason(approveButton(html(createElement(DatasetVersions, { id: dsId, history: draft, onApproved: () => {}, draftsWait: false })), 2), "another person")).toBe(false);
    // The controls read: second_person_admin on and second_person not off.
    const answer = (spa: string, sp: string) => ({ controls: [{ key: "second_person_admin", value: spa }, { key: "second_person", value: sp }, { key: "write_tools", value: "allow" }] });
    const urls: string[] = [];
    for (const [spa, sp, want] of [["on", "on", true], ["off", "on", false], ["on", "off", false]] as const) {
      vi.stubGlobal("fetch", vi.fn(async (url: string) => (urls.push(String(url)), json(200, answer(spa, sp)))));
      expect(await readDraftsWait()).toEqual({ state: "ok", data: want });
    }
    expect(new Set(urls)).toEqual(new Set(["/api/controls/settings"]));
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { controls: [] })));
    expect(await readDraftsWait()).toEqual({ state: "ok", data: false });
  });

  it("another approver sees Approve enabled, and the click sends POST /api/datasets/{id}/versions/{v}/approve", async () => {
    session.email = "second@example.com";
    session.sub = "second-sub";
    expect(approveBlock(draft.versions[0], "second-sub", true)).toBeNull();
    const b = approveButton(html(createElement(DatasetVersions, { id: dsId, history: draft, onApproved: () => {}, draftsWait: true })), 2);
    expect(b).not.toMatch(/disabled=""|aria-disabled="true"/);
    const sent: { url: string; method: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      sent.push({ url: String(url), method: String(init?.method) });
      return json(D.approve_by_second.status, D.approve_by_second.body);
    }));
    const a = await approveDatasetVersion(dsId, 2);
    expect(sent).toEqual([{ url: `/api/datasets/${dsId}/versions/2/approve`, method: "POST" }]);
    expect(a).toMatchObject({ state: "ok", data: { version: 2, state: "approved", approvedBy: { email: "second@example.com" } } });
    expect(approveOutcome(a, 2)).toEqual({ version: 2, ok: true, text: "Version 2 approved." });
    // The button's click is that call, and a success reads the dataset again.
    const s = src("components/access/dataset-versions.tsx");
    expect(s).toContain("const a = await approveDatasetVersion(id, v.version);");
    expect(s).toContain('if (a.state === "ok") onApproved();');
    expect(src("components/datasets.tsx")).toContain("<DatasetVersions id={id} history={datasetHistoryOf(answer.data)} onApproved={reload} />");
  });

  it("refusals show the service's sentence (403 second_person, 403 approve permission, 409 already approved)", async () => {
    for (const r of [D.approve_by_uploader, D.approve_by_viewer, D.approve_again]) {
      vi.stubGlobal("fetch", vi.fn(async () => json(r.status, r.body)));
      const out = approveOutcome(await approveDatasetVersion(dsId, 2), 2);
      expect(out.ok).toBe(false);
      expect(out.text).toContain((r.body as { error: string }).error);
    }
    // The download refuses a changed file with 409 dataset_checksum_mismatch; the dialog shows that sentence too (errorText).
    expect(D.file_checksum_mismatch).toMatchObject({ status: 409, body: { code: "dataset_checksum_mismatch" } });
    expect(src("components/datasets.tsx")).toContain('<Failure inline what="The file was not downloaded" message={refused} />');
  });

  it("a 501 or the router's 404 reads not available on this service yet, with the status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(404, { error: `this service has no address POST /api/datasets/${dsId}/versions/2/approve` })));
    expect(approveOutcome(await approveDatasetVersion(dsId, 2), 2).text).toBe("Not available on this service yet: POST /api/datasets/{id}/versions/{v}/approve answered 404.");
    vi.stubGlobal("fetch", vi.fn(async () => json(501, { error: "not built" })));
    expect(approveOutcome(await approveDatasetVersion(dsId, 2), 2).text).toBe("Not available on this service yet: POST /api/datasets/{id}/versions/{v}/approve answered 501.");
    // A dataset answer without versions (a service from before §9.8) says so; it is never drawn as no versions.
    expect(datasetHistoryOf({ id: "ds-1", name: "x" })).toBeNull();
    expect(text(html(createElement(DatasetVersions, { id: "ds-1", history: null, onApproved: () => {} })))).toBe("Versions are not available on this service yet: GET /api/datasets/{id} answered without them.");
  });
});
