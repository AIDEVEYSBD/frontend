import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PastRun, PastRuns, Sightings } from "@/components/outcomes/history/contract";
import type { ResultRow } from "@/lib/api/results-view";

vi.mock("next/navigation", () => ({ usePathname: () => "/outcomes", useSearchParams: () => new URLSearchParams(), useRouter: () => ({ prefetch() {}, push() {}, replace() {} }) }));

import { aboutTexts, changeWords, emptyRuns, foundText, severities, sightings, SIGHTED, sightedText, sumText } from "@/components/outcomes/history/words";
import { pastPath } from "@/components/outcomes/history/contract";
import { RunList } from "@/components/outcomes/history/run-list";
import { FindingRuns } from "@/components/outcomes/history/finding";
import { stamp } from "@/lib/when";
import { FindingList } from "@/components/outcomes/history/finding-list";
import { Notes } from "@/components/outcomes/history";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const run = (id: string, at: string, more: Partial<PastRun> = {}): PastRun => ({ id, at, started: at, ended: at, seconds: 90, state: "finished", waiting: false, started_by: { kind: "person", name: "Ana Example", email: "", basis: "verified", note: "" }, findings: 14, documents: null, findings_sent: { state: "sent", said: null }, by_severity: { high: 9, critical: 2, low: 3 }, changes: null, ...more });
const against = { id: "r1", at: "2026-12-20T14:30:00Z" };
const open = { filtered: false, hidden: false };
const page = (more: Partial<PastRuns> = {}): PastRuns => ({ runs: [], total: 0, next: null, findings: null, first: null, last: null, ...more });

