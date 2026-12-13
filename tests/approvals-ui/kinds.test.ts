import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

import { GovernanceDialog, OutcomeLine, RequestFormDialog, WorkloadHoldDialog } from "@/components/inbox/answer-dialog";
import { answerItem, forwardItem, platformUsersOf, usersSearchPath } from "@/lib/api/approvals-ui";
import { button, html, noop, served, textOf } from "./support";
import { gateName } from "@/components/inbox/model";
import { readFileSync } from "node:fs";

/* W-approvals-ui-34 (dataset), -35 (stage, recipients, requested_for), -39 (forward; Refuse from decisions). */

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("kind dataset, as approvals/inbox.py `_datasets` serves it (W3-approvals-ui-28)", () => {
  const ds = served("dataset", "fw-export@3", {
    title: "Dataset Firewall export, version 3",
    subject: { type: "dataset", id: "fw-export", name: "Firewall export" },
    asked_by: { sub: "s-owner", email: "owner@example.com", name: "Data Owner" },
    state: "draft",
    decisions: ["approve"],
    answer_path: "/api/inbox/dataset/fw-export@3/answer",
    detail: { version: 3, digest: "sha256:9f2c", file_name: "fw-export.csv", size_bytes: 20480, accountable: { name: "Data Owner", email: "owner@example.com" }, manifest: null },
  });
  it("offers Approve only, renders the version, file, size, checksum and uploader, and answers through its inbox path", async () => {
    const m = html(createElement(GovernanceDialog, { item: ds, ...noop }));
    const t = textOf(m);
    expect(t).toContain("Dataset Firewall export");
    expect(t).toContain("Version 3");
    expect(t).toContain("File fw-export.csv");
    expect(t).toContain("Size 20,480 bytes");
    expect(t).toContain("Checksum sha256:9f2c");
    expect(t).toContain("Uploaded by Data Owner");
    expect(button(m, "Approve")).toBeDefined();
    expect(button(m, "Refuse")).toBeUndefined();
    const sent: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init?.body)) });
      return json({ result: {} });
    });
    await answerItem(ds, "approve", { note: "checked the manifest" });
    // A dataset approve keeps its note (keeps_note ["approve"]).
    expect(sent).toEqual([{ url: "/api/inbox/dataset/fw-export@3/answer", body: { decision: "approve", note: "checked the manifest" } }]);
  });
  it("the uploader's item is disabled with why_not", () => {
    const m = html(createElement(GovernanceDialog, { item: { ...ds, can_answer: false, why_not: "You uploaded this version, so a second person approves it." }, ...noop }));
    expect(button(m, "Approve")?.disabled).toBe(true);
    expect(textOf(m)).toContain("You uploaded this version, so a second person approves it.");
  });
  it("a dataset item that lists no decisions falls back to approve only, never reject", () => {
    expect(served("dataset", "x@1", { decisions: [] }).decisions).toEqual(["approve"]);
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
});

describe("Forward (W3-approvals-ui-22)", () => {
  // I2 lists no `forward` among any surface's decisions (approvals/inbox.py SURFACES): Forward follows the kinds the
  // forward address serves (api/routes/approvals.py `_FORWARDABLE`) and the service's `can_answer`.
  const decisionShape = { shape: "decision" };
  it("is shown on the four kinds the service forwards when you may answer, and hidden on every other kind", () => {
    for (const kind of ["approval_request", "workload_budget_hold", "grant", "routing"]) {
      const item = served(kind, `${kind}-1`, { detail: decisionShape });
      expect(item.decisions).not.toContain("forward");
      const Dialog = kind === "workload_budget_hold" ? WorkloadHoldDialog : GovernanceDialog;
      expect(button(html(createElement(Dialog, { item, ...noop })), "Forward…"), kind).toBeDefined();
      expect(button(html(createElement(Dialog, { item: { ...item, can_answer: false, why_not: "Not yours." }, ...noop })), "Forward…"), `${kind} not yours`).toBeUndefined();
    }
    const form = served("approval_request", "ar-form", { decisions: ["answer"], detail: { shape: "form", fields: [{ name: "amount", type: "number" }] } });
    expect(button(html(createElement(RequestFormDialog, { item: form, ...noop })), "Forward…")).toBeDefined();
    for (const kind of ["run_gate", "policy_change", "use_case", "tool_server", "peer", "model_connection", "dataset", "workload"]) {
      expect(button(html(createElement(GovernanceDialog, { item: served(kind, `${kind}-1`, { detail: { ...decisionShape, digest: "sha256:x" } }), ...noop })), "Forward…"), kind).toBeUndefined();
    }
  });

  it("posts {to: <platform user id>, note} and shows the service's 403 sentence", async () => {
    const item = served("approval_request", "ar-f1", { detail: decisionShape });
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      sent.push([url, JSON.parse(String(init?.body))]);
      return json({ error: "outsider@example.com may not answer this request (it needs claims_lead), so it cannot be forwarded to them" }, 403);
    });
    const o = await forwardItem(item, "u-7f3a", "you hold claims_lead");
    expect(sent).toEqual([["/api/inbox/approval_request/ar-f1/forward", { to: "u-7f3a", note: "you hold claims_lead" }]]);
    expect(o).toMatchObject({ ok: false, status: 403 });
    expect(textOf(html(createElement(OutcomeLine, { outcome: o, done: "Forwarded" })))).toContain("cannot be forwarded to them");
  });

  it("reads the people search as served (GET /api/authz/users), leaving out a user with no id", () => {
    expect(usersSearchPath(" ann ")).toBe("/api/authz/users?q=ann&limit=10");
    expect(platformUsersOf({ users: [{ id: "u-1", name: "Ann", email: "ann@example.com", state: "active" }, { name: "No id" }] })).toEqual([{ id: "u-1", name: "Ann", email: "ann@example.com" }]);
  });
});

describe("a registered gate's name on an application gate (W3-approvals-ui-27)", () => {
  it("reads gate <name> of <use case> from the served detail.subject, in the dialog", () => {
    const req = served("approval_request", "ar-g", { decisions: ["approve", "reject", "answer"], detail: { shape: "decision", workload_kind: "application", subject: { use_case: "uc-claims", gate: "payout-review" } } });
    expect(gateName(req.detail)).toBe("gate payout-review of uc-claims");
    expect(textOf(html(createElement(GovernanceDialog, { item: req, ...noop })))).toContain("Registered gate gate payout-review of uc-claims");
    expect(gateName({ subject: null })).toBe("");
    expect(readFileSync("components/inbox/inbox-page.tsx", "utf8")).toContain("{gateName(i.detail) && <span");
  });
});
