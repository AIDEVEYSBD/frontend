import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cardOf, isUseCaseRow, lastRunOf, cardsOf, type UseCaseCards } from "@/lib/use-case-cards";
import { ApiError } from "@/lib/api/shell";
import type { Resource } from "@/components/shell/resource";

/**
 * The Workloads page (`/use-cases`): one card per use-case workload, read from the workload register's list answer
 * (`GET /api/workloads/register`) and never from ids the console knows. The rows below are shaped as the service's
 * `WorkloadView` (agentfactory/workloads/register.py `view`), seeded as migration 0160 seeds the product's use cases.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/use-cases",
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ prefetch: () => {}, push: () => {}, replace: () => {} }),
}));

/** A declared row as 0160 seeds it: no key, no approval, no owner, state "approved" by the trigger. */
const declared = (id: string, name: string, line: string, extra: Record<string, unknown> = {}) => ({
  id, kind: "declared", name, line, capabilities: [], state: "approved", owner: null, team: "", scopes: [], approval: null, blocked: null, retired: null,
  console_url: "", runner: "", position: 0, key: null, use_case: null, last_run: null, ...extra,
});

/** An agent attached under a use case's own id: the trigger made the row an agent and it kept its line and console. */
const attached = {
  id: "sast", kind: "agent", name: "SAST agent", line: "Find and validate vulnerabilities in a code snapshot", capabilities: ["runs", "journal", "broker", "gateway"],
  state: "approved", owner: { sub: "s-1", email: "asha@example.com", name: "Asha Rao" }, team: "appsec", scopes: [],
  approval: { state: "approved", digest: "sha256:aa", by: { name: "Bo Admin" }, at: "2026-12-04T10:00:00Z", basis: "one_person", proposed_by: [] },
  blocked: null, retired: null, console_url: "https://sast.example.com/", runner: "", position: 0, key: { prefix: "afatt_ab", live: 1 },
  use_case: { id: "uc-1", name: "Static code analysis", state: "approved", workload: "sast", binding: null },
  last_run: { id: "r-77", at: "2026-12-17T09:30:00Z", state: "completed" },
};

/** What is on the register beside the use cases: a chatbot, and an agent onboarded with no console address or runner. */
const chatbot = { id: "app-1", kind: "application", name: "HR helper", line: "", state: "approved", console_url: "", runner: "", approval: { state: "approved" }, last_run: null };
const plainAgent = { id: "triage-bot", kind: "agent", name: "Triage bot", line: "", state: "approved", console_url: "", runner: "", approval: { state: "approved" }, last_run: null };

const register = (rows: unknown[], extra: Record<string, unknown> = {}) => ({ workloads: rows, count: rows.length, scoped: false, ...extra });

describe("which register rows are use cases", () => {
  it("declared rows, and rows with their own console, runner or line; never a chatbot or agent with none, never a retired row", () => {
    expect(isUseCaseRow(declared("pentest", "Penetration testing", ""))).toBe(true);
    expect(isUseCaseRow(attached)).toBe(true);
    // Attached under its own id before any console address is registered: the seeded line keeps it a use case.
    expect(isUseCaseRow({ ...attached, console_url: "" })).toBe(true);
    expect(isUseCaseRow({ ...plainAgent, runner: "hunt-agent" })).toBe(true);
    expect(isUseCaseRow(chatbot)).toBe(false);
    expect(isUseCaseRow(plainAgent)).toBe(false);
    expect(isUseCaseRow(declared("old", "Old", "", { retired: { at: "2026-12-01T00:00:00Z" } }))).toBe(false);
  });

  it("keeps the register's order and drops what is not a use case", () => {
    const { cards, onRegister } = cardsOf(
      register([attached, declared("pentest", "Penetration testing", "Test agreed targets"), chatbot, declared("firewall", "Firewall rule review", "Review rules"), plainAgent, declared("threat_hunt", "Threat hunting", "Investigate telemetry")]),
    );
    expect(cards.map((c) => c.id)).toEqual(["sast", "pentest", "firewall", "threat_hunt"]);
    expect(onRegister).toBe(6);
  });
});

