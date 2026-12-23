import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// W3-onboarding-A-01 (RW-81): per-run caps and the action at a cap in the agent policy's `limits`, the Access line on
// Review, and the status page's first-call check from the record's `last_run`.
vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Owner", email: "owner@example.com", sub: "sso:owner", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/onboarding" }));

import { bundleBody, emptyDraft, perRunLimits, stepProblems, type Draft } from "@/components/onboarding/logic";
import { ACCESS_LINE, Review, runLine } from "@/components/onboarding/review";
import { LimitsStep, type Choices } from "@/components/onboarding/steps";
const NO_CHOICES = {} as Choices;
import { firstCallLine, StatusScreen, type View } from "@/components/onboarding/status";

const agent = (patch: Partial<Draft> = {}): Draft => ({ ...emptyDraft("agent", "owner@example.com"), name: "Ticket Triage", useCaseName: "Triage", autonomy: "L2", models: ["big"], ...patch });
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");

describe("per-run caps (W3-onboarding-A-01)", () => {
  it("are sent in the agent policy's limits only when set, with the action", () => {
    const capped = agent({ runSteps: "40", runSeconds: "900", runCost: "2.5", runAction: "hold" });
    expect(perRunLimits(capped)).toEqual({ steps: 40, duration_s: 900, cost_usd: 2.5, action: "hold" });
    const body = bundleBody(capped, [], "k", true) as { limits: Record<string, unknown> };
    expect(body.limits.per_run).toEqual({ steps: 40, duration_s: 900, cost_usd: 2.5, action: "hold" });
    expect(perRunLimits(agent({ runSteps: "40" }))).toEqual({ steps: 40, action: "refuse" });
    // None set: nothing new is sent, so a draft without caps keeps the body (and the digest) it had before.
    expect(perRunLimits(agent())).toBeNull();
    expect((bundleBody(agent(), [], "k", true) as { limits: Record<string, unknown> }).limits).not.toHaveProperty("per_run");
    // Before the limits step is reached, no limits go at all.
    expect(bundleBody(capped, [], "k", true, "models")).not.toHaveProperty("limits");
    // An application has no runs: no per-run caps.
    expect(perRunLimits({ ...emptyDraft("application", "owner@example.com"), runSteps: "40" })).toBeNull();
  });

  it("refuses a cap that is not a number above zero, and a fractional step or second count", () => {
    const ctx = {} as Parameters<typeof stepProblems>[2];
    expect(stepProblems("limits", agent({ runSteps: "0" }), ctx)).toContain("Steps a run is a whole number above zero, or empty for none.");
    expect(stepProblems("limits", agent({ runSeconds: "1.5" }), ctx)).toContain("Seconds a run is a whole number above zero, or empty for none.");
    expect(stepProblems("limits", agent({ runCost: "abc" }), ctx)).toContain("Dollars a run is a number above zero, or empty for none.");
    expect(stepProblems("limits", agent({ runCost: "0.75", runSteps: "10" }), ctx)).toEqual([]);
  });

  it("the limits step offers the caps and the action to an agent only; Review shows them and the Access line", () => {
    const step = renderToStaticMarkup(createElement(LimitsStep, { draft: agent(), set: () => {}, choices: NO_CHOICES, tried: false }));
    for (const s of ["Steps a run", "Seconds a run", "Dollars a run", "At a cap", "Refuse the next call"]) expect(text(step)).toContain(s);
    const app = renderToStaticMarkup(createElement(LimitsStep, { draft: emptyDraft("application", "o@example.com"), set: () => {}, choices: NO_CHOICES, tried: false }));
    expect(app).not.toContain("data-per-run");
    expect(runLine(agent({ runSteps: "40", runAction: "stop" }))).toBe("40 steps; at a cap: stop the run");
    expect(runLine(agent())).toBe("no cap");
    const review = text(renderToStaticMarkup(createElement(Review, { draft: agent({ runCost: "2" }), choices: NO_CHOICES, clientKey: "k", onEdit: () => {}, canSubmit: false })));
    expect(review).toContain(ACCESS_LINE);
    expect(ACCESS_LINE).toBe("Who may use it is granted under Identity and access once it is approved.");
    expect(review).toContain("Each run $2; at a cap: refuse the next call");
  });

  it("Review says the daily limit the service fills in, as the limits step does, until another is typed", () => {
    const choices = { dayLimit: { value: 100, error: "" } } as Choices;
    const review = (draft: Draft, c = choices) => text(renderToStaticMarkup(createElement(Review, { draft, choices: c, clientKey: "k", onEdit: () => {}, canSubmit: false })));
    const bot = emptyDraft("application", "owner@example.com");
    expect(review(bot)).toContain("Budget $100 a day, filled in by default");
    expect(review(agent())).toContain("Dollars a day $100 a day, filled in by default");
    expect(review({ ...bot, budget: "40", budgetPeriod: "week" })).toContain("Budget $40 a week");
    expect(review(agent({ costPerDay: "7" }))).toContain("Dollars a day $7 ");
  });

  it("the status page shows the first-call check from last_run, and nothing when the record was not read", () => {
    const view: View = { name: "Ticket Triage", rows: [], waiting: [], keyPrefix: "sk_ab", approved: true, machine: null, lastRun: { id: "run-1", at: "2026-12-11T09:30:00Z", state: "completed" } };
    const draw = (v: View) => text(renderToStaticMarkup(createElement(StatusScreen, { kind: "agent", id: "ticket-triage", view: v, error: "", notFound: "", readings: {}, inboxError: "", appApproval: "record", reload: () => {} })));
    expect(draw(view)).toContain(firstCallLine(view.lastRun!));
    expect(firstCallLine(view.lastRun!)).toMatch(/^First call: .*completed\.$/);
    expect(draw({ ...view, lastRun: null })).toContain("First call: none yet.");
    expect(draw({ ...view, lastRun: undefined })).not.toContain("First call");
  });
});