describe("what changed from run to run", () => {
  it("says new, still there and not seen this time, and leaves a zero out", () => {
    const w = changeWords(run("r2", "2026-12-23T14:30:00Z", { changes: { against, new: 3, still: 11, not_seen: 0, said_fixed: null } }), open);
    expect(w.pieces).toEqual([{ kind: "new", n: 3 }, { kind: "still", n: 11 }]);
    expect(w.note).toBe("");
  });

  it("a run that didn't finish proves nothing gone: not checked, never not seen", () => {
    for (const state of ["failed", "stopped"] as const) {
      const w = changeWords(run("r2", "2026-12-23T14:30:00Z", { state, no_changes: "not_finished", so_far: { against, new: 1, still: 4, not_checked: 9 } }), open);
      expect(w.pieces.map((p) => p.kind)).toEqual(["new", "still", "not_checked"]);
      expect(w.note).toBe("Didn't finish, so nothing is proven gone");
    }
    expect(changeWords(run("r2", "2026-12-23T14:30:00Z", { state: "failed", no_changes: "not_finished" }), open)).toEqual({ pieces: [], note: "Didn't finish, not compared", against: null });
  });

  it("fixed is only the tool's word", () => {
    const all = (more: Partial<PastRun>) => text(renderToStaticMarkup(createElement(RunList, { runs: [run("r2", "2026-12-23T14:30:00Z", more)], filtered: false, hidden: false, open: null, onOpen() {} })));
    expect(all({ changes: { against, new: 0, still: 1, not_seen: 5, said_fixed: null } })).not.toMatch(/fixed/i);
    expect(all({ changes: { against, new: 0, still: 1, not_seen: 5, said_fixed: 2 } })).toContain("2 marked fixed by the tool");
  });

  it("says when new ones were seen earlier, and when a run wasn't checked to the end", () => {
    expect(changeWords(run("r2", "2026-12-23T14:30:00Z", { changes: { against, new: 3, still: 1, not_seen: 0, back: 1, seen_between: 1 } }), open).note).toBe("2 of the new were seen earlier");
    expect(changeWords(run("r2", "2026-12-23T14:30:00Z", { changes: { against, new: 0, still: 1, not_seen: 4, not_seen_sure: false } }), open).note).toBe("This run wasn't checked to the end");
    expect(changeWords(run("r2", "2026-12-23T14:30:00Z", { changes: { against: { ...against, partial: true }, new: 4, still: 1, not_seen: 0 } }), open).note).toContain("new may be older");
  });

  it("a run that sent only its first findings: nothing is proven gone, and nobody reads that it wasn't checked", () => {
    const capped = { findings: 50, checked: { state: "cap" as const, cap: 50 }, no_changes: "partial", so_far: { against, new: 1, still: 40, not_checked: 9 } };
    expect(changeWords(run("r2", "2026-12-23T14:30:00Z", capped), open).note).toBe("Only the first 50 were sent, so nothing is proven gone");
    const html = text(renderToStaticMarkup(createElement(RunList, { runs: [run("r2", "2026-12-23T14:30:00Z", capped)], filtered: false, hidden: false, open: null, onOpen() {} })));
    expect(html).toContain("9 not among the first 50");
    expect(html).not.toMatch(/not checked/i);
    expect(changeWords(run("r2", "2026-12-23T14:30:00Z", { ...capped, checked: { state: "partial", cap: null } }), open).note).toBe("Not checked to the end, so nothing is proven gone");
    expect(changeWords(run("r2", "2026-12-23T14:30:00Z", { ...capped, checked: { state: "hidden", cap: null } }), open).note).not.toMatch(/checked/);
    expect(changeWords(run("r2", "2026-12-23T14:30:00Z", { changes: { against: { ...against, partial: true, first: 50 }, new: 4, still: 1, not_seen: 0 } }), open).note).toBe("Only the first 50 were sent by the run before, so new may be older");
    expect(sightedText({ how: "not_checked", first: 50 })).toBe("Not among the first 50 sent");
    expect(sightedText({ how: "not_checked" })).toBe("Not checked to the end");
  });

  it("says when both runs looked at the same commit, and blames the scanner only where both are whole", () => {
    const note = (more: Partial<PastRun>) => changeWords(run("r2", "2026-12-23T14:30:00Z", more), open).note;
    expect(note({ changes: { against, new: 3, still: 1, not_seen: 2, same_commit: true } })).toBe("Same commit: the scanner's answers differ");
    expect(note({ changes: { against, new: 0, still: 4, not_seen: 0, same_commit: true } })).toBe("Same commit");
    expect(note({ no_changes: "partial", so_far: { against, new: 3, still: 1, not_checked: 2, same_commit: true } })).toBe("Not checked to the end, so nothing is proven gone. Same commit");
    expect(note({ changes: { against, new: 3, still: 1, not_seen: 2 } })).not.toMatch(/commit/);
  });

  it("has words for every reason, and never claims a first run where some are hidden", () => {
    for (const why of ["first", "first_of_this", "other_target", "nothing_sent", "said_nothing", "partial", "part_not_finished", "against_not_finished", "against_said_nothing"])
      expect(changeWords(run("r2", "2026-12-23T14:30:00Z", { no_changes: why }), open).note).not.toBe("Not compared");
    expect(changeWords(run("r2", "2026-12-23T14:30:00Z", { no_changes: "first" }), { filtered: false, hidden: true }).note).toBe("The first finished run you can see");
  });
});

describe("what a run found", () => {
  it("nothing sent is never 0, and 0 only where the tool said 0", () => {
    const none = run("r2", "2026-12-23T14:30:00Z", { findings: null, findings_sent: { state: "none", said: null } });
    expect(foundText(none, false)).toBe("Sent no results");
    expect(foundText({ ...none, findings_sent: { state: "zero", said: 0 } }, false)).toBe("0 findings");
  });

  it("under a filter, none that fits is not the same as nothing sent", () => {
    expect(foundText(run("r2", "2026-12-23T14:30:00Z", { findings: null }), true)).toBe("None that fits");
    expect(foundText(run("r2", "2026-12-23T14:30:00Z", { findings: null, findings_sent: { state: "none", said: null } }), true)).toBe("Sent no results");
  });

  it("lists severities worst first and keeps a word the scale doesn't know", () => {
    expect(severities({ low: 3, urgent: 1, critical: 2, high: 0 }).map((s) => s.sev)).toEqual(["critical", "low", "urgent"]);
    expect(severities(null)).toEqual([]);
  });
});

