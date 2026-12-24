"use client";

import { useState } from "react";
import { ALL_RUNS, NO_FILTERS, exportResults, filtered, readRows, readShape, refusalOf, type Filters, type ResultRow, type ResultsHistoryProps, type Shape } from "@/lib/api/results-view";
import { asApiError, type Download } from "@/lib/api/http";
import { Bone, Button, Card, CardHead, Segmented } from "@/components/kit/primitives";
import { Pagination } from "@/components/kit/Pagination";
import { useToast } from "@/components/kit/Toast";
import { FilterPick, Popup } from "../layout/filter-pick";
import { FilterBar } from "../layout/filters";
import { exportPast, outsideOf, readPast, type ChangeKind, type PastRuns } from "./contract";
import { PastFinding } from "./finding";
import { FindingList } from "./finding-list";
import { Empty, Line, RowBones } from "./parts";
import { RunList } from "./run-list";
import { RunModal } from "./run-modal";
import { useRead } from "./use-read";
import { aboutTexts, cutsFindings, emptyRuns, many, num, sumText } from "./words";

const PER = 25;
type Show = "runs" | "findings";
const STATES = [{ value: "finished", text: "Finished" }, { value: "failed", text: "Failed" }, { value: "stopped", text: "Stopped" }, { value: "going", text: "Still going" }];

/**
 * The history of one tool: every run in order with what changed from one to the next, or every finding once with when it was
 * first and last seen. Runs come a page at a time, so five hundred open as quickly as five. The page around it holds the
 * filters and the open run (both in the address).
 */
