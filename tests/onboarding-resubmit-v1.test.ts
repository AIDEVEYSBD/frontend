import { describe, expect, it } from "vitest";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// W3-onboarding-V1-01 (verify-1 D1): "Edit and resubmit" sends every field the wizard lets the proposer change, and locks
// (or does not show) every field the kind's PATCH does not take. Both PATCH doors merge field by field (backend
// attached/register.py `_policy(asked, before)`; applications/policy.py `read`: "A change replaces each field it sends and
// keeps the others"), so a field left out keeps its stored value: an edit the screen offered would be dropped silently.
// The classification is EDIT_FIELDS; this file walks it key by key, so a key added to a list is tested with it.

import { emptyDraft, type Draft, type Kind } from "@/components/onboarding/logic";
import { draftFromAgent, draftFromApplication, EDIT_FIELDS, EDIT_KEPT_LINE, EDIT_USE_CASE_LINE, resubmitBody, STORED_PRESET, storedPreset } from "@/components/onboarding/resubmit";
import { IdentityStep, LimitsStep, ModelsStep, PromptStep, ScreeningStep, ToolsStep, UseCaseStep, WhatStep, type Choices, type StepProps } from "@/components/onboarding/steps";
import { Review } from "@/components/onboarding/review";
import { controls } from "./onboarding/markup";
import type { Preset } from "@/lib/api/onboarding";

/** One agent of GET /api/attached as the register writes it (backend attached/register.py `_view`), awaiting approval, in monitor. */
const AGENT = {
  id: "ticket-triage", name: "Ticket Triage", mode: "sdk", framework: "langgraph", language: "python", owner: "ops", card_url: "",
  grants: ["finding.record", "case-desk.lookup"], gate_at: "write", model: "big", models: ["big", "small"], fallbacks: ["small"],
  limits: { requests_per_minute: 60, cost_per_day_usd: 5 }, screening: { injection: "flag" }, screening_mode: "monitor", data_class: "internal",
  policy_digest: "sha256:old", approval: { state: "awaiting", digest: "sha256:old", proposed_by: ["lead@example.com"] },
};
/** One application of GET /api/applications (backend applications/register.py `view`), awaiting approval, in monitor, gated at write. */
const APP = {
  id: "app-1", name: "Policy desk", class: "chatbot", owner: "desk.owner@example.com", autonomy: "assist",
  policy: { models: ["big", "small"], data_class: "internal", rate_per_minute: 30, budget: { amount_usd: 50, period: "week" }, system_prompt: "Answer from policy.", answers: "text", screening_mode: "monitor", gate_at: "write" },
};
const PRESETS: Preset[] = [
  { name: "lenient", label: "Lenient", screening: { injection: "flag" } },
  { name: "quiet", label: "Quiet", screening: { injection: "flag", secrets: "flag" } },
];
const OWNER = "editor@example.com";
const agentDraft = (): Draft => ({ ...draftFromAgent(AGENT, OWNER), preset: storedPreset(AGENT.screening as Record<string, "flag">, PRESETS).preset });
const appDraft = (): Draft => draftFromApplication(APP, OWNER);
const DRAFT: Record<Kind, () => Draft> = { agent: agentDraft, application: appDraft };

