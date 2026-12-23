import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { citedChain, packMoreOf, type ShownPack } from "@/lib/evidence-pack";
import { VERDICT_META, ledgerCheckOf, ledgerLine, ledgerTitle, readLedgerCheck, runCheckLabel, runCheckLine, runCheckOf } from "@/lib/record-check";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), usePathname: () => "/evidence", useRouter: () => ({ push: () => {} }) }));
const { ChainStatus, LedgerWalk, RunChainView } = await import("@/components/chain");

/** F047, the wording half: an incomplete or unsigned check never says "holds" or "verifies" and is never green. */

const trail = { valid: true, rows: 40, broken_at: null, reason: null, head: "h", limits: [], scope: "", checked_to: "2026-12-23T01:00:00.000Z" };
const ledger = (o: object) => ledgerCheckOf({ valid: true, runs: 3, total: 3, not_checked: 0, truncated: false, counts: { ok: 3, broken: 0 }, breaks: [], walk: [], checked_to: "2026-12-22T10:00:00.000Z", audit: trail, verdict: "no_break", ...o });
const run = (o: object) => runCheckOf({ run: "r1", agent: "a", state: "done", valid: true, chain: "ok", broken_at: null, reason: "", entries: 12, verified: 12, anchor: "abc", complete: true, completeness: { missing: [] }, verdict: "no_break", checked_to: "2026-12-22T10:00:00.000Z", ...o });
const CLAIMS = /\bholds?\b|verif(y|ies|ied)/i;

describe("the check over every run", () => {
  it("says how many of how many, up to when, and that the chain is not signed", () => {
    const l = ledger({});
    expect(ledgerTitle(l)).toBe("No break found");
    expect(ledgerLine(l)).toMatch(/^3 of 3 runs checked, up to .+\. 40 audit rows checked, up to .+; rows deleted from its end would not show\. The chain is not signed with a key\.$/);
  });

  it("cut short: incomplete, with the number left out, even if the answer calls itself valid", () => {
    const l = ledger({ runs: 500, total: 1234, not_checked: 734, truncated: true });
    expect([l.verdict, VERDICT_META[l.verdict].tone]).toEqual(["incomplete", "warn"]);
    expect(ledgerTitle(l)).toContain("incomplete");
    expect(ledgerLine(l)).toContain("500 of 1,234 runs checked");
    expect(ledgerLine(l)).toContain("734 newer runs not checked.");
    // An older service says only that it stopped.
    const older = ledgerCheckOf({ valid: true, runs: 500, truncated: true, counts: { ok: 500, broken: 0 }, breaks: [], walk: [], audit: trail });
    expect(older.verdict).toBe("incomplete");
    expect(ledgerLine(older)).toContain("The rest were not checked.");
  });

  it("an audit trail that was not read makes the check incomplete; a broken one breaks it", () => {
    expect(ledger({ audit: null }).verdict).toBe("incomplete");
    const l = ledger({ valid: false, audit: { ...trail, valid: false, broken_at: 7, reason: "changed" } });
    expect(l.verdict).toBe("broken");
    expect(ledgerLine(l)).toContain("breaks at row 7");
  });

  it("a broken run is counted in the headline", () => {
    expect(ledgerLine(ledger({ valid: false, breaks: [{ seq: 2, run: "r2", broken_at: 3, reason: "x" }], counts: { ok: 2, broken: 1 } }))).toContain("1 run does not check out.");
  });

  it("a run whose record was cut is incomplete here as on its own page, and is named with what is missing", () => {
    const l = ledger({ valid: false, verdict: "incomplete", counts: { ok: 3, broken: 0, incomplete: 1 }, short: [{ seq: 2, run: "r2", count: 1, missing: [{ what: "the run is done and has no closing entry (run.end)", seq: null }] }], walk: [{ seq: 2, run: "r2", agent: "a", state: "done", entries: 6, chain: "ok" }] });
    expect([l.verdict, ledgerTitle(l)]).toEqual(["incomplete", "The record is incomplete"]);
    expect(ledgerLine(l)).toContain("1 run record is incomplete.");
    const html = renderToStaticMarkup(createElement(LedgerWalk, { ledger: l }));
    expect(html).toContain("Record incomplete");
    expect(html).not.toContain("No break found");
  });

  it("the service's own verdict is never improved on", () => {
    expect(ledger({ verdict: "incomplete" }).verdict).toBe("incomplete");
    expect(ledger({ valid: false }).verdict).toBe("incomplete");
    expect(ledger({ verdict: "broken" }).verdict).toBe("broken");
    expect(ledger({ verdict: "no_break", truncated: true, not_checked: 4 }).verdict).toBe("incomplete");
    expect(run({ verdict: "incomplete" }).verdict).toBe("incomplete");
    expect(run({ valid: false }).verdict).toBe("incomplete");
  });

  it("asks for the runs it was told to", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (asked.push(String(u)), new Response(JSON.stringify({ valid: true, runs: 0, audit: trail }), { status: 200, headers: { "content-type": "application/json" } }))));
    expect((await readLedgerCheck({ agent: "a b", limit: 5000 })).verdict).toBe("nothing");
    expect(asked).toEqual(["/api/ledger/verify?agent=a+b&limit=5000"]);
    vi.unstubAllGlobals();
  });
});

