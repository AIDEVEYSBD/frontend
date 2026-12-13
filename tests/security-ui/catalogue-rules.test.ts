import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { DryRunResult, PendingChanges, RecommendationsList, unlistedLine, RuleEditForm, RulesList, acceptRecommendation, dryRunRules, saveRule } from "@/components/security/catalogue";
import { SentForApprovalLine } from "@/components/security/sent-for-approval";
import { PENDING_CHANGES_PATH, pendingChangesOf, pendingOfKind, pendingReadOf, proposedRules, recommendationsOf, routingRulesOf, ruleChanges, ruleDraftOf } from "@/lib/api/security-ui";
import { answer, buttonsOf, html, isOff, stubFetch, textOf } from "./harness";

/** Models and cost: routing rules (catalogue's /api/catalogue/rules, contracts/16 §3), answers recorded in catalogue's shapes. */

const me = vi.hoisted(() => ({ permissions: ["view", "configure"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: me.permissions.includes("configure") ? ["administrator"] : ["auditor"], permissions: me.permissions }, loaded: true, failure: null, can: (x: string) => me.permissions.includes(x), signOut: async () => {} }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  me.permissions = ["view", "configure"];
});

const RECORDED = {
  version: 14,
  rules: [
    { id: "r-1", position: 10, scope: "deployment", conditions: { data_class: ["confidential"] }, action: "route", model: "gemini-2.5-pro", reason: "confidential data stays on the cleared model", version: 2, updated_at: "2026-12-09T10:00:00Z", updated_by: "admin" },
    { id: "r-2", position: 20, scope: "workload:chat", conditions: { auth_tags_missing: ["finance"] }, action: "deny", model: null, reason: "finance answers need the finance tag", version: 1, updated_at: "2026-12-09T10:00:00Z", updated_by: "admin" },
  ],
  scope_routes: [],
  class_locations: {},
  not_in_effect: {},
};

const editButtons = (out: string) => out.match(/<(?:button|a)[^>]*>(?:(?!<\/(?:button|a)>)[\s\S])*Edit(?:(?!<\/(?:button|a)>)[\s\S])*<\/(?:button|a)>/g) ?? [];

describe("routing rules", () => {
  it("the admin sees edit and the auditor sees no enabled write control", () => {
    const rules = routingRulesOf(RECORDED)!.rules;
    const admin = html(createElement(RulesList, { rules, onEdit: () => {} }));
    expect(textOf(admin)).toContain("Every workload: when data class confidential, route to gemini-2.5-pro");
    expect(textOf(admin)).toContain("workload:chat: when auth tags missing finance, refuse");
    expect(editButtons(admin)).toHaveLength(2);
    expect(editButtons(admin).some(isOff)).toBe(false);
    me.permissions = ["view"];
    const auditor = html(createElement(RulesList, { rules, onEdit: () => {} }));
    expect(editButtons(auditor)).toHaveLength(2);
    expect(editButtons(auditor).every((b) => isOff(b) && b.includes("Needs the &quot;configure&quot; permission"))).toBe(true);
  });

  it("a 202 answer shows the pending line", async () => {
    const asked = stubFetch(() => answer(202, { change: { id: "pc-30", state: "proposed", target: { kind: "catalogue_route", id: "r-1" } }, summary: "route confidential data to gemini-2.5-flash" }));
    const rule = routingRulesOf(RECORDED)!.rules[0];
    const sent = await saveRule(rule, 14, { model: "gemini-2.5-flash" });
    expect(asked).toEqual([{ url: "/api/catalogue/rules/r-1", method: "PATCH", body: { version: 14, model: "gemini-2.5-flash" } }]);
    expect(sent).toMatchObject({ id: "pc-30", target: "catalogue_route r-1" });
    expect(textOf(html(createElement(SentForApprovalLine, { sent: sent!, what: "The rule change" })))).toContain("Sent for approval The rule change waits for a second person.");
  });

  it("a 200 answer applies the rule, with no pending line", async () => {
    stubFetch(() => answer(200, { version: 15, rule: RECORDED.rules[0] }));
    expect(await saveRule(routingRulesOf(RECORDED)!.rules[0], 14, { reason: "kept" })).toBeNull();
  });

  it("a recorded dry-run answer renders", async () => {
    const asked = stubFetch(() =>
      answer(200, {
        days: 7,
        calls: 412,
        changed: 9,
        findings: [{ call: "c-88", workload_id: "chat", model: "gpt-4.1", rule: "r-2", finding: "refused", action: "deny", reason: "finance answers need the finance tag" }],
        passes: false,
        catalogue_version: 14,
      }),
    );
    const dry = await dryRunRules(routingRulesOf(RECORDED)!.rules);
    expect(asked[0].url).toBe("/api/catalogue/rules/dry-run");
    expect((asked[0].body as { rules: unknown[]; days: number }).rules).toHaveLength(2);
    const text = textOf(html(createElement(DryRunResult, { dry })));
    expect(text).toBe("Over 7 days: 412 calls, 9 would be routed differently. 1 finding. refused · rule r-2 · call c-88 · finance answers need the finance tag");
  });
});

