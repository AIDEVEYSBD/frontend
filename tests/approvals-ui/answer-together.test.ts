import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

import { GovernanceDialog } from "@/components/inbox/answer-dialog";
import { answerBatch } from "@/lib/api/approvals-ui";
import { BATCH_MAX, batchCalls, batchCheck, itemKey, pageHref } from "@/components/inbox/model";
import { html, noop, served, textOf } from "./support";

/* W-approvals-ui-02: kinds grant and routing, the four new policy targets, and "Answer together" after sampling,
   one `POST /api/inbox/answer-many` per kind with at most 50 ids (contracts/16 section 7.6). */

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("Answer together", () => {
  const a = served("policy_change", "pc-1", { decisions: ["approve", "reject"] });
  const b = served("policy_change", "pc-2", { decisions: ["approve", "reject"] });
  it("is disabled until one ticked item was opened", () => {
    expect(batchCheck([a, b], new Set()).reason).toBe("Open one of the ticked items first, to read what you approve.");
    expect(batchCheck([a, b], new Set(["peer:other"])).ok).toBe(false);
    expect(batchCheck([a, b], new Set([itemKey(b)])).ok).toBe(true);
  });

  it("never batches an approval bound to a digest, a hold or a tool list", () => {
    const open = new Set([itemKey(a)]);
    for (const kind of ["workload", "attachment", "workload_budget_hold", "budget_hold", "tool_server"]) expect(batchCheck([a, served(kind, "x")], open).ok).toBe(false);
  });

  it("a mixed selection goes as one call per kind, each with at most 50 ids", () => {
    const gates = Array.from({ length: 60 }, (_, n) => served("run_gate", `r${n}`, { detail: { shape: "decision" } }));
    const calls = batchCalls([...gates, a, b], "approve", "ok");
    expect(calls.map((c) => [c.kind, c.ids.length])).toEqual([
      ["run_gate", BATCH_MAX],
      ["run_gate", 10],
      ["policy_change", 2],
    ]);
    expect(calls[0]).toMatchObject({ decision: "approve", note: "ok" });
  });

  it("renders per-item results: one refusal does not stop the others", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      sent.push([url, JSON.parse(String(init?.body))]);
      return json({ results: [{ id: "pc-1", ok: true, status: 200 }, { id: "pc-2", ok: false, status: 403, error: "you proposed policy change pc-2, so someone other than you approves it" }] });
    });
    const rows = await answerBatch([a, b], "approve", "");
    expect(sent).toEqual([["/api/inbox/answer-many", { kind: "policy_change", ids: ["pc-1", "pc-2"], decision: "approve", note: "" }]]);
    expect(rows.map((r) => [r.item.id, r.outcome.ok])).toEqual([
      ["pc-1", true],
      ["pc-2", false],
    ]);
    expect(rows[1].outcome).toMatchObject({ status: 403, message: "you proposed policy change pc-2, so someone other than you approves it" });
  });

  it("an answer-many the service does not serve marks every row as not available, never as answered", async () => {
    vi.stubGlobal("fetch", async () => json({ error: "not built: answer-many" }, 501));
    const rows = await answerBatch([a, b], "approve", "");
    expect(rows.every((r) => !r.outcome.ok && r.outcome.notServed)).toBe(true);
  });
});

describe("the new kinds and targets", () => {
  it("a grant shows the role, what it may do, who gets it and the scope", () => {
    const g = served("grant", "ar-g1", { title: "Grant iam_admin to a.person", detail: { role: "iam_admin", actions: ["iam", "view"], subject: { name: "A Person", email: "a.person@example.com" }, scope: "business_unit:motion" } });
    const t = textOf(html(createElement(GovernanceDialog, { item: g, ...noop })));
    expect(t).toContain("Role iam_admin");
    expect(t).toContain("It may iam, view");
    expect(t).toContain("Granted to A Person");
    expect(t).toContain("Scope business_unit:motion");
    expect(pageHref(g)).toBe("/access/grants");
  });

  it("a routing notice shows rule, reason and call metadata, no content field, and says approving does not replay the call", () => {
    const r = served("routing", "ar-r1", { detail: { rule_id: "rr-eu-only", reason: "model outside the allowed region", call: { model: "gpt-x", door: "gateway", tokens_in: 812, prompt: "SECRET PROMPT TEXT", messages: [{ content: "hi" }] } } });
    const m = html(createElement(GovernanceDialog, { item: r, ...noop }));
    const t = textOf(m);
    expect(t).toContain("rr-eu-only");
    expect(t).toContain("model outside the allowed region");
    expect(t).toContain("gpt-x");
    expect(t).not.toContain("SECRET PROMPT TEXT");
    expect(t).not.toContain("messages");
    expect(t).toContain("it does not replay the call");
  });

  it.each([
    ["catalogue_route", "Model routing rule", "/configuration?tab=models"],
    ["catalogue_model", "Catalogue model", "/configuration?tab=models"],
    ["control", "Deployment control", "/guardrails"],
    ["release", "Release of the lockdown or kill switch", "/control"],
  ])("a policy change on target %s says what it changes and links its page", (target, word, href) => {
    const pc = served("policy_change", "pc-t", { detail: { target_kind: target, target_id: "x-1", summary: ["value: a to b"] } });
    expect(textOf(html(createElement(GovernanceDialog, { item: pc, ...noop })))).toContain(`Changes ${word} x-1`);
    expect(pageHref(pc)).toBe(href);
  });
});
