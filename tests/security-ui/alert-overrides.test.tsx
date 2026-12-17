import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlertRuleOverrides, OverrideDialog, OverrideSent, RemovalLine, RuleList, draftOf } from "@/components/security/alert-rule-overrides";
import { FailureLine, ReadState } from "@/components/security/area";
import { useResource, type Resource } from "@/components/shell/resource";
import { alertRulesOf, overrideBody, overrideLoosens, overrideProblem, readOr, removalLoosens, ruleNowText, saveWorkloadRules, securityPath, sentForApprovalOf, wholeMinutes, workloadRulesOf, type AlertRule, type RuleNow, type WorkloadRules } from "@/lib/api/security-ui";
import { ApiError } from "@/lib/api/shell";
import { answer, buttonsOf, html, page, stubFetch, textOf } from "./harness";

/**
 * One workload's alert-rule overrides on the screening card (W3-security-ui-A-02), over answers recorded from screening's wave 3
 * service, which serves GET/PUT /api/alerts/rules/workload/{id} (fixtures/screening-w3, record_overrides.py), and from the I2
 * service, which does not (fixtures/screening-w3/i2-unserved.json).
 */

// DrillModal renders client-side only (a portal); stand it in with its title and body so the server render shows them.
vi.mock("@/components/drill", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/drill")>()),
  DrillModal: ({ title, children }: { title: ReactNode; children: ReactNode }) => createElement("section", { "data-drill-modal": "" }, createElement("h2", null, title), children),
}));
const me = vi.hoisted(() => ({ permissions: ["view", "configure"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({
    session: { appRoles: [], permissions: me.permissions, roles: [], groups: [] },
    loaded: true,
    failure: null,
    can: (x: string) => me.permissions.includes(x),
    signOut: async () => {},
  }),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }), usePathname: () => "/workloads/x" }));

const ROOT = join(__dirname, "..", "..");
type Values = { threshold: number; window_s: number; enabled: boolean };
type Recorded = { request: string; status: number; body: Record<string, unknown>; sent?: Record<string, Partial<Values> | null>; before?: Record<string, { applies: Values; override: Values | null }> };
const fx = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "screening-w3", `${name}.json`), "utf8")) as Recorded;
const workloadOf = (r: Recorded) => r.request.split("/").pop()!;
/** The writes recorded while review was on, each with `sent` and `before` (record_overrides.py `_reviewed_put`). */
const REVIEWED_WRITES = ["rules-loosen-reviewed", "rules-tighten-reviewed", "rules-window-shorter-reviewed", "rules-window-longer-reviewed", "rules-remove-tightening-reviewed", "rules-remove-loosening-reviewed", "rules-disable-reviewed"];

afterEach(() => {
  vi.unstubAllGlobals();
  me.permissions = ["view", "configure"];
});