describe("the list of runs", () => {
  const runs = [run("r3", "2026-12-23T14:30:00Z", { changes: { against, new: 3, still: 11, not_seen: 2 } }), run("r2", "2026-12-22T14:30:00Z", { state: "failed", findings: null, by_severity: null, findings_sent: { state: "none", said: null }, no_changes: "not_finished" }), run("r1", against.at, { no_changes: "first" })];
  const html = renderToStaticMarkup(createElement(RunList, { runs, filtered: false, hidden: false, open: null, onOpen() {} }));

  it("shows each run's time with its zone, how it ended, who started it and what it found", () => {
    expect(text(html)).toContain("23 Dec 2026, 14:30 UTC");
    expect(text(html)).toMatch(/finished .*Ana Example 14 findings 2 critical 9 high 3 low/);
  });

  it("names the run it is compared with where that is not the row below", () => {
    expect(text(html)).toContain("Compared with 20 Dec 2026, 14:30 UTC");
    const plain = renderToStaticMarkup(createElement(RunList, { runs: [runs[0], runs[2]], filtered: false, hidden: false, open: null, onOpen() {} }));
    expect(text(plain)).not.toContain("Compared with");
  });

  it("each count is a button of its own that says what and of which run", () => {
    expect(html).toContain('aria-label="3 new, run of 23 Dec 2026, 14:30 UTC"');
    expect(html).not.toMatch(/<button[^>]*>(?:(?!<\/button>).)*<button/);
  });

  it("says hidden, empty and cut lists apart", () => {
    expect(emptyRuns({ runs_hidden: true }, false).title).toBe("No run you can see");
    expect(emptyRuns({}, false).title).toBe("No runs yet");
    expect(emptyRuns({}, true).title).toBe("No run in this selection");
    expect(sumText(page({ total: 2, runs_hidden: true }), false)).toBe("2 runs you can see · no findings sent yet");
    expect(sumText(page({ total: 38, findings: 212, first: "2026-11-02T08:00:00Z", last: "2026-12-23T14:58:39Z" }), false)).toBe("38 runs · 212 different findings · 02 Nov 2026 to 23 Dec 2026");
  });

  it("notes stand only where they apply", () => {
    expect(renderToStaticMarkup(createElement(Notes, { past: page({ runs }), cut: false }))).toBe("");
    const all = text(renderToStaticMarkup(createElement(Notes, { past: page({ runs: [run("a", against.at, { target: "not_sent" })], runs_hidden: true, outside_runs: 4 }), cut: true })));
    for (const said of ["may be hidden from you", "count only findings that fit", "doesn't say what each run looked at", "4 findings sent outside a run"]) expect(all).toContain(said);
  });
});