export function ResultsHistory({ tool, filters, onFilters, tests, refresh, open, onOpen }: ResultsHistoryProps) {
  const [show, setShow] = useState<Show>("runs");
  const [state, setState] = useState<string[]>([]);
  // One thing the tool looked at (a repository); "" for all of them.
  const [about, setAbout] = useState("");
  // What was clicked to open a run: a count opens its own findings, under the filters it was made with.
  const [want, setWant] = useState<{ run: string; change: ChangeKind; filters: Filters } | null>(null);
  const [finding, setFinding] = useState<ResultRow | null>(null);
  const [sort, setSort] = useState<string | null>(null);

  const cut = JSON.stringify([tool.id, tests, state, about, filters]);
  const [paging, setPaging] = useState<{ cut: string; cursors: (string | null)[]; page: number }>({ cut, cursors: [null], page: 1 });
  // Another selection starts at its first page.
  const at = paging.cut === cut ? paging : { cut, cursors: [null], page: 1 };
  const cursor = at.cursors[at.cursors.length - 1];

  const which = { tool: tool.id, tests, state: state.join(), about, filters };
  const past = useRead(show === "runs" ? `${cut} ${cursor}` : null, refresh, async (o) => ({ from: (at.cursors.length - 1) * PER, page: await readPast(which, { cursor, limit: PER }, o) }));
  const selection = { tool: tool.id, run: ALL_RUNS, tests, filters };
  const shape = useRead(JSON.stringify([tool.id, tests, filters]), refresh, (o) => readShape(selection, o));
  const found = useRead(show === "findings" ? JSON.stringify([tool.id, tests, filters, at.page, sort]) : null, refresh, (o) => readRows(selection, { page: at.page, limit: PER, sort: sort ?? undefined }, o));

  const openRun = (run: string, change?: ChangeKind) => {
    setWant(change ? { run, change, filters: { ...NO_FILTERS, where: filters.where, q: filters.q } } : null);
    onOpen(run);
  };
  const asked = want?.run === open ? want : null;
  const runs = past.data?.page ?? null;
  const abouts = runs?.abouts ?? [];
  const names = aboutTexts(abouts);
  const turn = (next: Show) => (setShow(next), setPaging({ cut, cursors: [null], page: 1 }));

  return (
    <div data-results-history="" style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
      <Card as="section" aria-label={`History of ${tool.name}`} style={{ overflow: "visible" }}>
        <CardHead
          title="History"
          sub={runs && show === "runs" ? sumText(runs, cutsFindings(filters)) : show === "findings" && found.data ? foundSum(found.data.matching, found.data.total, filtered(filters)) : (show === "runs" ? past : found).error ? undefined : "Reading"}
          right={
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Segmented<Show> label="What to list" size="filter" options={[{ value: "runs", label: "Runs" }, { value: "findings", label: "All findings" }]} value={show} onChange={turn} />
              <Exports
                name={`${tool.id}-${show === "runs" ? "history" : "all-findings"}`}
                off={show === "runs" ? !runs?.total : !found.data?.matching}
                ask={(format) => (show === "runs" ? exportPast(which, format) : exportResults(selection, { format, sort: sort ?? undefined }))}
              />
            </div>
          }
        />
        <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--ar-line)", display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: 8 }}>
            {shape.data ? <FilterBar shape={shape.data} filters={filters} onFilters={onFilters} /> : !shape.error && <Bone h={34} width={420} />}
            {/* One pixel down: the bar's search field is that much taller than its buttons. */}
            <div style={{ marginTop: 1, display: "flex", flexWrap: "wrap", gap: 8 }}>
              {show === "runs" && (abouts.length > 1 || about) && (
                <FilterPick label={abouts[0]?.label ?? "Target"} options={abouts.map((a, i) => ({ value: a.value, text: names[i], n: a.runs }))} chosen={about ? [about] : []} onChange={(v) => setAbout(v.find((x) => x !== about) ?? "")} />
              )}
              {show === "runs" ? <FilterPick label="How it ended" options={STATES} chosen={state} onChange={setState} /> : <SortPick shape={shape.data} sort={sort} onSort={(s) => (setSort(s), setPaging({ ...at, page: 1 }))} />}
            </div>
          </div>
          {shape.error && <Line tone="err">The filters could not be read. {shape.error.text}</Line>}
          {show === "runs" && runs && runs.runs.length > 0 && <Notes past={runs} cut={cutsFindings(filters)} />}
        </div>
        {show === "runs" ? (
          <Runs read={past} cut={filtered({ ...filters, where: [], q: "" }) || state.length > 0 || Boolean(about)} filtered={cutsFindings(filters)} open={open} onOpen={openRun} />
        ) : (
          <Findings read={found} shape={shape.data} narrowed={filtered(filters)} onOpen={setFinding} onRun={(run) => openRun(run)} />
        )}
      </Card>
      {show === "runs" && runs && past.data && runs.total > runs.runs.length && (
        <nav aria-label="Pages of runs" className="ar-pages">
          <span className="ar-pages-info">
            {num(past.data.from + 1)}–{num(past.data.from + runs.runs.length)} of {many(runs.total, "run")}
          </span>
          <button type="button" className="ar-pages-nav" disabled={at.cursors.length === 1 || past.busy} onClick={() => setPaging({ ...at, cursors: at.cursors.slice(0, -1) })}>Newer</button>
          <button type="button" className="ar-pages-nav" disabled={!runs.next || past.busy} onClick={() => setPaging({ ...at, cursors: [...at.cursors, runs.next] })}>Older</button>
        </nav>
      )}
      {show === "findings" && found.data && found.data.pages > 1 && (
        <Pagination paged={{ page: found.data.page, pages: found.data.pages, total: found.data.matching, from: (found.data.page - 1) * found.data.limit + 1, to: Math.min(found.data.matching, found.data.page * found.data.limit) }} onPage={(page) => setPaging({ ...at, page })} noun="findings" />
      )}
      {open && <RunModal tool={tool} tests={tests} refresh={refresh} run={open} change={asked?.change ?? null} start={asked?.filters ?? NO_FILTERS} shape={shape.data} onOpen={(run) => (run ? openRun(run) : (setWant(null), onOpen(null)))} />}
      {finding && !open && <PastFinding key={finding.id} tool={tool.id} tests={tests} row={finding} shape={shape.data} onClose={() => setFinding(null)} onChanged={found.again} onOpenRun={(run) => (setFinding(null), openRun(run))} />}
    </div>
  );
}

const foundSum = (matching: number, total: number, narrowed: boolean): string => (narrowed ? `${num(matching)} of ${many(total, "finding")} fit` : `${many(total, "finding")}, each counted once`);

/** What a reader has to know to read the list right, each only where it applies. */
export function Notes({ past, cut }: { past: PastRuns; cut: boolean }) {
  const outside = outsideOf(past);
  const said = [
    past.runs_hidden && "Some runs may be hidden from you. Each run is compared with the last one you can see.",
    cut && "Every run is listed. The numbers count only findings that fit.",
    past.runs.some((r) => r.target === "not_sent" || r.changes?.about_told === false) && (past.runs.some((r) => r.about) ? "Some runs don't say what they looked at: those are not compared with the others." : "This tool doesn't say what each run looked at, so runs are compared in order of time."),
    outside > 0 && `${many(outside, "finding")} sent outside a run: see All findings.`,
  ].filter(Boolean);
  return said.length ? <Line>{said.join(" ")}</Line> : null;
}

