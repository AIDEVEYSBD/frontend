import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The auditor: view only. Buttons that carry their own permission read this too.
vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Audrey", email: "auditor@example.com", sub: "sso:aud", sso: true, roles: [], groups: [], appRoles: ["auditor"], permissions: ["view"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: (p: string) => session.permissions.includes(p), signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/onboarding" }));

import { bundleBody, emptyDraft, finalDraft, gateAtSupport, issuerProblems, keptOf, keyLine, placementFields, STEP_LABEL, stepProblems, type CatalogueModel, type Draft } from "@/components/onboarding/logic";
import { IdentityStep, LimitsStep, ModelsStep, PromptStep, READ_ONLY_LINE, ScreeningStep, ToolsStep, UseCaseStep, WhatStep, type Choices, type StepProps } from "@/components/onboarding/steps";
import { FOR_SUBMITTERS, Review } from "@/components/onboarding/review";
import { SNIPPET_CLASS } from "@/components/onboarding/wizard";
import { newGate } from "@/components/onboarding/gates";

const MODELS: CatalogueModel[] = [
  { id: "big", label: "Big", cleared_for: ["public", "internal", "confidential"], price_in: 2, price_out: 8, withdrawn: "" },
  { id: "old", label: "Old", cleared_for: ["public", "internal"], price_in: 1, price_out: 1, withdrawn: "withdrawn on 2026-11-30" },
];
const CHOICES: Choices = {
  models: { value: MODELS, error: "" },
  useCases: { value: [{ id: "uc-1", name: "Static analysis", workload: "sast", state: "approved", data_classes: ["internal"], autonomy: "L2" }], error: "" },
  tools: { value: [{ name: "finding.record", server: "builtin", label: "Platform tools", tool: "finding.record", description: "Record a finding.", risk: "write" }], error: "" },
  presets: { value: [{ name: "security_testing", label: "Security testing", screening: { "prompt:platform.override": "flag" } }], error: "" },
  stores: { value: ["policies"], error: "" },
  appApproval: { value: "record", error: "" },
  bundle: { served: true, reason: "", join: "" },
  issuers: { value: [{ id: "wi-cluster", name: "Cluster workloads", issuer: "https://issuer.example.com", subjects: ["system:serviceaccount:t:*"] }], error: "" },
};
const agent = (patch: Partial<Draft> = {}): Draft => ({
  ...emptyDraft("agent", "owner@example.com"),
  name: "Ticket Triage",
  useCaseName: "Triage",
  autonomy: "L2",
  models: ["big"],
  gates: [{ ...newGate(), name: "release", approver_role: "lead" }],
  issuers: [{ uid: "i1", issuer: "wi-cluster", subject: "spiffe://cluster/ns/t/sa/w", label: "worker", environment: "" }],
  ...patch,
});
const app = (patch: Partial<Draft> = {}): Draft => agent({ kind: "application", systemPrompt: "Answer from policy.", ...patch });

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);
/** Every control the markup offers that is not disabled. */
const enabledControls = (markup: string) =>
  [...markup.matchAll(/<(button|input|textarea|select)\b[^>]*>/g)].map((m) => m[0]).filter((t) => !/\sdisabled=""/.test(t) && !/type="hidden"/.test(t));

describe("the bundle the wizard sends", () => {
  it("sends a picked use case by its id, and a new one by its fields (W-onboarding-04)", () => {
    const picked = bundleBody(agent({ useCase: "uc-1" }), [], "wizard-1", true);
    expect(picked.use_case).toEqual({ id: "uc-1" });
    const fresh = bundleBody(agent(), [], "wizard-1", true).use_case as Record<string, unknown>;
    expect(fresh).toMatchObject({ name: "Triage", autonomy: "L2" });
    expect(fresh).not.toHaveProperty("id");
  });

  it("carries an application's policy.gate_at only when it is set, so an old digest is unchanged (W-onboarding-17)", () => {
    expect((bundleBody(app(), [], "k", true).policy as Record<string, unknown>).gate_at).toBeUndefined();
    expect(bundleBody(app({ gateAt: "write" }), [], "k", true).policy).toMatchObject({ gate_at: "write" });
    // Not before the step that asks it.
    expect((bundleBody(app({ gateAt: "write" }), [], "k", true, "models").policy as Record<string, unknown>).gate_at).toBeUndefined();
  });
});

