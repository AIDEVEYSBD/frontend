import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ledgerCheckOf, ledgerLine, ledgerTitle, rowVerdict } from "@/lib/record-check";
import { holdNames } from "@/lib/names";
import { nameOfRow } from "@/lib/api/names";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("agent=ext-1"), usePathname: () => "/ledger", useRouter: () => ({ push: () => {}, replace: () => {} }) }));
const { LedgerWalk } = await import("@/components/chain");
const { AgentPick, agentOptions } = await import("@/components/access/agent-pick");

/** verify-evidence-2.md F3 and F4 on screen: a record known to be short never reads "No break found", and the page names the agent it checks. */

const trail = { valid: true, rows: 40, broken_at: null, reason: null, head: "h", limits: [], scope: "", verdict: "no_break", missing: null };
const ledger = (o: object) => ledgerCheckOf({ valid: true, runs: 8, total: 8, not_checked: 0, truncated: false, counts: { ok: 8, broken: 0 }, breaks: [], walk: [], audit: trail, verdict: "no_break", ...o });
const names = [
  nameOfRow({ id: "ext-1", name: "ext-1", label: "ext-1", kind: "agent", state: "live" }),
  nameOfRow({ id: "triage.2", name: "triage", label: "triage (retired 18 Dec)", kind: "agent", state: "retired" }),
  nameOfRow({ id: "app-1", name: "Letters", label: "Letters", kind: "application", state: "live" }),
];
afterEach(() => holdNames([]));

describe("rows missing from the audit trail", () => {
  it.each([[0, "The audit trail is empty, though Saros has been in use."], [3, "The audit trail starts after Saros was in use: its first rows are missing."]])("%i rows left: the whole check is incomplete and says why", (rows, line) => {
    const l = ledger({ valid: false, verdict: "incomplete", audit: { ...trail, valid: false, rows, verdict: "incomplete", missing: "rows are gone" } });
    expect([l.verdict, l.trail, ledgerTitle(l)]).toEqual(["incomplete", "incomplete", "Rows of the audit trail are missing"]);
    expect(ledgerLine(l)).toContain(line);
    expect(`${ledgerTitle(l)} ${ledgerLine(l)}`).not.toMatch(/No break found|breaks at row/);
  });
  it("an empty trail beside runs is not called whole even when nothing says why", () => {
    expect(ledger({ audit: { ...trail, rows: 0, verdict: "incomplete" } }).verdict).toBe("incomplete");
  });
});

it("a short run is short in its row, by either sign, and never 'No break found'", () => {
  const row = { seq: 1, run: "r1", agent: "ext-1", state: "running", entries: 4, anchor: "", at: "", chain: "ok", broken_at: null };
  const l = ledger({ walk: [{ ...row, complete: false }] });
  expect(rowVerdict(l, l.walk[0])).toBe("incomplete");
  const html = renderToStaticMarkup(createElement(LedgerWalk, { ledger: l }));
  expect(html).toContain("Record incomplete");
  expect(html).not.toContain("No break found");
  const whole = ledger({ walk: [{ ...row, complete: true }] });
  expect(rowVerdict(whole, whole.walk[0])).toBe("no_break");
});

describe("the agent being checked", () => {
  it("is named in the banner, an external one included", () => {
    holdNames(names);
    expect(ledgerLine(ledger({ agent: "ext-1" }))).toMatch(/^8 of 8 runs of ext-1 checked/);
    expect(ledgerLine(ledger({ agent: "triage.2" }))).toContain("runs of triage (retired 18 Dec) checked");
    expect(ledgerLine(ledger({ agent: "ext-1", runs: 0, total: 0 }))).toContain("No run of ext-1 was created in this view.");
    expect(ledgerLine(ledger({}))).toMatch(/^8 of 8 runs checked/);
  });
  it("can be picked: those built here, then the external ones, retired ones named as such; no application", () => {
    const held = new Map(names.map((n) => [n.id, n]));
    expect(agentOptions([{ id: "built", name: "Built" }], held, "")).toEqual([
      { value: "built", label: "Built" },
      { value: "ext-1", label: "ext-1" },
      { value: "triage.2", label: "triage (retired 18 Dec)" },
    ]);
  });
  it("is the one the pick shows, before anything is read and when no list holds it", () => {
    const shown = renderToStaticMarkup(createElement(AgentPick, { value: "ext-1", onChange: () => {}, all: "The whole estate" }));
    expect(shown).toContain("ext-1");
    expect(shown).not.toMatch(/>\s*The whole estate\s*</);
    expect(agentOptions([], new Map(), "gone")).toEqual([{ value: "gone", label: "gone" }]);
  });
});