describe("one card", () => {
  it("an attached, approved use case with a run is live, with its name, line, owner, console and record", () => {
    const c = cardOf(attached, [attached]);
    expect(c).toMatchObject({ name: "SAST agent", line: "Find and validate vulnerabilities in a code snapshot", owner: "Asha Rao", stage: "live", next: "", blocked: "", record: "/workloads/sast" });
    expect(c.console).toEqual({ kind: "link", href: "https://sast.example.com/", host: "sast.example.com" });
    expect(c.lastRun).toEqual({ kind: "run", id: "r-77", at: "2026-12-17T09:30:00Z", state: "completed" });
  });

  it("a declared row as seeded is registered only: no owner, no console, no use case, never 'approved' from its own state", () => {
    const c = cardOf(declared("firewall", "Firewall rule review", "Review rules"), []);
    expect(c).toMatchObject({ stage: "registered", owner: "", next: "No use case names it yet. Waiting for its team to attach its agent.", lastRun: { kind: "none" } });
    expect(c.console).toEqual({ kind: "none" });
  });

  it("walks the stages from what the register says", () => {
    const uc = (state: string, binding: string | null = null) => ({ id: "uc-2", name: "Threat hunting", state, workload: "threat_hunt", binding });
    const hunt = (extra: Record<string, unknown>) => declared("threat_hunt", "Threat hunting", "", extra);
    expect(cardOf(hunt({ use_case: uc("draft") }), [])).toMatchObject({ stage: "registered", next: "Its use case Threat hunting is a draft. Waiting for its team to attach its agent." });
    expect(cardOf(hunt({ use_case: uc("awaiting_approval") }), [])).toMatchObject({ stage: "registered", next: "Its use case Threat hunting waits for approval. Waiting for its team to attach its agent." });
    expect(cardOf(hunt({ use_case: uc("approved", "awaiting_approval") }), [])).toMatchObject({ stage: "registered", next: "Its link to use case Threat hunting waits for approval. Waiting for its team to attach its agent." });
    expect(cardOf(hunt({ use_case: uc("approved") }), [])).toMatchObject({ stage: "approved", next: "Waiting for its team to attach its agent." });

    // Run by an agent its runner names: set up once that agent is approved with a working key, live once a run is on record.
    const runner = { ...plainAgent, id: "hunt-agent", approval: { state: "awaiting" }, key: { prefix: "afatt_x", live: 1 } };
    const named = hunt({ use_case: uc("approved"), runner: "hunt-agent" });
    expect(cardOf(named, [named])).toMatchObject({ stage: "approved", next: "Its agent hunt-agent is not on the register.", runner: "hunt-agent" });
    expect(cardOf(named, [named], true)).toMatchObject({ stage: "approved", next: "Its agent hunt-agent is not among the workloads you may see." });
    expect(cardOf(named, [named, runner])).toMatchObject({ stage: "approved", next: "Its agent waits for approval." });
    const ready = { ...runner, approval: { state: "approved" } };
    expect(cardOf(named, [named, { ...ready, key: { prefix: "afatt_x", live: 0 } }])).toMatchObject({ stage: "approved", next: "Its agent has no working key." });
    expect(cardOf(named, [named, ready])).toMatchObject({ stage: "set_up", next: "It has not run yet." });
    const ran = hunt({ use_case: uc("approved"), runner: "hunt-agent", last_run: { id: "r-1", at: "2026-12-18T01:00:00Z", state: "failed" } });
    expect(cardOf(ran, [ran, ready])).toMatchObject({ stage: "live", next: "" });

    // Blocked is said as blocked, its own or its agent's.
    expect(cardOf({ ...attached, blocked: { reason: "leaked key", by: "x", at: "" } }, []).blocked).toBe("leaked key");
    expect(cardOf(named, [named, { ...ready, blocked: { reason: "paused by the SOC" } }]).blocked).toBe("its agent hunt-agent is blocked: paused by the SOC");
  });

  it("an approved agent that ran but that no use case names stays registered: no use case governs its runs", () => {
    const c = cardOf({ ...attached, use_case: null }, []);
    expect(c).toMatchObject({ stage: "registered", next: "No use case names it yet.", lastRun: { kind: "run", id: "r-77" } });
  });

  it("a console address that is not http(s) is not linked", () => {
    expect(cardOf({ ...attached, console_url: "javascript:alert(1)" }, []).console).toMatchObject({ kind: "refused" });
  });
});