describe("the card lists each family's rule and the workload's override (W3-security-ui-A-02)", () => {
  it("with no override every family follows its deployment rule; child safety is fixed and offers no change", () => {
    const none = fx("rules-none");
    expect([none.request.startsWith("GET /api/alerts/rules/workload/"), none.status]).toEqual([true, 200]);
    const data = workloadRulesOf(none.body)!;
    expect(data.reviewed).toBe(false);
    expect(data.rules.every((r) => r.override === null)).toBe(true);
    const injection = data.rules.find((r) => r.family === "injection")!;
    expect(ruleNowText(injection.applies)).toBe("3 in 10 min");
    expect(injection.label).toBe("Prompt injection and jailbreak");

    const few = html(createElement(RuleList, { data, all: false, onAll: () => {}, onEdit: () => {} }));
    expect(textOf(few)).toContain(`Every family follows its deployment rule (${data.rules.length} families).`);
    const all = html(createElement(RuleList, { data, all: true, onAll: () => {}, onEdit: () => {} }));
    expect((all.match(/data-family=/g) ?? []).length).toBe(data.rules.length);
    const child = all.slice(all.indexOf('data-family="child_safety"'));
    expect(textOf(child.slice(0, child.indexOf("</li>")))).toContain("always alerts");
    const childButton = buttonsOf(child.slice(0, child.indexOf("</li>")))[0];
    expect(childButton.off).toBe(true);
  });

  it("an override reads as such, with what applies now; a switched-off family reads off", () => {
    const back = fx("rules-read-back");
    const data = workloadRulesOf(back.body)!;
    const over = data.rules.filter((r) => r.override).map((r) => r.family).sort();
    expect(over).toEqual(["injection", "sensitive_data"]);
    const h = html(createElement(RuleList, { data, all: false, onAll: () => {}, onEdit: () => {} }));
    expect(textOf(h)).toContain(`2 of ${data.rules.length} families overridden for this agent.`);
    expect(h).toMatch(/data-applies="injection"[^>]*>1 in 10 min</);
    expect(h).toMatch(/data-applies="sensitive_data"[^>]*>off</);
    expect((h.match(/data-family=/g) ?? []).length).toBe(2);
    for (const b of buttonsOf(h)) if (b.text === "Change") expect(b.tag).toContain('aria-haspopup="dialog"');
  });

  it("pressing a row's Change opens that family's dialog", () => {
    const data = workloadRulesOf(fx("rules-read-back").body)!;
    const opened: string[] = [];
    const tree = RuleList({ data, all: false, onAll: () => {}, onEdit: (r) => opened.push(r.family) });
    const find = (n: unknown): { props: Record<string, unknown> }[] => {
      if (!n || typeof n !== "object") return [];
      if (Array.isArray(n)) return n.flatMap(find);
      const el = n as { props?: Record<string, unknown> };
      const self = el.props && typeof el.props.onClick === "function" && el.props["aria-haspopup"] === "dialog" ? [el as { props: Record<string, unknown> }] : [];
      return [...self, ...find(el.props?.children)];
    };
    for (const b of find(tree)) (b.props.onClick as () => void)();
    expect(opened.sort()).toEqual(["injection", "sensitive_data"]);
  });
});