describe("an application's approval threshold follows the service's own answer (W-onboarding-17, W-onboarding-V1-05)", () => {
  // I1 applications/policy.py:212-214, named inside the bundle by workloads/onboarding.py _within.
  const REFUSED = { field: "policy.gate_at", error: "gate_at is not part of an application's policy; a policy holds models, knowledge_stores, data_class, rate_per_minute, budget, system_prompt, answers, screening_mode" };

  it("reads the dry run: refused in the service's words, taken when it names no problem, unknown when an earlier problem hides it", () => {
    expect(gateAtSupport([REFUSED])).toEqual({ taken: false, reason: REFUSED.error });
    expect(gateAtSupport([])).toEqual({ taken: true, reason: "" });
    expect(gateAtSupport([{ field: "limits.budget", error: "budget is a number" }])).toEqual({ taken: true, reason: "" });
    const hidden = gateAtSupport([{ field: "workload.name", error: "name is 1 to 200 characters" }]);
    expect(hidden.taken).toBe(false);
    expect(hidden.reason).toMatch(/could not be checked: name is 1 to 200 characters/);
  });

  it("never sends a kept threshold for an application the service was not seen to take; an agent's stays", () => {
    const kept = app({ gateAt: "write" });
    expect((bundleBody(finalDraft(kept, false), [], "k", true).policy as Record<string, unknown>).gate_at).toBeUndefined();
    expect(bundleBody(finalDraft(kept, true), [], "k", true).policy).toMatchObject({ gate_at: "write" });
    expect(finalDraft(agent({ gateAt: "write" }), false).gateAt).toBe("write");
    expect(finalDraft(app({ useCaseName: "" }), false).useCaseName).toBe("Ticket Triage");
  });

  it("offers the threshold only once the service took it; refused, it shows one line and no control", () => {
    const screening = (appGateAt: Choices["appGateAt"]) => html(createElement(ScreeningStep, { draft: app(), set: () => {}, choices: { ...CHOICES, appGateAt }, tried: false })).replace(/&#x27;/g, "'");
    const refused = screening({ taken: false, reason: REFUSED.error });
    expect(refused).toContain(`No approval threshold for the application is offered: ${REFUSED.error}`);
    expect(refused).not.toContain('aria-label="Application gate at"');
    expect(screening("checking")).toContain("Checking whether the service takes an approval threshold");
    expect(screening("checking")).not.toContain('aria-label="Application gate at"');
    expect(screening(undefined)).not.toMatch(/approval threshold|Application gate at/);
    const taken = screening({ taken: true, reason: "" });
    expect(taken).toContain('aria-label="Application gate at"');
    expect(enabledControls(taken).some((t) => t.includes('aria-label="Application gate at"'))).toBe(true);
  });
});

describe("identity and placement (W-onboarding-10)", () => {
  it("names the step for both halves", () => {
    expect(STEP_LABEL.identity).toBe("Identity and placement");
  });

  it("sends risk tier, environments and worker identities only when set, and refuses a worker without a subject", () => {
    expect(placementFields(emptyDraft("agent"))).toEqual({});
    expect(placementFields(agent({ riskTier: "low", environments: ["low", "high"] }))).toEqual({
      risk_tier: "low",
      allowed_environments: ["low", "high"],
      issuers: [{ issuer_id: "wi-cluster", subject: "spiffe://cluster/ns/t/sa/w", label: "worker" }],
    });
    expect(issuerProblems([{ uid: "a", issuer: "wi-cluster", subject: " ", label: "x", environment: "" }])).not.toEqual([]);
    expect(stepProblems("identity", agent({ issuers: [{ uid: "a", issuer: "wi-cluster", subject: "", label: "x", environment: "" }] }), { models: MODELS, useCases: [] })).not.toEqual([]);
  });

  it("renders the placement section with each worker keyed by its own id", () => {
    const out = html(createElement(IdentityStep, { draft: agent(), set: () => {}, choices: CHOICES, tried: false }));
    for (const s of ["Risk tier", "Allowed environments", "Add a worker", "Remove worker", "spiffe://cluster/ns/t/sa/w", "Worker 1: issuer", "Cluster workloads", "Issued in"]) expect(out).toContain(s);
  });

  it("offers no worker when Access's workload issuers cannot be read or none is registered, and says why in one line (W-onboarding-V1-02)", () => {
    const step = (issuers: Choices["issuers"]) => html(createElement(IdentityStep, { draft: agent({ issuers: [] }), set: () => {}, choices: { ...CHOICES, issuers }, tried: false }));
    const addOff = (out: string) => /<button[^>]*disabled=""[^>]*>Add a worker<\/button>/.test(out);
    expect(addOff(step(CHOICES.issuers))).toBe(false);
    const unread = step({ value: null, error: "you may not read identity (403 from GET /api/authorization-servers)" });
    expect(addOff(unread)).toBe(true);
    expect(unread).toContain("could not be read, so no worker can be named: you may not read identity");
    const none = step({ value: [], error: "" });
    expect(addOff(none)).toBe(true);
    expect(none).toContain("No workload issuer is registered at Access");
  });
});

describe("read only for a person without configure (W-onboarding-03, W-onboarding-19)", () => {
  const steps: [string, FunctionComponent<StepProps>, Draft][] = [
    ["what", WhatStep, agent()],
    ["identity", IdentityStep, agent()],
    ["usecase", UseCaseStep, agent()],
    ["models", ModelsStep, agent()],
    ["tools", ToolsStep, agent()],
    ["prompt", PromptStep, app()],
    ["screening", ScreeningStep, app()],
    ["limits", LimitsStep, agent()],
    // The variants the round-1 verifier found uncovered (W-onboarding-V1-06): each kind on each step that differs by kind,
    // two models (so "Make first" renders), a picked use case, and the application's threshold once offered.
    ["what (application)", WhatStep, app()],
    ["identity (application)", IdentityStep, app()],
    ["usecase (picked)", UseCaseStep, agent({ useCase: "uc-1" })],
    ["models (two)", ModelsStep, agent({ models: ["big", "small"] })],
    ["screening (agent)", ScreeningStep, agent()],
    ["limits (application)", LimitsStep, app()],
  ];
  const sweep: Choices = {
    ...CHOICES,
    models: { value: [...MODELS, { id: "small", label: "Small", cleared_for: ["public", "internal"], price_in: 1, price_out: 2, withdrawn: "" }], error: "" },
    appGateAt: { taken: true, reason: "" },
  };

  for (const [name, Step, d] of steps) {
    it(`the ${name} step renders every control disabled`, () => {
      const out = html(createElement(Step, { draft: d, set: () => {}, choices: sweep, tried: false, readOnly: true }));
      expect(out.length).toBeGreaterThan(0);
      expect(enabledControls(out)).toEqual([]);
    });
  }

  it("the sweep reaches the controls the verifier's mutations removed disabled from: the agent's preset and Make default", () => {
    expect(html(createElement(ScreeningStep, { draft: agent(), set: () => {}, choices: sweep, tried: false, readOnly: true }))).toContain('aria-label="Screening preset"');
    expect(html(createElement(ModelsStep, { draft: agent({ models: ["big", "small"] }), set: () => {}, choices: sweep, tried: false, readOnly: true }))).toContain("Make default");
  });

  it("the same steps are live for a person who may submit (the read-only check is not vacuous)", () => {
    const out = html(createElement(IdentityStep, { draft: agent(), set: () => {}, choices: CHOICES, tried: false }));
    expect(enabledControls(out).length).toBeGreaterThan(3);
    // The kind cards j7 found enabled are buttons (role="radio"), so the matcher sees them.
    const cards = html(createElement(WhatStep, { draft: agent(), set: () => {}, choices: CHOICES, tried: false }));
    expect(enabledControls(cards).filter((t) => /role="radio"/.test(t)).length).toBeGreaterThanOrEqual(2);
  });

  it("Review names why the bundle could not be checked for a submitter, and computes no approvals list (W-onboarding-01)", () => {
    const reason = "what the onboarding bundle takes could not be checked: fetch failed";
    const out = html(createElement(Review, { draft: app(), choices: { ...CHOICES, bundle: { served: false, reason, join: reason } }, clientKey: "k", onEdit: () => {}, canSubmit: true })).replace(/&#x27;/g, "'");
    expect(out).toContain(reason);
    expect(out).not.toMatch(/not needed|asks no approval|Can give it/);
  });

  it("Review asks no dry run for a viewer, says so, and never says an approval is not needed (W-onboarding-01)", () => {
    for (const d of [agent(), app()]) {
      const out = html(createElement(Review, { draft: d, choices: CHOICES, clientKey: "k", onEdit: () => {}, canSubmit: false })).replace(/&#x27;/g, "'");
      expect(out).toContain(FOR_SUBMITTERS);
      expect(out).not.toMatch(/not needed|asks no approval/);
      expect(enabledControls(out)).toEqual([]);
    }
  });

  it("names the read-only line once, for the header", () => {
    expect(READ_ONLY_LINE).toMatch(/configure/);
  });
});

describe("the models step (W-onboarding-81)", () => {
  it("shows a model the service would refuse disabled, with the service's reason", () => {
    const out = html(createElement(ModelsStep, { draft: agent(), set: () => {}, choices: CHOICES, tried: false }));
    expect(out).toContain("refused by the service: withdrawn on 2026-11-30");
    expect(stepProblems("models", agent({ models: ["old"] }), { models: MODELS, useCases: [] }).join(" ")).toMatch(/refuses these models now: .*old/i);
  });
});

describe("the key caption (W-onboarding-42, W-onboarding-53)", () => {
  it("follows the approval for an agent and the deployment's application_approval for an application, unknown said as unknown", () => {
    expect(keyLine("agent", true, null)).toBe("It works now.");
    expect(keyLine("agent", false, "record")).toBe("Its calls are refused until a platform admin approves it. You can test its connection now.");
    expect(keyLine("application", false, "record")).toMatch(/^It works now; its approval is recorded/);
    expect(keyLine("application", false, "enforce")).toBe("Its calls are refused until a platform admin approves it. You can test its connection now.");
    expect(keyLine("application", false, null)).toMatch(/application_approval control, which this service does not list/);
  });
});

describe("the SDK snippet (W-onboarding-38)", () => {
  it("wraps long lines and breaks long tokens inside the card", () => {
    expect(SNIPPET_CLASS).toContain("whitespace-pre-wrap");
    expect(SNIPPET_CLASS).toContain("[overflow-wrap:anywhere]");
    expect(readFileSync(join(process.cwd(), "components/onboarding/wizard.tsx"), "utf8")).toMatch(/className=\{SNIPPET_CLASS\}/);
  });
});

describe("gates keep their own keys (W-onboarding-35)", () => {
  it("gives each new gate a unique id, and a kept draft's gates and workers one when they lack it", () => {
    const a = newGate();
    const b = newGate();
    expect(a.uid).toBeTruthy();
    expect(a.uid).not.toBe(b.uid);
    const kept = keptOf(JSON.stringify({ draft: { ...emptyDraft("agent"), gates: [{ name: "g" }], issuers: [{ subject: "s", label: "" }] }, at: 2, clientKey: "wizard-12345678" }));
    expect(kept?.draft.gates[0].uid).toBeTruthy();
    expect(kept?.draft.issuers[0].uid).toBeTruthy();
    expect(readFileSync(join(process.cwd(), "components/onboarding/gates.tsx"), "utf8")).not.toMatch(/key=\{i\}/);
  });
});
