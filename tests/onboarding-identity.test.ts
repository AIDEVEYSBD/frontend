import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Lead", email: "lead@example.com", sub: "sso:lead", sso: true, roles: [], groups: [], appRoles: [], permissions: ["view", "configure"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/onboarding" }));

import { bundleBody, emptyDraft, fieldStep, newCaseName, placementFields, problemsAt, stepProblems, type Draft } from "@/components/onboarding/logic";
import { registerOf } from "@/lib/api/onboarding";
import { RecordRows } from "@/components/onboarding/register";
import { GatesEditor, newGate } from "@/components/onboarding/gates";

const agent = (patch: Partial<Draft> = {}): Draft => ({ ...emptyDraft("agent", "owner@example.com"), name: "Ticket Triage", ...patch });

describe("identity and placement (W-onboarding-10)", () => {
  // The placement the producer's own test sends (workloads tests/workloads/test_onboarding.py
  // test_a_bundle_carries_tier_environments_and_issuers): top-level fields, each worker {issuer_id, subject, label, environment}.
  const PLACED = {
    risk_tier: "high",
    allowed_environments: ["high"],
    issuers: [{ issuer_id: "wi-cluster", subject: "system:serviceaccount:wiz:w-0", label: "w-0", environment: "high" }],
  };
  const placed = (patch: Partial<Draft> = {}) =>
    agent({ riskTier: "high", environments: ["high"], issuers: [{ uid: "a", issuer: "wi-cluster", subject: "system:serviceaccount:wiz:w-0", label: "w-0", environment: "high" }], ...patch });

  it("builds risk_tier, allowed_environments and issuers[] at the bundle's top level, as workloads takes them, for an agent and an application", () => {
    for (const d of [placed(), placed({ kind: "application" })]) {
      const sent = bundleBody(d, [], "k", true, "identity");
      expect(sent).toMatchObject(PLACED);
      expect(sent.issuers).toEqual(PLACED.issuers);
      // workloads refuses any of them under workload ("workload.risk_tier is not part of an agent in a bundle").
      for (const k of ["risk_tier", "allowed_environments", "issuers"]) expect(sent.workload, k).not.toHaveProperty(k);
    }
  });

  it("leaves a worker's environment to the service when it is any, and sends its issuer id", () => {
    const sent = bundleBody(agent({ issuers: [{ uid: "a", issuer: "wi-cluster", subject: "spiffe://c/ns/t/sa/w1", label: "", environment: "" }] }), [], "k", true, "identity");
    expect(sent.issuers).toEqual([{ issuer_id: "wi-cluster", subject: "spiffe://c/ns/t/sa/w1", label: "" }]);
  });

  it("passes an empty subject list, and sends nothing of placement when nothing is set", () => {
    expect(stepProblems("identity", agent({ owner: "o" }), { models: [], useCases: [] })).toEqual([]);
    expect(placementFields(agent())).toEqual({});
    const sent = bundleBody(agent(), [], "k", true, "identity");
    for (const k of ["risk_tier", "allowed_environments", "issuers"]) expect(sent, k).not.toHaveProperty(k);
  });

  it("refuses a worker without an issuer or a subject, a subject named twice, and one whose tokens the environments would refuse, before anything is sent", () => {
    const w = (patch: Record<string, string>) => ({ uid: patch.subject ?? "x", issuer: "wi-cluster", subject: "s", label: "", environment: "" as const, ...patch });
    const problems = (d: Draft) => stepProblems("identity", { ...d, owner: "o" }, { models: [], useCases: [] }).join(" ");
    expect(problems(agent({ issuers: [w({ uid: "a" }), w({ uid: "b" })] }))).toMatch(/listed twice/);
    expect(problems(agent({ issuers: [w({ subject: " " })] }))).toMatch(/needs the subject/);
    expect(problems(agent({ issuers: [w({ issuer: "" })] }))).toMatch(/needs the workload issuer/);
    expect(problems(agent({ issuers: [w({ subject: "system:serviceaccount:wiz:*" })] }))).toMatch(/a prefix ending in \* is not a worker/);
    expect(problems(agent({ environments: ["high"], issuers: [w({})] }))).toMatch(/tokens would be refused/);
    expect(problems(placed())).toBe("");
  });

  it("shows each refused placement field in the service's words at the identity step", () => {
    // Field names as workloads names them: register.py risk_tier / allowed_environments, issuers.py checked.
    const problems = [
      { field: "risk_tier", error: "risk_tier is high, low or unset: the replicas (SAROS_PLACEMENT) a workload's calls are served on" },
      { field: "allowed_environments", error: "allowed_environments is a list of high and low (empty: any): the environments a workload token may come from" },
      { field: "issuers[0].issuer_id", error: "issuers[0].issuer_id: there is no workload issuer 'wi-gone' (Access, authorization servers)" },
      { field: "issuers[0].subject", error: "the subject system:serviceaccount:wiz:w-0 is registered to the workload 'placed-agent'" },
      { field: "issuers", error: "issuers is a list of at most 50 worker identities" },
      { field: "policy.models", error: "pick a model" },
    ];
    for (const p of problems.slice(0, 5)) expect(fieldStep("agent", p.field), p.field).toBe("identity");
    expect(problemsAt("agent", "identity", problems)).toEqual(problems.slice(0, 5));
  });

  it("the record renders the tier and environments, and a key's environment as not verified", () => {
    const [row] = registerOf({ workloads: [{ id: "w", kind: "agent", name: "W", state: "approved", risk_tier: "low", allowed_environments: ["low"], key: { prefix: "afatt_x", live: 1 } }] });
    const out = renderToStaticMarkup(createElement(RecordRows, { w: row }));
    expect(out).toContain("low risk · runs in low");
    expect(out).toContain("environment not verified (a key carries none)");
  });
});

