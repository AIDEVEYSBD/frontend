import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// W3-onboarding-A-02 (RW-81): after "Request changes" the status page offers "Edit and resubmit"; the wizard opens
// prefilled from the register's own record and sends the existing PATCH, whose new digest is the one approved.
vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Lead", email: "lead@example.com", sub: "sso:lead", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/onboarding" }));

import { bundleOf, inboxReadings } from "@/lib/api/onboarding";
import { bundleView, StatusScreen } from "@/components/onboarding/status";
import { draftFromApplication, draftFromList, editHref, resubmit, resubmitBody } from "@/components/onboarding/resubmit";

/** One agent of GET /api/attached as the register writes it (backend attached/register.py `_view`), awaiting approval. */
const AGENT = {
  id: "ticket-triage", name: "Ticket Triage", mode: "sdk", framework: "langgraph", language: "python", owner: "ops", card_url: "",
  key_prefix: "afk_1234", grants: ["finding.record", "case-desk.lookup"], gate_at: "write", model: "big", models: ["big", "small"], fallbacks: ["small"],
  limits: { requests_per_minute: 60, cost_per_day_usd: 5 }, screening: {}, screening_mode: "enforce", data_class: "internal",
  policy_digest: "sha256:old", approval: { state: "awaiting", digest: "sha256:old", proposed_by: ["lead@example.com"] },
};
const APP = { id: "app-1", name: "Policy desk", class: "chatbot", policy: { models: ["big"], data_class: "internal", rate_per_minute: 30, budget: { amount_usd: 50, period: "week" }, system_prompt: "Answer from policy.", screening_mode: "monitor" } };

afterEach(() => vi.unstubAllGlobals());

