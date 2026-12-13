import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// W3-onboarding-V1-08 (fix round 1, beyond verify-1 D1): a field of an attached agent's record that the wizard cannot
// show as stored is left out of the resubmission and its control is locked, so an edit never rewrites it unasked.
//   - gates: `PATCH /api/attached` with `gate_at` replaces every stored gate with one plain gate (backend
//     attached/register.py `_gates`); a record whose gates are anything else keeps them.
//   - model: a record with an allow-list and no default of its own (`model: ""`) keeps "" (the deployment's default);
//     a record whose default is not the list's first keeps that default (the draft puts it first).

import { draftFromAgent, draftFromApplication, gatesFit, KEPT_LINE, keptOf, resubmitBody } from "@/components/onboarding/resubmit";
import { ModelsStep, ToolsStep, type Choices } from "@/components/onboarding/steps";
import { Review } from "@/components/onboarding/review";
import { controls } from "./onboarding/markup";

/** The gate `gate_at: "write"` stores (backend attached/register.py `_gate` with its defaults), as GET /api/attached serves it. */
const PLAIN = { at_or_above: "write", approvers: ["platform_admin"], timeout_s: 86400.0, on_timeout: "escalate" };
const AGENT = {
  id: "ticket-triage", name: "Ticket Triage", mode: "sdk", framework: "langgraph", language: "python", owner: "ops", card_url: "",
  grants: ["finding.record"], gate_at: "write", gates: [PLAIN], model: "big", models: ["big", "small"], fallbacks: [],
  limits: {}, screening: {}, screening_mode: "enforce", data_class: "internal",
};
const CHOICES = {
  models: { value: [{ id: "big", label: "Big", price_in: 1, price_out: 2, cleared_for: ["internal"] }, { id: "small", label: "Small", price_in: 1, price_out: 1, cleared_for: ["internal"] }], error: "" },
  useCases: { value: [], error: "" },
  tools: { value: [], error: "" },
  presets: { value: [], error: "" },
  stores: { value: [], error: "" },
  appApproval: { value: "record", error: "" },
  bundle: { served: true, reason: "", join: "" },
  issuers: { value: [], error: "" },
} as unknown as Choices;
/** Markup as text: React escapes the apostrophe the lines use. */
const draw = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/&#x27;/g, "'");
const gateControl = (markup: string) => controls(markup).find((c) => c.tag.includes('aria-label="Gate at"'));

describe("gates the one control cannot show stay as registered (W3-onboarding-V1-08)", () => {
  it("no gate, or the one plain gate gate_at makes, fits the control and is sent", () => {
    expect(gatesFit([])).toBe(true);
    expect(gatesFit([PLAIN])).toBe(true);
    expect(keptOf("agent", AGENT)).toEqual([]);
    expect(resubmitBody(draftFromAgent(AGENT, "e@example.com"), [], keptOf("agent", AGENT)).gate_at).toBe("write");
  });

  for (const [what, gates] of [
    ["two gates", [PLAIN, { ...PLAIN, at_or_above: "destructive" }]],
    ["a guard", [{ ...PLAIN, when: "args.amount > 100" }]],
    ["other approvers", [{ ...PLAIN, approvers: ["security_lead"] }]],
    ["another deadline", [{ ...PLAIN, timeout_s: 600.0 }]],
    ["abort on timeout", [{ ...PLAIN, on_timeout: "abort" }]],
    ["an escalation list", [{ ...PLAIN, escalate_to: ["platform_admin"] }]],
  ] as const) {
    it(`${what}: gate_at is kept, left out of the PATCH, and its control is locked with the line`, () => {
      const row = { ...AGENT, gates };
      const kept = keptOf("agent", row);
      expect(kept).toEqual(["gate_at"]);
      const d = draftFromAgent(row, "e@example.com");
      expect(resubmitBody({ ...d, gateAt: "read" }, [], kept)).not.toHaveProperty("gate_at");
      const markup = draw(createElement(ToolsStep, { draft: d, set: () => {}, choices: { ...CHOICES, kept }, tried: false, editing: true }));
      expect(gateControl(markup)?.off).toBe(true);
      expect(markup).toContain(KEPT_LINE.gate_at);
      const review = draw(createElement(Review, { draft: d, choices: { ...CHOICES, kept }, clientKey: "k", onEdit: () => {}, canSubmit: true, editing: true }));
      expect(review).toContain(KEPT_LINE.gate_at);
    });
  }

  it("without a kept gate the control is on and says who answers", () => {
    const markup = draw(createElement(ToolsStep, { draft: draftFromAgent(AGENT, "e@example.com"), set: () => {}, choices: { ...CHOICES, kept: [] }, tried: false, editing: true }));
    expect(gateControl(markup)?.off).toBe(false);
    expect(markup).not.toContain(KEPT_LINE.gate_at);
  });
});

describe("the agent's own default model stays as registered (W3-onboarding-V1-08)", () => {
  it("a default that is not the list's first leads the draft, so the PATCH sends it, not the first", () => {
    const row = { ...AGENT, model: "small" };
    const d = draftFromAgent(row, "e@example.com");
    expect(d.models).toEqual(["small", "big"]);
    expect(resubmitBody(d, [], keptOf("agent", row))).toMatchObject({ model: "small", models: ["small", "big"] });
  });

  it("no default of its own beside an allow-list: model is kept, left out, and nothing is labelled the default", () => {
    const row = { ...AGENT, model: "" };
    const kept = keptOf("agent", row);
    expect(kept).toEqual(["model"]);
    const d = draftFromAgent(row, "e@example.com");
    const body = resubmitBody(d, [], kept);
    expect(body).not.toHaveProperty("model");
    expect(body.models).toEqual(["big", "small"]);
    const step = draw(createElement(ModelsStep, { draft: d, set: () => {}, choices: { ...CHOICES, kept }, tried: false, editing: true }));
    expect(step).toContain(KEPT_LINE.model);
    expect(step).not.toContain("the first is the default");
    const review = draw(createElement(Review, { draft: d, choices: { ...CHOICES, kept }, clientKey: "k", onEdit: () => {}, canSubmit: true, editing: true }));
    expect(review).not.toContain("(default)");
  });

  it("an application keeps nothing this way: its threshold and models are its policy's own fields", () => {
    const app = { id: "app-1", name: "Desk", class: "chatbot", owner: "o@example.com", policy: { models: ["big"], data_class: "internal", gate_at: "write" } };
    expect(keptOf("application", app)).toEqual([]);
    expect((resubmitBody(draftFromApplication(app, "o@example.com"), []).policy as Record<string, unknown>).gate_at).toBe("write");
  });
});