/** A different, valid value for each draft key (as a patch over the record's draft). */
const CHANGE: Record<keyof Draft, (d: Draft) => Partial<Draft>> = {
  kind: (d) => ({ kind: d.kind === "agent" ? "application" : "agent" }),
  name: () => ({ name: "Renamed desk" }),
  id: () => ({ id: "other-id" }),
  owner: () => ({ owner: "someone.else@example.com" }),
  team: () => ({ team: "another team" }),
  scopes: () => ({ scopes: "region:eu" }),
  riskTier: () => ({ riskTier: "high" }),
  environments: () => ({ environments: ["high"] }),
  issuers: () => ({ issuers: [{ uid: "u1", issuer: "iss-1", subject: "system:serviceaccount:a:b", label: "worker", environment: "" }] }),
  connect: () => ({ connect: "a2a" }),
  framework: () => ({ framework: "crewai" }),
  language: () => ({ language: "typescript" }),
  cardUrl: () => ({ cardUrl: "https://agents.example.com/.well-known/agent-card.json" }),
  useCase: () => ({ useCase: "uc-existing" }),
  useCaseName: () => ({ useCaseName: "Another use case" }),
  autonomy: () => ({ autonomy: "act" }),
  ceiling: () => ({ ceiling: "confidential" }),
  gates: () => ({ gates: [{ uid: "g1", name: "Refund", approver_role: "finance", threshold: "any refund", timeout: "30", on_timeout: "stop", escalate_to: "" }] }),
  models: (d) => ({ models: [...d.models].reverse() }),
  fallbacks: () => ({ fallbacks: [] }),
  grants: () => ({ grants: ["finding.record"] }),
  gateAt: () => ({ gateAt: "read" }),
  systemPrompt: () => ({ systemPrompt: "Answer from the handbook." }),
  answers: () => ({ answers: "blocks" }),
  stores: (d) => ({ stores: d.stores.length ? [...d.stores, "handbook-2"] : ["handbook"] }),
  preset: () => ({ preset: "quiet" }),
  screeningMode: (d) => ({ screeningMode: d.screeningMode === "monitor" ? "enforce" : "monitor" }),
  rpm: () => ({ rpm: "90" }),
  tokensPerDay: () => ({ tokensPerDay: "100000" }),
  costPerDay: () => ({ costPerDay: "9" }),
  budget: () => ({ budget: "75" }),
  budgetPeriod: () => ({ budgetPeriod: "month" }),
  runSteps: () => ({ runSteps: "40" }),
  runSeconds: () => ({ runSeconds: "600" }),
  runCost: () => ({ runCost: "2" }),
  runAction: (d) => ({ runSteps: d.runSteps || "40", runAction: "stop" }),
};

/** Where each kept key's control would be drawn, and how it is found in that step's markup (an id or an aria-label). */
const WHERE: Partial<Record<keyof Draft, { step: ComponentType<StepProps>; find: string }>> = {
  kind: { step: WhatStep, find: 'role="radio"' },
  name: { step: IdentityStep, find: 'id="ob-name"' },
  id: { step: IdentityStep, find: 'id="ob-id"' },
  owner: { step: IdentityStep, find: 'id="ob-owner"' },
  team: { step: IdentityStep, find: 'id="ob-team"' },
  // The scopes are a picker over the scope tree (a named group); typed only where the tree cannot be read.
  scopes: { step: IdentityStep, find: 'aria-label="Scopes"' },
  riskTier: { step: IdentityStep, find: 'aria-label="Risk tier"' },
  environments: { step: IdentityStep, find: "environment" },
  issuers: { step: IdentityStep, find: "ob-iss" },
  connect: { step: IdentityStep, find: 'aria-label="Connects through"' },
  framework: { step: IdentityStep, find: 'aria-label="Framework"' },
  language: { step: IdentityStep, find: 'aria-label="SDK language"' },
  cardUrl: { step: IdentityStep, find: 'id="ob-card"' },
  useCase: { step: UseCaseStep, find: 'aria-label="Use case"' },
  useCaseName: { step: UseCaseStep, find: 'id="ob-uc"' },
  autonomy: { step: UseCaseStep, find: 'aria-label="How much it may do on its own"' },
  gates: { step: UseCaseStep, find: "Approver role" },
};

const CHOICES = {
  models: { value: [{ id: "big", label: "Big", price_in: 1, price_out: 2, cleared_for: ["confidential"] }, { id: "small", label: "Small", price_in: 1, price_out: 1, cleared_for: ["confidential"] }], error: "" },
  useCases: { value: [{ id: "uc-existing", name: "Existing", state: "approved", data_classes: ["internal"], autonomy: "assist" }], error: "" },
  tools: { value: [], error: "" },
  presets: { value: PRESETS, error: "" },
  stores: { value: ["handbook", "handbook-2"], error: "" },
  appApproval: { value: "record", error: "" },
  bundle: { served: true, reason: "", join: "" },
  issuers: { value: [{ id: "iss-1", label: "Cluster" }], error: "" },
  appGateAt: { taken: true, reason: "" },
} as unknown as Choices;

