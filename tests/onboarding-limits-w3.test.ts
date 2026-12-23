import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The limits an agent is added with (none for one run: the service takes none there), the Access line on Review, and the status page's first-call check from the record's `last_run`.
vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Owner", email: "owner@example.com", sub: "sso:owner", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/onboarding" }));

import { bundleBody, emptyDraft, type Draft } from "@/components/onboarding/logic";
import { ACCESS_LINE, Review } from "@/components/onboarding/review";
import { LimitsStep, type Choices } from "@/components/onboarding/steps";
const NO_CHOICES = {} as Choices;
import { firstCallLine, StatusScreen, type View } from "@/components/onboarding/status";

const agent = (patch: Partial<Draft> = {}): Draft => ({ ...emptyDraft("agent", "owner@example.com"), name: "Ticket Triage", useCaseName: "Triage", autonomy: "L2", models: ["big"], ...patch });
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");

describe("the limits an agent is added with", () => {
  it("none is offered or sent for one run: the service refuses them", () => {
    const capped = agent({ rpm: "60", costPerDay: "5" });
    expect((bundleBody(capped, [], "k", true) as { limits: unknown }).limits).toEqual({ requests_per_minute: 60, cost_per_day_usd: 5 });
    const step = text(renderToStaticMarkup(createElement(LimitsStep, { draft: agent(), set: () => {}, choices: NO_CHOICES, tried: false })));
    expect(step).not.toMatch(/a run|At a cap|no limit/i);
    for (const s of ["Requests a minute", "Tokens a day", "Dollars a day"]) expect(step).toContain(s);
    const review = text(renderToStaticMarkup(createElement(Review, { draft: agent(), choices: NO_CHOICES, clientKey: "k", onEdit: () => {}, canSubmit: false })));
    expect(review).toContain(ACCESS_LINE);
    expect(review).toContain("Tokens a day The default on the Limits page");
    expect(review).not.toMatch(/Each run|No limit/);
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
