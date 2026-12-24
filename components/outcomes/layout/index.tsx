"use client";

import { useCallback, useState } from "react";
import { NO_FILTERS, readRows, readShape, type ResultRow, type ResultsLayoutProps, type RowPage, type Selection, type Shape } from "@/lib/api/results-view";
import { Bone, Button, Card } from "../../kit/primitives";
import { ExportButton } from "./export";
import { FilterBar } from "./filters";
import { FindingModal } from "./finding";
import { fieldOf, nothingText } from "./rules";
import { filterCount } from "./selection";
import { Findings, PER_PAGE } from "./table";
import { Charts, Counts, LateFindings, RunNumbers } from "./top";
import { useKept } from "./use-kept";

// For the history of runs: the same filters, the same finding.
export { FindingFields } from "./fields";
export { FilterPick, Popup } from "./filter-pick";
export { FilterBar, filterText } from "./filters";
export { FindingModal } from "./finding";
export { useKept } from "./use-kept";

/** One run's results, or all runs': counts, charts, filters, table and export, laid out by what the tool sent (rules.ts). */
export function ResultsLayout({ tool, run, record, filters, onFilters, tests, refresh, inModal, onRun }: ResultsLayoutProps) {
  const selection: Selection = { tool: tool.id, run, tests, filters };
  const ask = JSON.stringify([tool.id, run, tests, filters]);
  const [again, setAgain] = useState(0);
  const turn = refresh + again;
  const shape = useKept(ask, turn, (signal) => readShape(selection, { signal }));
  // null: the usual order, worst first where a severity was sent, else the service's own (newest first).
  const [picked, setPicked] = useState<string | null>(null);
  const [at, setAt] = useState({ of: ask, page: 1 });
  const sort = picked ?? (shape.data && fieldOf(shape.data, "severity") ? "-severity" : "");
  const page = at.of === ask ? at.page : 1;
  const rows = useKept(shape.data ? JSON.stringify([ask, sort, page]) : null, turn, (signal) => readRows(selection, { sort: sort || undefined, page, limit: PER_PAGE }, { signal }));
  const [open, setOpen] = useState<ResultRow | null>(null);
  const changed = useCallback(() => setAgain((n) => n + 1), []);

  return (
    <div data-results-layout={run} style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0, padding: inModal ? "16px 22px 22px" : undefined }}>
      <LayoutView
        shape={shape.data}
        page={rows.data}
        record={record}
        filters={filters}
        onFilters={onFilters}
        busy={shape.busy || rows.busy}
        error={shape.error?.text ?? rows.error?.text ?? ""}
        onRetry={() => (shape.error ? shape.reload() : rows.reload())}
        sort={rows.data?.sort || sort}
        onSort={(s) => {
          setPicked(s);
          setAt({ of: ask, page: 1 });
        }}
        onPage={(n) => setAt({ of: ask, page: n })}
        open={open?.id ?? null}
        onOpen={setOpen}
        onRun={onRun}
        tools={<ExportButton selection={selection} sort={sort} disabled={!shape.data?.matching} />}
      />
      {open && <FindingModal key={open.id} tool={tool.id} row={open} fields={shape.data?.fields ?? []} tests={tests} onClose={() => setOpen(null)} onChanged={changed} onRun={onRun && ((id) => (setOpen(null), onRun(id)))} />}
    </div>
  );
}

export interface LayoutViewProps extends Pick<ResultsLayoutProps, "record" | "filters" | "onFilters" | "onRun"> {
  shape: Shape | null;
  page: RowPage | null;
  busy: boolean;
  error: string;
  onRetry: () => void;
  sort: string;
  onSort: (s: string) => void;
  onPage: (n: number) => void;
  open: string | null;
  onOpen: (r: ResultRow) => void;
  tools?: React.ReactNode;
}

/** The picture itself, from answers already read. */
export function LayoutView({ shape, page, record, filters, onFilters, busy, error, onRetry, sort, onSort, onPage, open, onOpen, onRun, tools }: LayoutViewProps) {
  if (!shape) return error ? <Failed error={error} onRetry={onRetry} /> : <Bones />;
  const nothing = nothingText(shape, record);
  return (
    <>
      <RunNumbers record={record} />
      {error && <p role="alert" style={{ margin: 0, fontSize: 12.5, color: "var(--ar-err)" }}>{`This may be out of date: the results could not be read again. ${error} `}<Button h={28} onClick={onRetry}>Try again</Button></p>}
      {shape.sent && (
        <>
          <Counts shape={shape} filters={filters} onFilters={onFilters} />
          <Charts shape={shape} filters={filters} onFilters={onFilters} />
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
            <div style={{ flex: "1 1 320px", minWidth: 0 }}><FilterBar shape={shape} filters={filters} onFilters={onFilters} /></div>
            {tools}
          </div>
        </>
      )}
      {shape.runs_hidden && shape.sent && <p style={{ margin: 0, fontSize: 12.5, color: "var(--ar-text3)" }}>Some results may be hidden from you.</p>}
      {nothing ? (
        <Card as="section" data-results-nothing="" style={{ padding: "28px 18px", display: "flex", flexDirection: "column", alignItems: "center", gap: 12, textAlign: "center" }}>
          <span style={{ fontSize: 13, color: "var(--ar-text2)" }}>{nothing}.</span>
          {shape.sent && filterCount(filters) > 0 && <Button h={32} onClick={() => onFilters(NO_FILTERS)}>Clear the filters</Button>}
        </Card>
      ) : page ? (
        <Findings shape={shape} page={page} busy={busy} sort={sort} onSort={onSort} onPage={onPage} onOpen={onOpen} onRun={onRun} open={open} />
      ) : (
        !error && <Bones />
      )}
      {!shape.sent && <LateFindings record={record} />}
    </>
  );
}

const Failed = ({ error, onRetry }: { error: string; onRetry: () => void }) => (
  <Card as="section" role="alert" style={{ padding: "28px 18px", display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10 }}>
    <span style={{ fontSize: 15, fontWeight: 600 }}>The results could not be read</span>
    <span style={{ fontSize: 12.5, color: "var(--ar-text2)", overflowWrap: "anywhere" }}>{error}</span>
    <Button h={32} onClick={onRetry}>Try again</Button>
  </Card>
);

const Bones = () => (
  <Card role="status" aria-label="Reading the results" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
    <Bone h={44} />
    {[0, 1, 2, 3].map((i) => <Bone key={i} h={18} delay={i} />)}
  </Card>
);
