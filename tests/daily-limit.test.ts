import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The daily spending limit the service fills in for a new agent or application: shown and editable where it is
// registered and where it is approved, and sent only when a person changed it.
vi.mock("@/components/drill", () => import("./approvals-ui/support"));

import { bundleBody, emptyDraft, type Draft } from "@/components/onboarding/logic";
import { LimitsStep, type Choices } from "@/components/onboarding/steps";
import { GovernanceDialog } from "@/components/inbox/answer-dialog";
import { appPolicyRows } from "@/components/application-dashboard";
import { dailyLimitOf, dailyLimitProblem, dailyLimitSent, dailyLimitWords } from "@/lib/daily-limit";
import { html, noop, served, textOf } from "./approvals-ui/support";

const CHOICES = { dayLimit: { value: 100, reason: null } } as unknown as Choices;
const draft = (kind: "agent" | "application", patch: Partial<Draft> = {}): Draft => ({ ...emptyDraft(kind, "owner@example.com"), name: "New one", ...patch });
const step = (d: Draft, choices: Choices) => renderToStaticMarkup(createElement(LimitsStep, { draft: d, set: () => {}, choices, tried: false }));
const LINE = "$100 a day is filled in by default";

describe("where it is registered", () => {
  for (const kind of ["agent", "application"] as const) {
    it(`an ${kind} without a limit shows the default in the box; its own limit replaces it`, () => {
      const shown = step(draft(kind), CHOICES);
      expect(shown).toMatch(/value="100"/);
      expect(shown).toContain(LINE);
      const own = draft(kind, kind === "agent" ? { costPerDay: "7" } : { budget: "7" });
      expect(step(own, CHOICES)).toMatch(/value="7"/);
      expect(step(own, CHOICES)).not.toContain(LINE);
    });
  }
  it("an untouched default is not sent: the service fills it in", () => {
    expect((bundleBody(draft("agent"), [], "k", true) as { limits?: Record<string, unknown> }).limits ?? {}).not.toHaveProperty("cost_per_day_usd");
  });
  it("is absent on a record approved before, and on a service with no such setting", () => {
    expect(step(draft("agent"), { ...CHOICES, edit: { useCase: false, workloadWaiting: false } })).not.toContain(LINE);
    expect(step(draft("agent"), {} as Choices)).not.toContain("filled in");
  });
});

describe("where it is approved", () => {
  const wait = (daily_limit: unknown) => html(createElement(GovernanceDialog, { item: served("workload", "w-1", { decisions: ["approve", "reject"], detail: { digest: "d", daily_limit } }), ...noop }));
  it("a default is shown as one and can be changed", () => {
    const m = wait({ amount_usd: 100, per: "day", default: true, editable: true });
    expect(m).toMatch(/id="approve-daily-limit"[^>]*value="100"|value="100"[^>]*id="approve-daily-limit"/);
    expect(textOf(m)).toContain("Filled in by default; you can change it.");
  });
  it("the requester's own is shown and cannot be changed", () => {
    const m = wait({ amount_usd: 7, per: "day", default: false, editable: false });
    expect(textOf(m)).toContain("Spending limit: $7 a day.");
    expect(m).not.toContain("approve-daily-limit");
  });
  it("names the models it cannot see", () => {
    const l = { amount_usd: 100, per: "day", default: true, editable: true, no_price: ["m-1"] };
    expect(textOf(wait(l))).toContain("can't see calls to m-1: no price is set.");
    expect(textOf(wait({ ...l, no_price: [] }))).not.toContain("no price");
  });
  it("only a typed amount is sent", () => {
    const l = dailyLimitOf({ amount_usd: 100, per: "day", default: true, editable: true });
    expect(dailyLimitSent(l, null)).toEqual({ daily_limit_read: 100 });
    expect(dailyLimitSent(l, "100")).toEqual({ daily_limit_read: 100, cost_per_day_usd: 100 }); // typed: they confirmed it
    expect(dailyLimitSent(l, "250")).toEqual({ daily_limit_read: 100, cost_per_day_usd: 250 });
    expect(dailyLimitSent({ ...l!, editable: false }, "250")).toEqual({ daily_limit_read: 100 });
    for (const bad of ["", "0", "-1", "x"]) expect(dailyLimitProblem(bad)).not.toBe("");
  });
});

it("the application's policy names the default beside its class", () => {
  const l = dailyLimitOf({ amount_usd: 100, per: "day", default: true, editable: false })!;
  expect(dailyLimitWords(l)).toBe("$100 a day, filled in by default");
  expect(JSON.stringify(appPolicyRows("chatbot" as never, { data_class: "internal", models: [], rate_per_minute: null, budget: null } as never, l))).toContain("$100 a day, filled in by default");
});