/** GET /api/catalogue/recommendations as catalogue/recommend.py `compute` answers it (one recommendation, one rule considered). */
const RECOMMENDED = {
  version: 14,
  window: { days: 7, since: "2026-12-03T10:00:00+00:00", until: "2026-12-10T10:00:00+00:00" },
  thresholds: { min_calls: 20 },
  recommendations: [
    {
      id: "rec-tier-small-a-b",
      rule: { scope: "tier", key: "small" },
      from: "model-a",
      to: "model-b",
      reason: "cost",
      sentence: "Route small-tier calls to model-b instead of model-a: 31% cheaper on the same traffic, in the last 7 days.",
      evidence: { from: {}, to: {}, basis: "deployment", candidate_basis: "deployment" },
      catalogue_version: 14,
    },
  ],
  considered: [{ scope: "default", key: "", model: "model-a", why_none: "no candidate is clearly better on failures, cost or latency by the thresholds" }],
};

/** GET /api/policy/changes?state=pending as oversight/changes.py `rows` answers it: a rule change catalogue submitted. */
const PENDING = {
  changes: [
    {
      id: "pc-30",
      target: { kind: "catalogue_route", id: "r-1" },
      state: "pending",
      proposed: { door: "edit_rule", ref: "r-1", sent: { model: "gemini-2.5-flash" } },
      diff: [],
      reason: "change the routing rule r-1",
      effective_at: null,
      proposed_by: "admin@example.test",
      proposed_at: "2026-12-10T09:12:00Z",
      approved_by: null,
      approved_at: null,
      note: "",
    },
  ],
  count: 1,
  states: { pending: 1 },
};

describe("a change waiting for a second person (W-security-ui-07)", () => {
  it("is read from the policy changes on each load, so it shows as awaiting a second person after a reload", () => {
    expect(PENDING_CHANGES_PATH).toBe("/api/policy/changes?state=pending");
    const text = textOf(html(createElement(PendingChanges, { changes: pendingOfKind(pendingReadOf(PENDING)!, "catalogue_route").changes })));
    expect(text).toContain("Awaiting a second person Change routing rule r-1 proposed by admin@example.test · 2026-12-10 09:12");
    expect(text).toContain("Open the request");
  });

  it("one read serves both sections: each keeps its own kind (W-security-ui-55)", () => {
    const both = { changes: [...PENDING.changes, { ...PENDING.changes[0], id: "pc-31", target: { kind: "catalogue_model", id: "config" }, proposed: { door: "config", ref: "", sent: {} } }, { ...PENDING.changes[0], id: "pc-32", target: { kind: "guardian", id: "estate" } }], count: 3, states: { pending: 3 } };
    const read = pendingReadOf(both)!;
    expect(pendingOfKind(read, "catalogue_route").changes.map((c) => c.id)).toEqual(["pc-30"]);
    expect(pendingOfKind(read, "catalogue_model").changes.map((c) => c.id)).toEqual(["pc-31"]);
    expect(read.unlisted).toBe(0);
  });

  it("a capped list says how many pending changes it left out, never none waiting", () => {
    const read = pendingReadOf({ ...PENDING, states: { pending: 205, approved: 3 } })!;
    expect(read.unlisted).toBe(204);
    expect(pendingOfKind(read, "catalogue_model")).toEqual({ changes: [], unlisted: 204 });
    expect(unlistedLine(204)).toBe("204 more pending changes are not listed here; the Approvals page lists every one.");
    expect(unlistedLine(1)).toBe("1 more pending change is not listed here; the Approvals page lists every one.");
  });

  it("no pending change draws nothing, and an answer without a list is not read as none", () => {
    expect(html(createElement(PendingChanges, { changes: [] }))).toBe("");
    expect(pendingChangesOf({ error: "x" })).toBeNull();
  });
});