describe("parsing the register (W-onboarding-56)", () => {
  it("reads a key's live count as null when the service does not say, never zero", () => {
    const [said, unsaid] = registerOf({ workloads: [{ id: "a", key: { prefix: "p", live: 0 } }, { id: "b", key: { prefix: "q" } }] });
    expect(said.key?.live).toBe(0);
    expect(unsaid.key?.live).toBeNull();
  });
});

describe("the monitor check rides on Next's dry run with the derived use-case name (W-onboarding-29)", () => {
  it("sends the workload's name for a blank use-case name, and has no separate check that would send it blank", () => {
    const d = { ...emptyDraft("application", "o@example.com"), name: "Policy Desk", screeningMode: "monitor" as const };
    const sent = bundleBody({ ...d, useCaseName: newCaseName(d) }, [], "k", true, "screening");
    expect(sent.use_case).toMatchObject({ name: "Policy Desk" });
    expect(sent.policy).toMatchObject({ screening_mode: "monitor" });
    const wizard = readFileSync(join(process.cwd(), "components/onboarding/wizard.tsx"), "utf8");
    expect(wizard).toMatch(/planBundle\(final,/);
    expect(readFileSync(join(process.cwd(), "components/onboarding/steps.tsx"), "utf8")).not.toMatch(/useMonitorRefusal/);
  });
});

describe("the gate editor (W-onboarding-50)", () => {
  it("marks each field a gate still needs when asked to show errors", () => {
    const out = renderToStaticMarkup(createElement(GatesEditor, { gates: [newGate()], onChange: () => {}, showErrors: true }));
    const quiet = renderToStaticMarkup(createElement(GatesEditor, { gates: [newGate()], onChange: () => {} }));
    expect((out.match(/aria-invalid="true"/g) ?? []).length).toBeGreaterThan(0);
    expect((quiet.match(/aria-invalid="true"/g) ?? []).length).toBe(0);
  });
});