describe("edit and resubmit (W3-onboarding-A-02)", () => {
  it("prefills the draft from the register's record", () => {
    const d = draftFromList("agent", { agents: [AGENT] }, "ticket-triage", "lead@example.com")!;
    expect(d).toMatchObject({ kind: "agent", id: "ticket-triage", name: "Ticket Triage", team: "ops", connect: "sdk", models: ["big", "small"], fallbacks: ["small"], grants: ["finding.record", "case-desk.lookup"], gateAt: "write", rpm: "60", costPerDay: "5", ceiling: "internal" });
    expect(draftFromList("agent", { agents: [AGENT] }, "gone", "lead@example.com")).toBeNull();
    const a = draftFromApplication(APP, "lead@example.com");
    expect(a).toMatchObject({ kind: "application", id: "app-1", models: ["big"], rpm: "30", budget: "50", budgetPeriod: "week", systemPrompt: "Answer from policy.", screeningMode: "monitor" });
  });

  it("sends the reviewed fields through the existing PATCH, and the answer's new digest is the one shown", async () => {
    const read = draftFromList("agent", { agents: [AGENT] }, "ticket-triage", "lead@example.com")!;
    const d = { ...read, grants: ["finding.record"] };
    const body = resubmitBody(d, [], [], read);
    expect(body).toMatchObject({ id: "ticket-triage", grants: ["finding.record"], gate_at: "write" });
    // An untouched allow-list and untouched limits are left out, so the door keeps them as stored (W3-onboarding-V3-02).
    expect(body).not.toHaveProperty("models");
    expect(body).not.toHaveProperty("limits");
    expect(resubmitBody({ ...d, rpm: "90" }, [], [], read)).toMatchObject({ limits: { requests_per_minute: 90, cost_per_day_usd: 5 } });
    for (const k of ["name", "mode", "framework", "language", "card_url", "owner"]) expect(body).not.toHaveProperty(k);
    const sent: { method: string; url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ method: String(init?.method), url: String(input), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ agent: { ...AGENT, grants: ["finding.record"], policy_digest: "sha256:new" } }), { status: 200, headers: { "content-type": "application/json", "x-request-id": "r" } });
    }));
    expect(await resubmit(d, [], { base: read, kept: [], useCase: null, useCaseClasses: [], workloadWaiting: true })).toEqual({ digest: "sha256:new", approval: expect.any(String), useCase: "none", useCaseError: "" });
    expect(sent).toHaveLength(1);
    expect(sent[0].method).toBe("PATCH");
    expect(sent[0].url).toMatch(/\/api\/attached$/);
    expect(sent[0].body).toEqual(body);
    const app = resubmitBody(draftFromApplication(APP, "lead@example.com"), []);
    expect(app).toMatchObject({ id: "app-1", name: "Policy desk", policy: { models: ["big"], budget: { amount_usd: 50, period: "week" }, screening_mode: "monitor" } });
  });

  it("the status page offers Edit and resubmit only once changes were asked, linking the wizard to the record", () => {
    const b = bundleOf({ bundle_id: "ob-1", workload_id: "app-1", use_case_id: null, proposed_by: { email: "lead@example.com", kind: "person" }, created_at: "2026-12-10T10:00:00Z", state: "awaiting_approval", workload_state: "proposed", key_prefix: "afapp_1", steps: [{ step: "workload_approval", what: "approve the application", permission: "configure", second_person: true, not: ["lead@example.com"], eligible: ["second@example.com"], blocked_by: "", state: "awaiting", address: "POST /api/workloads/register/app-1/approve", body: { digest: "sha256:abc" } }] });
    const view = bundleView("application", b, "lead@example.com", {});
    const screen = (readings: ReturnType<typeof inboxReadings>) => renderToStaticMarkup(createElement(StatusScreen, { kind: "application", id: "app-1", view, error: "", notFound: "", readings, inboxError: "", appApproval: "record", reload: () => {} }));
    const asked = inboxReadings({ items: [{ kind: "workload", id: "app-1", can_answer: false, decisions: [], changes_requested: [{ by: { name: "Second" }, at: "2026-12-10T12:30:00Z", note: "name the owner" }] }] }, [{ kind: "workload", id: "app-1" }]);
    const out = screen(asked);
    expect(out).toContain("Edit and resubmit");
    expect(out).toContain(`href="${editHref("application", "app-1").replace(/&/g, "&amp;")}"`);
    const quiet = inboxReadings({ items: [{ kind: "workload", id: "app-1", can_answer: true, decisions: ["approve"], changes_requested: [] }] }, [{ kind: "workload", id: "app-1" }]);
    expect(screen(quiet)).not.toContain("Edit and resubmit");
  });
});

import { stepProblems, stepsOf } from "@/components/onboarding/logic";
import { EDIT_PLAN, Review } from "@/components/onboarding/review";
import type { Choices } from "@/components/onboarding/steps";

describe("a prefilled draft can be resubmitted (W3-onboarding-A-02)", () => {
  it("every step the edit asks (all but the use case, which it does not resubmit) holds no problem, for both kinds", () => {
    const ctx = {} as Parameters<typeof stepProblems>[2];
    const agent = draftFromList("agent", { agents: [AGENT] }, "ticket-triage", "lead@example.com")!;
    const app = draftFromApplication(APP, "lead@example.com");
    for (const d of [agent, app]) {
      const asked = stepsOf(d.kind).slice(0, -1).filter((s) => s !== "usecase");
      expect(asked.flatMap((s) => stepProblems(s, d, ctx)), d.kind).toEqual([]);
    }
  });

  it("Review in edit mode asks the service for no bundle dry run and says what resubmitting does", () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => (fetched.push(String(input)), new Response("{}", { status: 200 }))));
    const d = draftFromApplication(APP, "lead@example.com");
    const choices = { bundle: { served: true, reason: "", join: "" }, presets: { value: [], error: "" } } as unknown as Choices;
    const out = renderToStaticMarkup(createElement(Review, { draft: d, choices, clientKey: "k", onEdit: () => {}, canSubmit: true, editing: true }));
    expect(out).toContain(EDIT_PLAN);
    expect(out).not.toContain("check of this submission failed");
    expect(fetched).toEqual([]);
  });
});