describe("recommendations (W-security-ui-07)", () => {
  it("each renders its sentence; the admin's accept is enabled and the auditor's is not", () => {
    const data = recommendationsOf(RECOMMENDED)!;
    const admin = html(createElement(RecommendationsList, { data, onOpen: () => {} }));
    expect(textOf(admin)).toContain("Route small-tier calls to model-b instead of model-a: 31% cheaper on the same traffic, in the last 7 days.");
    const accept = (h: string) => buttonsOf(h).filter((b) => b.text === "Accept");
    expect(accept(admin)).toHaveLength(1);
    expect(accept(admin)[0].off).toBe(false);
    me.permissions = ["view"];
    const auditor = html(createElement(RecommendationsList, { data, onOpen: () => {} }));
    expect(accept(auditor)).toHaveLength(1);
    expect(accept(auditor)[0].off).toBe(true);
    expect(accept(auditor)[0].reason).toContain('Needs the "configure" permission');
  });

  it("none says how many rules were considered", () => {
    const text = textOf(html(createElement(RecommendationsList, { data: recommendationsOf({ ...RECOMMENDED, recommendations: [] })!, onOpen: () => {} })));
    expect(text).toBe("No recommendation over the last 7 days: 1 rule considered, none clearly better by the thresholds.");
  });

  it("an accept that answers 202 is sent for approval; a 200 names the model the rule now routes to", async () => {
    const asked = stubFetch(() => answer(202, { change: { id: "pc-31", state: "pending", target: { kind: "catalogue_route", id: "rec-tier-small-a-b" } }, summary: "route small-tier calls to model-b" }));
    const out = await acceptRecommendation("rec-tier-small-a-b", 14);
    expect(asked[0]).toEqual({ url: "/api/catalogue/recommendations/rec-tier-small-a-b/accept", method: "POST", body: { version: 14 } });
    expect(out.sent).toMatchObject({ id: "pc-31", target: "catalogue_route rec-tier-small-a-b" });
    stubFetch(() => answer(200, { version: 15, accepted: RECOMMENDED.recommendations[0], routes: [] }));
    expect(await acceptRecommendation("rec-tier-small-a-b", 14)).toEqual({ sent: null, to: "model-b" });
    stubFetch(() => answer(200, { version: 15 }));
    await expect(acceptRecommendation("rec-tier-small-a-b", 14)).rejects.toThrow(/without the recommendation it applied/);
  });
});

describe("editing a rule and dry running the edit (verify-1 medium defect, W-security-ui-V1-02)", () => {
  const rules = () => routingRulesOf(RECORDED)!.rules;

  it("the edit form offers the position and every condition, not only the action, model and reason", () => {
    const text = textOf(html(createElement(RuleEditForm, { draft: ruleDraftOf(rules()[0]), busy: false, onEdit: () => {} })));
    for (const label of ["Position", "Then", "Model", "Reason", "Data class", "Use case", "Task", "Latency class", "Missing auth tags", "Estimated cost at most (USD)", "Retrieval"]) expect(text).toContain(label);
  });

  it("only the changed fields are sent: conditions as an object, position as a number", () => {
    const r = rules()[1];
    const d = ruleDraftOf(r);
    expect(ruleChanges(r, d)).toEqual({});
    expect(ruleChanges(r, { ...d, position: "5", conditions: { ...d.conditions, auth_tags_missing: "class", data_class: ["restricted"] } })).toEqual({
      position: 5,
      conditions: { data_class: ["restricted"], auth_tags_missing: true },
    });
  });

  it("the edit's dry run posts the list with the edit applied, in the order the service applies it", async () => {
    const asked = stubFetch(() => answer(200, { days: 7, calls: 40, changed: 3, findings: [], passes: true, untested: ["12 of the 40 calls record no data class"], catalogue_version: 14 }));
    const r = rules()[1];
    const changes = ruleChanges(r, { ...ruleDraftOf(r), position: "5" });
    const dry = await dryRunRules(proposedRules(rules(), r.id, changes));
    const sent = (asked[0].body as { rules: { id: string; position: number }[] }).rules;
    expect(sent.map((x) => [x.id, x.position])).toEqual([
      ["r-2", 5],
      ["r-1", 10],
    ]);
    const text = textOf(html(createElement(DryRunResult, { dry })));
    expect(text).toContain("40 calls, 3 would be routed differently. No finding.");
    expect(text).toContain("Not tested: 12 of the 40 calls record no data class");
  });
});