describe("the override dialog (W3-security-ui-A-02)", () => {
  const data = workloadRulesOf(fx("rules-read-back").body)!;
  const injection = data.rules.find((r) => r.family === "injection")!;

  it("starts from what applies, checks values as the service does, and offers removal only for an override", () => {
    expect(draftOf(injection)).toEqual({ enabled: true, threshold: 1, windowMin: 10 });
    // A window that is not whole minutes (possible only through a direct write) starts at the evaluator's whole minutes, not
    // rounded up, so saving the count alone does not lengthen the window (verify-3 N1): 630 s and 659 s are 10 min.
    for (const windowS of [630, 659]) expect(draftOf({ ...injection, applies: { ...injection.applies, windowS } }).windowMin).toBe(10);
    expect(overrideProblem({ enabled: true, threshold: 0, windowMin: 10 })).toMatch(/1 to 10000/);
    expect(fx("rules-out-of-range").status).toBe(400); // the service refuses the same value
    expect(overrideProblem({ enabled: true, threshold: 2, windowMin: 0 })).toMatch(/minutes from 1 to 10080/);
    expect(overrideProblem({ enabled: true, threshold: 2, windowMin: 10 })).toBe("");
    const h = html(createElement(OverrideDialog, { workload: "w", row: injection, reviewed: false, onClose: () => {}, onDone: () => {} }));
    expect(h).toMatch(/^<section data-drill-modal="">/);
    const names = buttonsOf(h).map((b) => b.text);
    expect(names).toEqual(expect.arrayContaining(["Remove the override", "Cancel", "Save the override"]));
    // Removing is the danger button; Cancel is secondary, never red (the design system's rule, components/ui.tsx).
    expect(buttonsOf(h).find((b) => b.text === "Remove the override")?.element).toMatch(/bg-err\b/);
    expect(buttonsOf(h).find((b) => b.text === "Cancel")?.element).not.toMatch(/bg-err\b/);
    const plain = data.rules.find((r) => !r.override && !r.fixed)!;
    expect(buttonsOf(html(createElement(OverrideDialog, { workload: "w", row: plain, reviewed: false, onClose: () => {}, onDone: () => {} }))).map((b) => b.text)).not.toContain("Remove the override");
  });

  it("a loosening is told apart from a tightening as the service tells them apart: every write recorded while review was on (verify-2 M1)", () => {
    // Each record carries what was sent and the family's rows just before it; the service answered 409 needs_target for a loosening
    // (nothing written) and 200 for a tightening. The console's judgement must give the same answer for every one, removals included.
    const family = alertRulesOf(fx("family-rules").body)!;
    const nowOf = (v: Values): RuleNow => ({ threshold: v.threshold, windowS: v.window_s, enabled: v.enabled });
    const judged = REVIEWED_WRITES.map((name) => {
      const f = fx(name);
      const loosens = Object.entries(f.sent!).some(([fam, keys]) => {
        const now = nowOf(f.before![fam].applies);
        if (keys === null) return removalLoosens(now, family.find((r) => r.family === fam)) === true;
        const after = { ...f.before![fam].applies, ...keys };
        return overrideLoosens(now, { enabled: after.enabled, threshold: after.threshold, windowMin: after.window_s / 60 });
      });
      return [name, loosens, f.status === 409 && f.body.code === "needs_target"];
    });
    for (const [name, console, service] of judged) expect(console, String(name)).toBe(service);
    // The window alone, both ways (10 min now): 5 min opens fewer alerts and was held; 30 min opens more and applied at once.
    expect(fx("rules-window-shorter-reviewed").status).toBe(409);
    expect(fx("rules-window-longer-reviewed").status).toBe(200);
    const sensitive = nowOf(fx("rules-window-shorter-reviewed").before!.sensitive_data.applies);
    expect(overrideLoosens(sensitive, { enabled: true, threshold: 10, windowMin: 5 })).toBe(true);
    expect(overrideLoosens(sensitive, { enabled: true, threshold: 10, windowMin: 30 })).toBe(false);
    expect(overrideLoosens(sensitive, { enabled: true, threshold: 10, windowMin: 10 })).toBe(false);
    // Switching alerts off is a loosening (verify-3 L1): recorded on a family with no override, held 409 needs_target.
    const disable = fx("rules-disable-reviewed");
    expect([disable.status, disable.body.code, disable.sent]).toEqual([409, "needs_target", { malicious_uri: { enabled: false } }]);
    const uri = nowOf(disable.before!.malicious_uri.applies);
    expect(overrideLoosens(uri, { enabled: false, threshold: uri.threshold, windowMin: wholeMinutes(uri.windowS!) })).toBe(true);
    expect(overrideLoosens(uri, { enabled: true, threshold: uri.threshold, windowMin: wholeMinutes(uri.windowS!) })).toBe(false);
    // Whole minutes, as the evaluator counts: 630 s is 10 min, so 10 min is no change.
    expect(overrideLoosens({ ...sensitive, windowS: 630 }, { enabled: true, threshold: 10, windowMin: 10 })).toBe(false);
    // Every record came from the service module that has screening's corrected rule (one sha for all).
    const shas = new Set(REVIEWED_WRITES.map((n) => (fx(n) as unknown as { workload_rules_sha256: string }).workload_rules_sha256));
    expect(shas.size).toBe(1);
  });

  it("removing an override says beforehand when it loosens the rule, judged against the family's deployment rule (verify-2 L1)", () => {
    const family = alertRulesOf(fx("family-rules").body)!;
    const ready = (data: AlertRule[]) => ({ status: "ready", data, error: null, scoped: null, refreshing: false, retryAt: null, reload: () => {} }) as unknown as Resource<AlertRule[]>;
    const tight = workloadRulesOf(fx("rules-reviewed").body)!.rules.find((r) => r.family === "injection")!; // 1 in 10 min; family 3 in 10 min
    expect(fx("rules-remove-tightening-reviewed").status).toBe(409);
    expect(textOf(html(createElement(RemovalLine, { row: tight, family: ready(family) })))).toBe("Removing the override loosens the rule, so it waits for a second administrator.");
    const loose = workloadRulesOf(fx("rules-reviewed").body)!.rules.find((r) => r.family === "responsible_ai")!; // 9 in 10 min; family 3 in 10 min
    expect(fx("rules-remove-loosening-reviewed").status).toBe(200);
    expect(html(createElement(RemovalLine, { row: loose, family: ready(family) }))).toBe("");
    // While the family's rule is being read nothing is said; a failed read, or a family the answer leaves out, says it is not known.
    expect(html(createElement(RemovalLine, { row: tight, family: { ...ready(family), status: "loading", data: undefined } as Resource<AlertRule[]> }))).toBe("");
    const failed = { ...ready(family), status: "error", data: undefined, error: new ApiError({ status: 500, method: "GET", path: "/api/alerts/rules", text: "x", unavailable: false, body: { error: "x" } }) } as unknown as Resource<AlertRule[]>;
    expect(textOf(html(createElement(RemovalLine, { row: tight, family: failed })))).toContain("is not known: the family's rule could not be read");
    expect(textOf(html(createElement(RemovalLine, { row: tight, family: ready(family.filter((r) => r.family !== "injection")) })))).toContain("is not known");
    const src = readFileSync(join(ROOT, "components", "security", "alert-rule-overrides.tsx"), "utf8");
    expect(src).toMatch(/useResource<AlertRule\[\]>\(reviewed && row\.override \? securityPath\("alertRules"\) : null,/);
    expect(src).toMatch(/\{reviewed && row\.override && <RemovalLine row=\{row\} family=\{family\} \/>\}/);
  });

  it("sends only the family changed, to the workload's address, and reads the rules back", async () => {
    const tighten = fx("rules-tighten");
    const asked = stubFetch(() => answer(tighten.status, tighten.body));
    const out = await saveWorkloadRules(workloadOf(tighten), overrideBody("injection", { enabled: true, threshold: 1, windowMin: 10 }));
    expect(asked).toEqual([{ url: `/api/alerts/rules/workload/${workloadOf(tighten)}`, method: "PUT", body: { injection: { threshold: 1, window_s: 600, enabled: true } } }]);
    expect(out.sent).toBeNull();
    expect(out.rules!.rules.find((r) => r.family === "injection")!.override!.threshold).toBe(1);
    const remove = fx("rules-remove");
    expect(overrideBody("sensitive_data", null)).toEqual({ sensitive_data: null });
    expect(workloadRulesOf(remove.body)!.rules.find((r) => r.family === "sensitive_data")!.override).toBeNull();
  });

  it("while review is on, a loosening says it waits for a second administrator, and the service's 409 needs_target is shown in its words", async () => {
    const reviewed = workloadRulesOf(fx("rules-reviewed").body)!;
    expect(reviewed.reviewed).toBe(true);
    const refused = fx("rules-loosen-reviewed");
    expect([refused.status, refused.body.code]).toEqual([409, "needs_target"]);
    stubFetch(() => answer(refused.status, refused.body));
    const e = await saveWorkloadRules(workloadOf(refused), overrideBody("injection", { enabled: true, threshold: 9, windowMin: 10 })).catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).unavailable).toBe(false);
    const line = textOf(html(createElement(FailureLine, { error: e as ApiError })));
    expect(line).toContain("waits for a second administrator");
    expect(line).toContain("nothing was written");
    const src = readFileSync(join(ROOT, "components", "security", "alert-rule-overrides.tsx"), "utf8");
    expect(src).toMatch(/\{reviewed && loosens && \(/);
    expect(src).toMatch(/This loosens the rule, so it waits for a second administrator\./);
  });

  it("a 202 {change} (contracts/16 section 7, the shape every reviewed write answers) is read as a request filed, not as applied", async () => {
    // Screening's module note names the 202 as the reviewed path once approvals offers its target; no answer of it can be recorded yet.
    const body = { change: { id: "pc-1", target: { kind: "alert_rule", id: "w" }, state: "proposed" } };
    stubFetch(() => answer(202, body));
    const out = await saveWorkloadRules("w", overrideBody("injection", { enabled: false, threshold: 1, windowMin: 10 }));
    expect(out.rules).toBeNull();
    expect(out.sent).toEqual(sentForApprovalOf(body));
    expect(out.sent!.id).toBe("pc-1");
    const line = textOf(html(createElement(OverrideSent, { sent: out.sent! })));
    expect(line).toContain("Sent for approval");
    expect(line).toContain("The alert-rule change waits for a second administrator.");
    const card = readFileSync(join(ROOT, "components", "security", "alert-rule-overrides.tsx"), "utf8");
    expect(card).toMatch(/\{sent && <OverrideSent sent=\{sent\} \/>\}/);
    expect(card).toMatch(/onDone=\{\(filed\) => \{\s*setEditing\(null\);\s*setSent\(filed\);/);
  });

  it("a refusal for child safety or a value out of range is the service's sentence", async () => {
    for (const name of ["rules-child-safety", "rules-out-of-range"]) {
      const f = fx(name);
      stubFetch(() => answer(f.status, f.body));
      const e = (await saveWorkloadRules(workloadOf(f), {}).catch((x) => x)) as ApiError;
      expect(e.status).toBe(400);
      expect(textOf(html(createElement(FailureLine, { error: e })))).toContain(String(f.body.error));
    }
  });
});

describe("who may read it, and a service that does not serve it (W3-security-ui-A-02)", () => {
  it("without configure the card says so and asks nothing (the service refuses a viewer 403)", () => {
    expect(fx("rules-auditor").status).toBe(403);
    me.permissions = ["view"];
    const asked = stubFetch(() => answer(500, {}));
    const h = textOf(html(createElement(AlertRuleOverrides, { workload: "w" })));
    expect(h).toContain("Reading them needs the 'configure' permission.");
    expect(asked).toEqual([]);
  });

  it("the I2 service's 404 'no address' reads as not available on this service yet, never as an empty list", async () => {
    const unserved = fx("i2-unserved");
    expect(unserved.status).toBe(404);
    stubFetch(() => answer(unserved.status, unserved.body));
    const p = page();
    let seen: Resource<WorkloadRules> | null = null;
    const Probe = () => {
      seen = useResource<WorkloadRules>(securityPath("workloadRules", { params: { id: workloadOf(unserved) } }), readOr(workloadRulesOf, "GET /api/alerts/rules/workload/{id}", "rules"));
      return null;
    };
    try {
      p.mount(Probe);
      await p.wait(0);
      expect(seen!.status).toBe("unavailable");
      const h = textOf(html(createElement(ReadState, { resource: seen!, what: "This agent's alert rules" })));
      expect(h).toContain("This agent's alert rules: not available on this service yet");
      expect(h).toContain(`GET /api/alerts/rules/workload/${workloadOf(unserved)} answers 404`);
    } finally {
      p.close();
    }
  });

  it("the screening card carries it, for the agent it shows", () => {
    const src = readFileSync(join(ROOT, "components", "screening-profile.tsx"), "utf8");
    expect(src).toMatch(/<AlertRuleOverrides workload=\{agent\.id\} \/>/);
  });

  it("an application's rules are offered too: the Screening page's workload dialog carries the card for either kind (verify-2 L2)", () => {
    const appRules = fx("rules-application");
    expect([appRules.status, workloadOf(appRules).startsWith("app-")]).toEqual([200, true]);
    const src = readFileSync(join(ROOT, "components", "security", "screening-modes.tsx"), "utf8");
    const modal = src.slice(src.indexOf("function WorkloadModal("), src.indexOf("export function ScreeningCard("));
    expect(modal).toMatch(/<AlertRuleOverrides workload=\{w\.id\} kind=\{w\.kind\} \/>/);
    const data = workloadRulesOf(fx("rules-read-back").body)!;
    expect(textOf(html(createElement(RuleList, { data, kind: "application", all: false, onAll: () => {}, onEdit: () => {} })))).toContain("families overridden for this application.");
    // The card reads the application's rules at the same door, and draws them as they came.
    const rules = workloadRulesOf(appRules.body)!;
    expect(securityPath("workloadRules", { params: { id: workloadOf(appRules) } })).toBe(`/api/alerts/rules/workload/${workloadOf(appRules)}`);
    expect(rules.workload).toBe(workloadOf(appRules));
    expect(textOf(html(createElement(RuleList, { data: rules, kind: "application", all: false, onAll: () => {}, onEdit: () => {} })))).toContain(`Every family follows its deployment rule (${rules.rules.length} families).`);
    expect(textOf(html(createElement(AlertRuleOverrides, { workload: workloadOf(appRules), kind: "application" })))).toContain("Alert rules for this application");
  });
});
