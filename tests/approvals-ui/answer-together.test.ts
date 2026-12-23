import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

import { GovernanceDialog, tryAgain } from "@/components/inbox/answer-dialog";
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

  it("only an item the service was too busy for can be answered again", async () => {
    const c = served("policy_change", "pc-3", { decisions: ["approve", "reject"] });
    const said = "Nothing was imported: somebody's access was being taken away at that moment, and that goes first. Press Approve again.";
    vi.stubGlobal("fetch", async () => json({ results: [{ id: "pc-1", ok: true, status: 200 }, { id: "pc-2", ok: false, status: 503, error: said }, { id: "pc-3", ok: false, status: 409, error: "no longer waits" }] }));
    const rows = await answerBatch([a, b, c], "approve", "");
    expect(rows[1].outcome).toMatchObject({ message: said });
    expect(tryAgain(rows).map((i) => i.id)).toEqual(["pc-2"]);
    expect(tryAgain(null)).toEqual([]);
  });

  it("an answer-many the service does not serve marks every row as not available, never as answered", async () => {
    vi.stubGlobal("fetch", async () => json({ error: "not built: answer-many" }, 501));
    const rows = await answerBatch([a, b], "approve", "");
    expect(rows.every((r) => !r.outcome.ok && r.outcome.notServed)).toBe(true);
  });
});

describe("answer together against the served answer-many (W3-approvals-ui-21)", () => {
  it("reads the I2 answer field for field: an ok row, a 403 row and a 409 row each keep their own outcome", async () => {
    const gates = ["r1", "r2", "r3"].map((id) => served("run_gate", id, { decisions: ["approve", "reject", "answer"], detail: { shape: "decision" } }));
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      sent.push([url, JSON.parse(String(init?.body))]);
      // api/routes/approvals.py `answer_many`: {kind, decision, results: [{id, ok, status, error, result}], answered, of, by}.
      return json({
        kind: "run_gate",
        decision: "approve",
        results: [
          { id: "r1", ok: true, status: 200, error: "", result: { run: "r1", ok: true, state: "running" } },
          { id: "r2", ok: false, status: 403, error: "you started run r2, so someone else answers its gate", result: null },
          { id: "r3", ok: false, status: 409, error: "run r3 is not waiting at a gate: answered by Second Admin", result: null },
        ],
        answered: 1,
        of: 3,
        by: "Admin <admin@example.com>",
      });
    });
    const rows = await answerBatch(gates, "approve", "checked the three");
    expect(sent).toEqual([["/api/inbox/answer-many", { kind: "run_gate", ids: ["r1", "r2", "r3"], decision: "approve", note: "checked the three" }]]);
    expect(rows.map((r) => [r.item.id, r.outcome.ok])).toEqual([
      ["r1", true],
      ["r2", false],
      ["r3", false],
    ]);
    expect(rows[1].outcome).toMatchObject({ status: 403, conflict: false, message: "you started run r2, so someone else answers its gate" });
    expect(rows[2].outcome).toMatchObject({ status: 409, conflict: true, message: "run r3 is not waiting at a gate: answered by Second Admin" });
  });

  it("calls are per kind and at most 50 ids each", () => {
    const many = Array.from({ length: 120 }, (_, n) => served("run_gate", `r${n}`, { detail: { shape: "decision" } }));
    expect(batchCalls(many, "approve", "").map((c) => c.ids.length)).toEqual([50, 50, 20]);
  });
});

describe("the new kinds and targets", () => {
  it("a grant shows what the IAM change asks for, from the request's served subject", () => {
    const g = served("grant", "ar-g1", { title: "Grant iam_admin to a.person", detail: { workload_kind: "platform", shape: "decision", subject: { op: "grant", role_id: "iam_admin", actions: ["iam", "view"], user: "a.person@example.com", scope: "business_unit:motion" } } });
    const t = textOf(html(createElement(GovernanceDialog, { item: g, ...noop })));
    expect(t.split("Grant iam_admin to a.person")).toHaveLength(2); // said once, as the title
    expect(t).toContain("role_id iam_admin");
    expect(t).toContain("actions iam, view");
    expect(t).toContain("scope business_unit:motion");
    expect(t).not.toContain("[object Object]");
    expect(pageHref(g)).toBe("/access/users");
  });

  it("a routing notice shows rule, reason and call metadata, no content field, and says approving does not replay the call", () => {
    // approvals/requests.py `open_routing_notice`: the rule, reason and call are the request's subject.
    const r = served("routing", "ar-r1", { detail: { workload_kind: "application", shape: "decision", subject: { rule: "rr-eu-only", reason: "model outside the allowed region", call: { model: "gpt-x", door: "gateway", tokens_in: 812, prompt: "SECRET PROMPT TEXT", messages: [{ content: "hi" }] } } } });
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
