import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

import { GovernanceDialog, RequestFormDialog } from "@/components/inbox/answer-dialog";
import { answerItem, forwardItem } from "@/lib/api/approvals-ui";
import { button, html, noop, served, textOf } from "./support";

/* W-approvals-ui-34 (dataset), -35 (stage, recipients, requested_for), -39 (forward; Refuse from decisions). */

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("kind dataset", () => {
  const ds = served("dataset", "fw-export@3", { decisions: ["approve", "reject"], answer_path: "/api/inbox/dataset/fw-export@3/answer", detail: { dataset: "fw-export", version: 3, sha256: "sha256:9f2c", uploaded_by: { name: "Data Owner", email: "owner@example.com" } } });
  it("renders the dataset, version, checksum and uploader, and answers through its inbox path", async () => {
    const t = textOf(html(createElement(GovernanceDialog, { item: ds, ...noop })));
    expect(t).toContain("Dataset fw-export");
    expect(t).toContain("Version 3");
    expect(t).toContain("Checksum sha256:9f2c");
    expect(t).toContain("Uploaded by Data Owner");
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      sent.push(url);
      return json({ result: {} });
    });
    await answerItem(ds, "approve", { note: "" });
    expect(sent).toEqual(["/api/inbox/dataset/fw-export@3/answer"]);
  });
  it("the uploader's item is disabled with why_not", () => {
    const m = html(createElement(GovernanceDialog, { item: { ...ds, can_answer: false, why_not: "You uploaded this version, so a second person approves it." }, ...noop }));
    expect(button(m, "Approve")?.disabled).toBe(true);
    expect(button(m, "Refuse")?.disabled).toBe(true);
    expect(textOf(m)).toContain("You uploaded this version, so a second person approves it.");
  });
});

describe("an application gate's stage", () => {
  const out = { shape: "decision", stage: "output", recipients: [{ name: "Release Board", email: "board@example.com" }, "ops@example.com"], requested_for: { name: "Claims Lead", email: "lead@example.com" } };
  it("an output-stage request is labelled as an output review with its recipients and the person it was raised for", () => {
    const t = textOf(html(createElement(GovernanceDialog, { item: served("approval_request", "ar-o1", { decisions: ["approve", "reject"], detail: out }), ...noop })));
    expect(t).toContain("Stage Output review");
    expect(t).toContain("Recipients Release Board, ops@example.com");
    expect(t).toContain("Raised for Claims Lead, who may not approve it");
  });
  it("the requested person's item is disabled with why_not (form shape too)", () => {
    const item = served("approval_request", "ar-o2", { decisions: ["answer"], can_answer: false, why_not: "This gate was raised for you, so someone else answers it.", detail: { ...out, shape: "form", fields: [] } });
    const m = html(createElement(RequestFormDialog, { item, ...noop }));
    expect(button(m, "Submit")?.disabled).toBe(true);
    expect(textOf(m)).toContain("This gate was raised for you, so someone else answers it.");
  });
});

describe("Refuse and Forward follow the item's decisions", () => {
  it("an item whose decisions include reject shows Refuse; one without does not", () => {
    expect(button(html(createElement(GovernanceDialog, { item: served("peer", "p1", { decisions: ["approve", "reject", "request_changes"] }), ...noop })), "Refuse")).toBeDefined();
    expect(button(html(createElement(GovernanceDialog, { item: served("peer", "p1", { decisions: ["approve", "request_changes"] }), ...noop })), "Refuse")).toBeUndefined();
  });
  it("Forward is offered where the service lists it, posts to the forward path and hands back a 403 for an ineligible target", async () => {
    const item = served("approval_request", "ar-f1", { decisions: ["approve", "reject", "forward"], detail: { shape: "decision" } });
    expect(button(html(createElement(GovernanceDialog, { item, ...noop })), "Forward")).toBeDefined();
    expect(button(html(createElement(GovernanceDialog, { item: { ...item, decisions: ["approve"] }, ...noop })), "Forward")).toBeUndefined();
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      sent.push([url, JSON.parse(String(init?.body))]);
      return json({ error: "outsider@example.com may not answer this gate: it needs claims_lead" }, 403);
    });
    const o = await forwardItem(item, "outsider@example.com", "");
    expect(sent).toEqual([["/api/inbox/approval_request/ar-f1/forward", { to: "outsider@example.com" }]]);
    expect(o).toMatchObject({ ok: false, status: 403, message: "outsider@example.com may not answer this gate: it needs claims_lead" });
  });
});
