import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { foldRun, runMarkLine, runMarksOf, taintMarks, type BoardEntry } from "@/lib/run-fold";
import { TaintLine, runRecordView } from "@/components/runs";
import { RunBoundaryPanel } from "@/components/run-boundary";
import { entryView, recordView } from "@/components/access/withheld";

/*
 * W-access-ui-05 (REQ-075, O-47): an attached run's view names where untrusted content entered and marks every later
 * tainted entry. The fixture is a recorded attached run: engine's own `runs.read` over the journal of its
 * `test_attached_run_shows_entry_and_spread`, and `withheld_record` / `withheld_entry` for a reader without replay.read
 * (tests/access-ui/fixtures/make_taint_fixture.py).
 */

const root = path.join(__dirname, "..", "..");
type Rec = { journal: { entries: BoardEntry[] }; marks: unknown };
const FIX = JSON.parse(readFileSync(path.join(root, "tests/access-ui/fixtures/taint-run.json"), "utf8")) as {
  full: { record: Rec; stream: BoardEntry[] };
  withheld: { record: Rec; stream: BoardEntry[] };
};
const text = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const [CALL, ENTRY, LATER1, LATER2] = ["taint-fixture#1", "taint-fixture#2", "taint-fixture#3", "taint-fixture#4"];