describe("failed reads are said, never shown as empty", () => {
  it("a last run the answer does not carry is unknown, not 'no run'; the card says it could not be read", async () => {
    const noField: Record<string, unknown> = Object.fromEntries(Object.entries(attached).filter(([k]) => k !== "last_run"));
    expect(lastRunOf(noField)).toEqual({ kind: "unknown" });
    expect(lastRunOf({ last_run: null })).toEqual({ kind: "none" });
    expect(lastRunOf({ last_run: { at: "x" } })).toEqual({ kind: "unknown" });
    const c = cardOf(noField, []);
    expect(c).toMatchObject({ stage: "set_up", next: "Its last run is not in the register's answer." });
    const { UseCaseCardView } = await import("@/components/use-case-workloads");
    const html = renderToStaticMarkup(createElement(UseCaseCardView, { c }));
    expect(html).toContain("Could not be read");
    expect(html).not.toContain("No run yet");
  });

  it("an answer that is not a list of workloads is thrown, so the page shows the failure", () => {
    expect(() => cardsOf({})).toThrow("without a list of workloads");
    expect(() => cardsOf(null)).toThrow();
  });

  const resource = (over: Partial<Resource<UseCaseCards>>): Resource<UseCaseCards> => ({ status: "ready", data: undefined, error: null, refreshing: false, scoped: null, retryAt: null, reload: () => {}, ...over });
  const body = async (r: Resource<UseCaseCards>) => renderToStaticMarkup(createElement((await import("@/components/use-case-workloads")).UseCaseWorkloadsBody, { r }));

  it("a refused or failed register read is an error naming the register, never 'no workloads'", async () => {
    const refused = new ApiError({ status: 403, method: "GET", path: "/api/workloads/register", text: "Forbidden: needs view", unavailable: false });
    const html = await body(resource({ status: "error", error: refused }));
    expect(html).toContain("The workload register could not be read: Forbidden: needs view");
    expect(html).toContain('role="alert"');
    expect(html).not.toMatch(/holds nothing|No workload on the register/);
    const down = new ApiError({ status: 501, method: "GET", path: "/api/workloads/register", text: "not served", unavailable: true });
    expect(await body(resource({ status: "unavailable", error: down }))).toContain("not available on this service yet");
  });

  it("an empty answer says so plainly; a scoped one says none you can see", async () => {
    expect(await body(resource({ data: cardsOf(register([])) }))).toContain("The workload register holds nothing yet.");
    expect(await body(resource({ data: cardsOf(register([chatbot])) }))).toContain("No workload on the register is a use case yet.");
    expect(await body(resource({ data: cardsOf(register([], { scoped: true })), scoped: true }))).toContain("None you can see.");
  });
});

describe("the cards as drawn", () => {
  it("a card with no console address says so in place of the button; one with an address opens it in a new tab", async () => {
    const { UseCaseCardView } = await import("@/components/use-case-workloads");
    const none = renderToStaticMarkup(createElement(UseCaseCardView, { c: cardOf(declared("pentest", "Penetration testing", "Test agreed targets"), []) }));
    expect(none).toContain("No console address registered yet");
    expect(none).not.toContain("Open its console");
    expect(none).toContain("No owner named on the register");
    expect(none).toContain("No run yet");
    expect(none).toContain('href="/workloads/pentest"');

    // Attached under its own id with no console address yet: a card all the same, saying so.
    const { cards } = cardsOf(register([{ ...attached, console_url: "" }, plainAgent]));
    expect(cards.map((c) => c.id)).toEqual(["sast"]);
    const noAddress = renderToStaticMarkup(createElement(UseCaseCardView, { c: cards[0] }));
    expect(noAddress).toContain("No console address registered yet");
    expect(noAddress).not.toContain("Open its console");

    const live = renderToStaticMarkup(createElement(UseCaseCardView, { c: cardOf(attached, [attached]) }));
    expect(live).toMatch(/<a [^>]*href="https:\/\/sast\.example\.com\/"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);
    expect(live).toContain("Open its console ↗");
    expect(live).toContain('href="/runs?id=r-77"');
    expect(live).toContain("Asha Rao");
    // The chip, not the stage list beneath it (which names every stage on every card).
    expect(live).toMatch(/class="ar-chip" data-tone="ok">Live</);
    expect(none).toMatch(/class="ar-chip">Registered</);
  });
});