describe("one run's check", () => {
  it("a whole record: entries of entries and the time, unsigned", () => {
    expect(runCheckLine(run({}))).toMatch(/^12 of 12 entries checked, up to .+\. The chain is not signed with a key\.$/);
  });

  it("a record short of its closing entry is incomplete and lists what is missing, though every hash agrees", () => {
    const r = run({ complete: false, completeness: { missing: [{ what: "a gate opened and never answered", seq: 4 }] }, verdict: "no_break" });
    expect([r.verdict, runCheckLabel(r)]).toEqual(["incomplete", "Record incomplete"]);
    const html = renderToStaticMarkup(createElement(RunChainView, { reading: r }));
    expect(html).toContain("a gate opened and never answered (entry 4)");
    expect(html).toContain("1 item missing.");
  });

  it("a break is said with its entry", () => {
    expect(runCheckLine(run({ valid: false, chain: "broken", broken_at: 5, verified: 4, reason: "entry 5 is not what was written" }))).toMatch(/^At entry 5: entry 5 is not what was written\. 4 of 12 entries checked/);
  });
});

it("nothing here claims the record holds, and nothing is green", () => {
  const said = [
    ...[ledger({}), ledger({ not_checked: 2, truncated: true }), ledger({ runs: 0, total: 0 })].flatMap((l) => [ledgerTitle(l), ledgerLine(l)]),
    ...[run({}), run({ complete: false })].flatMap((r) => [runCheckLabel(r), runCheckLine(r)]),
    renderToStaticMarkup(createElement(ChainStatus, { verdict: "no_break" })),
    renderToStaticMarkup(createElement(RunChainView, { reading: run({}) })),
    ...(["ok", "no_runs"] as const).flatMap((status) => {
      const c = citedChain({ chain: { status, runs: 2, broken: [] } } as unknown as ShownPack);
      return [c.title, c.line];
    }),
  ];
  for (const s of said) expect(s).not.toMatch(CLAIMS);
  expect(Object.values(VERDICT_META).map((m) => m.tone)).not.toContain("ok");
});

it("a pack citing a run whose record is short says so", () => {
  const more = packMoreOf({ runs: [{ id: "r1", verdict: "incomplete" }, { id: "r2", verdict: "no_break" }] });
  expect(citedChain({ chain: { status: "ok", runs: 2, broken: [] }, more } as unknown as ShownPack)).toMatchObject({ title: "1 cited run is incomplete", tone: "warn" });
});