describe("one finding over its runs", () => {
  const row: ResultRow = { id: "fnd-1", run: "r3", at: "2026-12-23T14:58:39Z", fields: { title: "SQL injection in search", severity: "critical", "detail.file": "app/search.py", "detail.line_start": 88, summary: "User text reaches the query" }, cut: [], seen: { runs: 6, filings: 6, first: "2026-12-02T08:11:00Z", last: "2026-12-23T14:58:39Z", again: false }, status: null };
  const seen: Sightings = { finding: row, first: row.seen.first, last: row.seen.last, runs_seen: 6, outside_runs: 0, runs: [{ id: "r3", at: "2026-12-23T14:30:00Z", state: "finished", filing: "fnd-1", severity: "critical" }], not_seen_in: [{ id: "r1", at: "2026-12-20T14:30:00Z" }, { id: "r0", at: "2026-12-19T14:30:00Z", sure: false }], not_checked_in: [{ id: "r2", at: "2026-12-22T14:30:00Z" }] };

  it("puts seen, not seen and not checked runs in one order, newest first", () => {
    expect(sightings(seen).map((s) => [s.id, s.how])).toEqual([["r3", "seen"], ["r2", "not_checked"], ["r1", "not_seen"], ["r0", "not_checked"]]);
  });

  it("lists the runs that saw it, didn't see it, or can't say", () => {
    const html = text(renderToStaticMarkup(createElement(FindingRuns, { seen, failed: "", onRetry() {}, onOpenRun() {} })));
    for (const s of sightings(seen).slice(0, 8)) expect(html).toContain(`${stamp(s.at)} ${SIGHTED[s.how]}`);
    expect(html).not.toMatch(/fixed/i);
  });

  it("gives an earlier proof a column of its own, and only when there is one", () => {
    const base = { id: 1, fields: { title: "SQL Injection", severity: "high" }, seen: { first: "2026-12-20T20:35:13Z", last: "2026-12-23T20:35:31Z", runs: 2 } };
    const draw = (row: object) => renderToStaticMarkup(createElement(FindingList, { rows: [row as ResultRow], shape: null, onOpen() {}, onRun() {} }));
    const html = draw({ ...base, proven_on: { run: "r-1", at: "2026-12-23T08:35:22Z" } });
    expect(html).toContain("Proven earlier");
    expect(html).toContain("84px 150px 164px");
    expect(text(html)).toContain("Proven on 23 Dec 2026");
    expect(draw(base)).not.toContain("Proven");
  });

  it("the list has no severity column when the tool sent none", () => {
    const list = (r: ResultRow) => text(renderToStaticMarkup(createElement(FindingList, { rows: [r], shape: null, onOpen() {} })));
    expect(list(row)).toContain("Severity");
    expect(list({ ...row, fields: { title: "Rule 7 is wide" } })).not.toMatch(/Severity|unrated/);
  });
});

describe("why a run isn't compared, in the service's own words", () => {
  it("each has a sentence, and none says gone or fixed", () => {
    const said = (no_changes: string) => changeWords(run("r2", "2026-12-23T14:30:00Z", { no_changes }), open).note;
    for (const why of ["first", "partial", "said_nothing", "nothing_sent", "other_target", "part_not_finished", "part_of_run", "against_not_finished", "against_said_nothing"]) {
      expect(said(why), why).not.toMatch(/^Not compared$|fixed|^$/);
    }
    expect(said("part_of_run")).toBe("Part of another run, compared there");
    expect(said("a word of tomorrow")).toBe("Not compared");
  });
});

describe("which runs are asked for", () => {
  it("one repository, how they ended, the days and the filters, and the same for the file", () => {
    const ask = { tool: "code-scanner", tests: false, state: "failed,stopped", about: "https://git.example.test/a.git", filters: { where: ["severity:is:high", "cwe:is:CWE-89"], q: "sql", from: "2026-12-01", to: "" } };
    const q = new URL(pastPath(ask, { cursor: null, limit: 25 }), "http://x").searchParams;
    expect(Object.fromEntries(q)).toEqual({ tool: "code-scanner", state: "failed,stopped", about: ask.about, q: "sql", from: "2026-12-01", limit: "25", where: "cwe:is:CWE-89" });
    expect(q.getAll("where")).toHaveLength(2);
    expect(pastPath(ask, { format: "csv" }, "/api/results/history/export")).toMatch(/^\/api\/results\/history\/export\?.*format=csv/);
  });

  it("a repository's name goes without the address they all share", () => {
    const of = (...v: string[]) => aboutTexts(v.map((value) => ({ value })));
    expect(of("https://git.example.test/demo/shop.git", "https://git.example.test/demo/portal.git")).toEqual(["demo/shop", "demo/portal"]);
    expect(of("https://git.example.test/shop.git", "https://code.example.test/shop.git")).toEqual(["git.example.test/shop", "code.example.test/shop"]);
    expect(of("exp-1000", "exp-1001")).toEqual(["exp-1000", "exp-1001"]);
  });
});