const render = (step: ComponentType<StepProps>, draft: Draft, editing: boolean) => renderToStaticMarkup(createElement(step, { draft, set: () => {}, choices: CHOICES, tried: false, editing }));

/** The controls whose opening tag (or, for a field drawn as a group, the markup around it) names `find`: on, off, or none drawn. */
function state(markup: string, find: string): "on" | "off" | "absent" {
  const hit = controls(markup).filter((c) => c.tag.includes(find));
  if (hit.length) return hit.every((c) => c.off) ? "off" : "on";
  return markup.includes(find) ? "on" : "absent";
}

describe("edit and resubmit sends what the wizard offers (W3-onboarding-V1-01)", () => {
  for (const kind of ["agent", "application"] as Kind[]) {
    for (const key of EDIT_FIELDS[kind].sent) {
      it(`${kind}: a change to ${key} reaches the PATCH body`, () => {
        const d = DRAFT[kind]();
        const before = resubmitBody(d, PRESETS);
        const after = resubmitBody({ ...d, ...CHANGE[key](d) }, PRESETS);
        expect(after, `${key} was changed but the body is the same`).not.toEqual(before);
      });
    }
    for (const key of EDIT_FIELDS[kind].kept) {
      it(`${kind}: ${key} is kept as registered: never sent, and its control is locked or not drawn while editing`, () => {
        const d = DRAFT[kind]();
        // The id names the record the PATCH changes (and is locked); every other kept field is left out of the body.
        if (key !== "kind" && key !== "id") expect(resubmitBody({ ...d, ...CHANGE[key](d) }, PRESETS)).toEqual(resubmitBody(d, PRESETS));
        const where = WHERE[key];
        expect(where, `no control is listed for ${key}`).toBeDefined();
        // With the field set (a card address shows for A2A only), its control is drawn and usable outside an edit, so the
        // probe finds what it claims; while editing it is locked or not drawn.
        const set = { ...CHANGE[key](d), ...(key === "cardUrl" ? { connect: "a2a" as const } : {}) };
        const shown = state(render(where!.step, { ...emptyDraft(kind, OWNER), name: d.name, id: d.id, ...set }, false), where!.find);
        expect(state(render(where!.step, { ...d, ...set }, true), where!.find), `${key} is editable while editing`).not.toBe("on");
        // An application has no team or connection fields, and its id is never typed (the service gives it).
        if (kind === "agent" || !["id", "team", "connect", "framework", "language", "cardUrl"].includes(key)) expect(shown, `${key}'s probe found nothing outside an edit`).toBe("on");
      });
    }
    it(`${kind}: every draft key is sent, kept, or not shown for the kind, and no key is in both lists`, () => {
      const { sent, kept } = EDIT_FIELDS[kind];
      expect(sent.filter((k) => kept.includes(k))).toEqual([]);
      const all = Object.keys(emptyDraft(kind)) as (keyof Draft)[];
      expect([...sent, ...kept].filter((k) => !all.includes(k))).toEqual([]);
    });
  }
});