describe("W-access-ui-05: the run view marks the untrusted entry point and every tainted entry", () => {
  it("guard: the recorded run is engine's shape (a taint entry with sources, two later tainted entries citing it)", () => {
    const by = new Map(FIX.full.record.journal.entries.map((e) => [e.id, e]));
    expect(by.get(ENTRY)?.kind).toBe("taint");
    expect(by.get(ENTRY)?.data?.sources).toEqual(["web.fetch"]);
    for (const id of [LATER1, LATER2]) expect(by.get(id)).toMatchObject({ tainted: true, because: [ENTRY] });
    expect(by.get(CALL)?.tainted).toBe(false);
  });

  it("the whole record: the entry point names web.fetch, both later entries are tainted from it, the untainted call is not marked", () => {
    const marks = taintMarks(FIX.full.record.journal.entries);
    expect(marks.get(ENTRY)).toEqual({ kind: "entry", sources: ["web.fetch"] });
    expect(marks.get(LATER1)).toEqual({ kind: "tainted", from: [ENTRY] });
    expect(marks.get(LATER2)).toEqual({ kind: "tainted", from: [ENTRY] });
    expect(marks.has(CALL)).toBe(false);
  });

  it("the transcript draws the entry point with its source, each tainted entry with where it came from, and nothing on the untainted call", () => {
    const marks = taintMarks(FIX.full.record.journal.entries);
    expect(text(createElement(TaintLine, { mark: marks.get(ENTRY), marks }))).toBe("untrusted content entered here from web.fetch");
    for (const id of [LATER1, LATER2]) expect(text(createElement(TaintLine, { mark: marks.get(id), marks }))).toBe("tainted carries untrusted content from web.fetch");
    expect(renderToStaticMarkup(createElement(TaintLine, { mark: marks.get(CALL), marks }))).toBe("");
  });

  it("without replay.read the marks stay (kind, tainted and because survive); only the sources go", () => {
    const { record, withheld } = recordView(FIX.withheld.record);
    expect(withheld).toBe(true);
    const marks = taintMarks((record as Rec).journal.entries);
    expect(marks.get(ENTRY)).toEqual({ kind: "entry", sources: [] });
    expect(marks.get(LATER1)).toEqual({ kind: "tainted", from: [ENTRY] });
    expect(marks.has(CALL)).toBe(false);
    expect(text(createElement(TaintLine, { mark: marks.get(ENTRY), marks }))).toBe("untrusted content entered here");
    expect(text(createElement(TaintLine, { mark: marks.get(LATER2), marks }))).toBe("tainted carries untrusted content");
  });

  it("the live stream's entries (withheld) keep the marks through entryView", () => {
    const stream = FIX.withheld.stream.map((e) => entryView(e).entry);
    const marks = taintMarks(stream);
    expect([...marks.entries()].map(([id, m]) => [id, m.kind])).toEqual([[ENTRY, "entry"], [LATER1, "tainted"], [LATER2, "tainted"]]);
  });

  it("the board: the entry point's item carries its sources, the later model calls are tainted, the call is not", () => {
    // The board draws a visit per node.enter; an attached run records none (its journal is the transcript), so a visit
    // is opened here to fold the recorded entries the way a native run's visit holds them.
    const enter: BoardEntry = { id: "enter", t: 0, kind: "node.enter", node: "agent", title: "agent" };
    const { columns } = foldRun([{ id: "agent", label: "agent", kind: "sequence" }], [], [enter, ...FIX.full.record.journal.entries], { live: false, fold: false });
    const items = columns.flat().flatMap((v) => v.items);
    const by = new Map(items.map((x) => [x.id, x]));
    expect(by.get(ENTRY)).toMatchObject({ kind: "taint", sources: ["web.fetch"] });
    expect(by.get(ENTRY)?.tainted).toBeUndefined();
    for (const id of [LATER1, LATER2]) expect(by.get(id)).toMatchObject({ kind: "reasoning", tainted: true });
    expect(by.get(CALL)?.tainted).toBeUndefined();
  });

  it("the board's ledger rows draw the tainted mark and the entry point's source; the transcript draws the line per entry", () => {
    const board = readFileSync(path.join(root, "components/run-board.tsx"), "utf8");
    expect(board).toMatch(/r\.members\.some\(\(m\) => m\.tainted\) && \(/);
    expect(board).toMatch(/main: "untrusted content entered", sub: row\.sources\?\.length \? `from \$\{row\.sources\.join\(", "\)\}`/);
    const runs = readFileSync(path.join(root, "components/runs.tsx"), "utf8");
    expect(runs).toMatch(/<TaintLine mark=\{taints\.get\(e\.id\)\} marks=\{taints\} \/>/);
  });

  it("the run-level mark (record.marks) reads in the trust boundary panel, with and without replay.read", () => {
    const want = [{ at: "values.$run.received", sources: ["web.fetch"] }];
    expect(runMarksOf(FIX.full.record.marks)).toEqual(want);
    expect(runMarksOf(FIX.withheld.record.marks)).toEqual(want);
    expect(runMarksOf(null)).toEqual([]);
    expect(runMarkLine(want[0])).toBe("untrusted content received from web.fetch, held at values.$run.received");
    // The record page carries them to the panel (RunRecord and the follow theater both read runRecordView's meta).
    expect(runRecordView(FIX.withheld.record as never).meta.marks).toEqual(want);
    const panel = (marks: typeof want | undefined, entries: BoardEntry[] = []) =>
      text(createElement(RunBoundaryPanel, { spec: { body: null, loading: false } as never, facts: { provider: "", model: "" } as never, entries: entries as never, source: "sdk", marks, onShowRefusals: () => {}, open: true }));
    const drawn = panel(want);
    expect(drawn).toContain("Untrusted content untrusted content received from web.fetch, held at values.$run.received");
    expect(drawn).toContain("· untrusted content received");
    // A record read with no marks says so; it never says so for a run whose record was not read.
    expect(panel([])).toContain("Untrusted content The record marks none.");
    expect(panel(undefined)).toContain("Untrusted content None in the journal so far; the record's run-level marks are not read here.");
    expect(panel(undefined)).not.toContain("The record marks none.");
    // A run followed live (or started here) shows the journal's taint entry as it arrives, with its sources when it carries them.
    expect(panel(undefined, FIX.full.record.journal.entries)).toContain(`untrusted content entered from web.fetch (journal entry ${ENTRY})`);
    expect(panel(undefined, FIX.withheld.stream.map((x) => entryView(x).entry))).toContain(`untrusted content entered (journal entry ${ENTRY})`);
    const runs = readFileSync(path.join(root, "components/runs.tsx"), "utf8");
    expect(runs).toContain("entries={record} source={source} marks={marks} onShowRefusals={showRefusals}");
    expect(runs.match(/marks=\{meta\.marks\}/g)?.length).toBe(2);
  });
});