function Runs({ read, cut, filtered, open, onOpen }: { read: ReturnType<typeof useRead<{ from: number; page: PastRuns }>>; cut: boolean; filtered: boolean; open: string | null; onOpen: (run: string, change?: ChangeKind) => void }) {
  if (!read.data) return read.error ? <Refused e={read.error} what="The history" onRetry={read.again} /> : <RowBones label="Reading the history" />;
  const page = read.data.page;
  return (
    <div className={read.busy ? "orh-busy" : undefined} aria-busy={read.busy}>
      {read.error && <div style={{ padding: "10px 16px" }}><Line tone="err">The history could not be read again. {read.error.text}</Line></div>}
      {page.runs.length ? <RunList runs={page.runs} filtered={filtered} hidden={Boolean(page.runs_hidden)} open={open} onOpen={onOpen} /> : <Empty bare {...emptyRuns(page, cut)} />}
    </div>
  );
}

function Findings({ read, shape, narrowed, onOpen, onRun }: { read: ReturnType<typeof useRead<Awaited<ReturnType<typeof readRows>>>>; shape: Shape | null; narrowed: boolean; onOpen: (r: ResultRow) => void; onRun: (run: string) => void }) {
  if (!read.data) return read.error ? <Refused e={read.error} what="The findings" onRetry={read.again} /> : <RowBones label="Reading the findings" />;
  const d = read.data;
  if (!d.rows.length) {
    const none = narrowed && d.total > 0 ? { title: "No finding fits the filters", line: "Take one off to see more." } : d.runs_hidden ? { title: "No findings you can see", line: "Some may be hidden from you." } : { title: "Nothing sent yet", line: "Findings show here once a run sends some." };
    return <Empty bare {...none} />;
  }
  return (
    <div className={read.busy ? "orh-busy" : undefined} aria-busy={read.busy}>
      {(read.error || d.runs_hidden) && (
        <div style={{ padding: "10px 16px", borderBottom: "1px solid var(--ar-raised)" }}>{read.error ? <Line tone="err">The findings could not be read again. {read.error.text}</Line> : <Line>Some may be hidden from you.</Line>}</div>
      )}
      <FindingList rows={d.rows} shape={shape} onOpen={onOpen} onRun={onRun} />
    </div>
  );
}

function SortPick({ shape, sort, onSort }: { shape: Shape | null; sort: string | null; onSort: (s: string | null) => void }) {
  const ranked = shape?.fields.some((f) => f.key === "severity" && f.ranked);
  const orders: [string | null, string][] = [[null, "Last seen"], ["-saros.first_seen", "First seen"], ["-saros.runs", "Most runs"], ...(ranked ? [["-severity", "Severity"] as [string, string]] : [])];
  return (
    <Popup label="Sort by" says={orders.find(([k]) => k === sort)?.[1]} on={false} width={180}>
      {(close) => <Choices list={orders.map(([key, text]) => ({ key: key ?? "", text, on: key === sort, pick: () => (close(), onSort(key)) }))} />}
    </Popup>
  );
}

function Choices({ list }: { list: { key: string; text: string; on?: boolean; pick: () => void }[] }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, padding: 6 }}>
      {list.map((c) => (
        <Button key={c.key} h={32} variant="ghost" aria-pressed={c.on} style={{ justifyContent: "flex-start", fontWeight: c.on ? 600 : undefined }} onClick={c.pick}>
          {c.text}
        </Button>
      ))}
    </div>
  );
}

function Refused({ e, what, onRetry }: { e: unknown; what: string; onRetry: () => void }) {
  const why = refusalOf(e);
  if (why === "not_allowed") return <Empty bare title="You can't read results" line="Your roles in Saros don't include it." />;
  if (why === "gone") return <Empty bare title="This tool can't be opened" line="It doesn't exist, or it isn't yours to see." />;
  return <Empty bare title={`${what} could not be read`} line={asApiError(e).text} onRetry={onRetry} />;
}

/** Everything in the current selection as a file; a refusal is said in words, never saved as the file. */
function Exports({ name, off, ask }: { name: string; off: boolean; ask: (format: "csv" | "json") => Promise<Download> }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const save = async (format: "csv" | "json") => {
    setBusy(true);
    try {
      const file = await ask(format);
      const url = URL.createObjectURL(file.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.filename || `${name}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast.show(`Not exported. ${asApiError(e).text}`, "err");
    }
    setBusy(false);
  };
  if (off) return null;
  return (
    <Popup label={busy ? "Exporting" : "Export"} on={false} width={170} right>
      {(close) => <Choices list={[{ key: "csv", text: "CSV, for a sheet", pick: () => (close(), void save("csv")) }, { key: "json", text: "JSON", pick: () => (close(), void save("json")) }]} />}
    </Popup>
  );
}