describe("the cases verify-1 found dropped (W3-onboarding-V1-01)", () => {
  it("agent monitor to enforce: the body names enforce, so the stored monitor does not stay", () => {
    const d = { ...agentDraft(), screeningMode: "enforce" as const };
    expect(agentDraft().screeningMode).toBe("monitor");
    expect(resubmitBody(d, PRESETS)).toMatchObject({ id: "ticket-triage", screening_mode: "enforce" });
  });

  it("application monitor to enforce, and its threshold write to read, then cleared", () => {
    const d = appDraft();
    expect(d).toMatchObject({ screeningMode: "monitor", gateAt: "write", owner: "desk.owner@example.com", autonomy: "assist" });
    expect(resubmitBody({ ...d, screeningMode: "enforce" }, [])).toMatchObject({ policy: { screening_mode: "enforce", gate_at: "write" } });
    expect(resubmitBody({ ...d, gateAt: "read" }, [])).toMatchObject({ policy: { gate_at: "read" } });
    expect((resubmitBody({ ...d, gateAt: "" }, []).policy as Record<string, unknown>).gate_at).toBeNull();
  });

  it("the last fallback removed is sent as none, and so is a softening taken back to Standard", () => {
    const body = resubmitBody({ ...agentDraft(), fallbacks: [], preset: "" }, PRESETS);
    expect(body.fallbacks).toEqual([]);
    expect(body.screening).toEqual({});
  });

  it("a stored softening is prefilled as the preset it equals, or offered as its own entry and sent back unchanged", () => {
    expect(storedPreset({ injection: "flag" }, PRESETS)).toEqual({ preset: "lenient", extra: null });
    expect(storedPreset({}, PRESETS)).toEqual({ preset: "", extra: null });
    const custom = storedPreset({ injection: "flag", pii: "flag" }, PRESETS);
    expect(custom.preset).toBe(STORED_PRESET);
    expect(custom.extra?.screening).toEqual({ injection: "flag", pii: "flag" });
    const d = { ...agentDraft(), preset: custom.preset };
    expect(resubmitBody(d, [...PRESETS, custom.extra!]).screening).toEqual({ injection: "flag", pii: "flag" });
    // A preset that is not offered any more is refused, never sent as "none".
    expect(() => resubmitBody(d, PRESETS)).toThrow(/not offered/);
  });

  it("the agent's name and identity are not in its body; the application's name is", () => {
    const a = resubmitBody({ ...agentDraft(), name: "Renamed" }, PRESETS);
    for (const k of ["name", "mode", "framework", "language", "card_url", "owner", "team"]) expect(a).not.toHaveProperty(k);
    expect(resubmitBody({ ...appDraft(), name: "Renamed desk" }, []).name).toBe("Renamed desk");
  });

  it("while editing, the steps draw the one line for what stays, and the application's threshold is offered", () => {
    expect(render(IdentityStep, agentDraft(), true)).toContain(EDIT_KEPT_LINE.replace(/'/g, "&#x27;"));
    expect(render(UseCaseStep, appDraft(), true)).toContain(EDIT_USE_CASE_LINE);
    expect(state(render(UseCaseStep, appDraft(), true), 'aria-label="Most sensitive data it handles"')).toBe("on");
    expect(state(render(ScreeningStep, appDraft(), true), 'aria-label="Application gate at"')).toBe("on");
    // The sent fields stay editable while editing.
    expect(state(render(ModelsStep, agentDraft(), true), 'aria-label="Fall back to Small"')).toBe("on");
    expect(state(render(ToolsStep, agentDraft(), true), 'aria-label="Gate at"')).toBe("on");
    expect(state(render(LimitsStep, agentDraft(), true), 'id="ob-run-steps"')).toBe("on");
  });

  it("an application's class is kept: a chatbot takes no store; a RAG app keeps its last one", () => {
    const chatbot = render(PromptStep, appDraft(), true);
    const boxes = (m: string) => controls(m).filter((c) => c.kind === "button" && /role="checkbox"/.test(c.tag));
    expect(boxes(chatbot)).toHaveLength(2);
    expect(boxes(chatbot).every((c) => c.off)).toBe(true);
    const rag = render(PromptStep, { ...appDraft(), stores: ["handbook"] }, true);
    const [first, second] = boxes(rag);
    expect(first.off).toBe(true);
    expect(second.off).toBe(false);
    expect(boxes(render(PromptStep, appDraft(), false)).every((c) => !c.off)).toBe(true);
  });

  it("the review shows the record's name and id and the two lines, not placement defaults it would not send", () => {
    const out = renderToStaticMarkup(createElement(Review, { draft: agentDraft(), choices: CHOICES, clientKey: "k", onEdit: () => {}, canSubmit: true, editing: true }));
    expect(out).toContain("ticket-triage");
    expect(out).toContain(EDIT_USE_CASE_LINE);
    for (const k of ["Risk tier", "Environments", "Worker identities", "Scopes", "Autonomy"]) expect(out).not.toContain(`>${k}<`);
  });
});
