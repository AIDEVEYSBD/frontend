"use client";

import { useId, useState } from "react";
import { NO_FILTERS, readRunRecord, refusalOf, whereOf, type Filters, type ResultRow, type ResultsHistoryProps, type RunRecord, type Shape } from "@/lib/api/results-view";
import { stamp } from "@/lib/when";
import type { ApiError } from "@/lib/api/http";
import { DrillModal } from "@/components/drill";
import { DrawerTabs, type DrawerTab } from "@/components/kit/Drawer";
import { Pagination } from "@/components/kit/Pagination";
import { Button, Card, Chevron } from "@/components/kit/primitives";
import { ResultsLayout } from "../layout";
import { filterText } from "../layout/filters";
import { RunLine } from "../page-run";
import { aboutText, firstOnly, firstText, type RunExtent } from "../page-words";
import { readChanged, type ChangeKind, type ChangedRows } from "./contract";
import { PastFinding } from "./finding";
import { FindingList } from "./finding-list";
import { Empty, Line, RowBones } from "./parts";
import { useRead } from "./use-read";
import { changeText, cutsFindings, num, pieces, whyNot } from "./words";

const PER = 25;
type Tab = "all" | ChangeKind;

interface Props extends Pick<ResultsHistoryProps, "tool" | "tests" | "refresh" | "onOpen"> {
  run: string;
  /** The change that was clicked; none for the whole run. */
  change: ChangeKind | null;
  /** The filters the clicked count was made under. */
  start: Filters;
  shape: Shape | null;
}

/** One past run over the history: everything it sent, and what changed since the run it is compared with. */
export function RunModal(props: Props) {
  const { tool, tests, refresh, run, onOpen } = props;
  const read = useRead(`${tool.id} ${run} ${tests}`, refresh, (o) => readRunRecord(tool.id, run, tests, o));
  // Never the run before under the name of this one.
  const record = read.busy ? null : read.data;
  const at = record?.run ? `Run of ${stamp(record.run.at)}` : "Past run";
  const [earlier, later] = [record?.previous, record?.next];
  // The dialog stays while Earlier and Later change the run in it. It is the console's DrillModal, so that a finding or a
  // document opened from the results lies above it.
  return (
    <DrillModal
      title={at}
      subtitle={[tool.name, record?.run ? aboutText(record.run) : ""].filter(Boolean).join(" · ")}
      onClose={() => onOpen(null)}
      foot={
        <>
          <Button h={32} disabled={!earlier} onClick={() => earlier && onOpen(earlier)}><Chevron dir="left" /> Earlier run</Button>
          <Button h={32} disabled={!later} onClick={() => later && onOpen(later)}>Later run <Chevron /></Button>
        </>
      }
    >
      <Inside key={`${run} ${props.change ?? ""}`} {...props} record={record} error={read.error} onRetry={read.again} />
    </DrillModal>
  );
}

function Inside({ tool, tests, refresh, run, change, start, shape, onOpen, record, error, onRetry }: Props & { record: RunRecord | null; error: ApiError | null; onRetry: () => void }) {
  const id = useId();
  const [tab, setTab] = useState<Tab>(change ?? "all");
  const [filters, setFilters] = useState<Filters>(start);
  const [page, setPage] = useState(1);
  const [finding, setFinding] = useState<ResultRow | null>(null);
  const asked: ChangeKind = tab === "all" ? "new" : tab;
  const at = tab === "all" ? 1 : page;
  const changed = useRead(JSON.stringify([tool.id, run, tests, asked, at, filters.where, filters.q]), refresh, async (o) => ({ asked, page: await readChanged({ tool: tool.id, run, tests, change: asked, page: at, limit: PER, filters: { ...filters, from: "", to: "" } }, o) }));

  const got = changed.data?.page ?? null;
  const counts = pieces(got?.counts);
  const first = firstOnly(record?.run ?? null);
  const kinds = counts.map((c) => c.kind);
  const tabs: DrawerTab<Tab>[] = [{ id: "all", label: "Results" }, ...counts.map((c) => ({ id: c.kind, label: changeText(c.kind, c.n, first) }))];
  // The clicked change keeps its tab while it is read, and when the filters leave nothing in it.
  if (tab !== "all" && !kinds.includes(tab)) tabs.push({ id: tab, label: got ? changeText(tab, 0, first) : "Reading" });
  const turn = (t: Tab) => (setTab(t), setPage(1));

  if (!record) {
    const why = error ? refusalOf(error) : null;
    return (
      <div className="orh-inside">
        {!why ? (
          <RowBones label="Reading the run" />
        ) : (
          <Empty bare title={why === "gone" ? "This run can't be opened" : why === "not_allowed" ? "You can't read results" : "The run could not be read"} line={why === "gone" ? "It doesn't exist, or it isn't yours to see." : why === "not_allowed" ? "Your roles in Saros don't include it." : error!.text} onRetry={why === "failed" ? onRetry : undefined} />
        )}
      </div>
    );
  }
  return (
    <div className="orh-inside">
      <div style={{ padding: "16px 22px 12px", display: "flex", flexDirection: "column", gap: 10 }}>
        <RunLine record={record} when={false} onRun={onOpen} />
        {error && <Line tone="err">The run could not be read again. {error.text}</Line>}
        <Against got={got} about={record.run} />
      </div>
      <div className="orh-tabs">
        <DrawerTabs label="What to show of this run" tabs={tabs} value={tab} onChange={turn} idBase={id} />
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} tabIndex={0} style={{ padding: tab === "all" ? 0 : "16px 22px 22px" }}>
        {tab === "all" ? (
          // It brings its own margins.
          <ResultsLayout tool={tool} run={run} record={record} filters={filters} onFilters={setFilters} tests={tests} refresh={refresh} onRun={onOpen} inModal />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <Line>{tab === "not_checked" && first ? `In the run it is compared with. ${firstText(first)} here, so it can't say.` : MEANS[tab]}</Line>
            {cutsFindings(filters) && (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
                <Line>Only what fits: {[...filters.where.flatMap((w) => whereOf(w) ?? []).map((w) => filterText({ fields: shape?.fields ?? [] }, [w])), filters.q && `“${filters.q}”`].filter(Boolean).join(", ")}.</Line>
                <Button h={28} onClick={() => (setFilters(NO_FILTERS), setPage(1))}>Show all</Button>
              </div>
            )}
            <Card>
              {changed.error ? (
                <Empty bare title="These findings could not be read" line={changed.error.text} onRetry={changed.again} />
              ) : !got || changed.data?.asked !== tab ? (
                <RowBones label="Reading the findings" />
              ) : got.rows.length ? (
                <div className={changed.busy ? "orh-busy" : undefined} aria-busy={changed.busy}>
                  <FindingList rows={got.rows} shape={shape} onOpen={setFinding} onRun={onOpen} />
                </div>
              ) : (
                <Empty bare title="No findings here" />
              )}
            </Card>
            {got && changed.data?.asked === tab && got.pages > 1 && <Pagination paged={{ page: got.page, pages: got.pages, total: got.matching, from: (got.page - 1) * got.limit + 1, to: Math.min(got.matching, got.page * got.limit) }} onPage={setPage} noun="findings" />}
          </div>
        )}
      </div>
      {finding && <PastFinding key={finding.id} tool={tool.id} tests={tests} row={finding} shape={shape} onClose={() => setFinding(null)} onChanged={changed.again} onOpenRun={(r) => (setFinding(null), r === run ? turn("all") : onOpen(r))} />}
    </div>
  );
}

const MEANS: Record<ChangeKind, string> = {
  new: "In this run, not in the one it is compared with.",
  still: "In both runs.",
  not_seen: "In the run it is compared with, not in this one. That doesn't prove they are fixed.",
  not_checked: "In the run it is compared with. This run wasn't checked to the end, so it can't say.",
  said_fixed: "The tool itself marked these as fixed.",
};

/** What this run is compared with, or why with nothing. */
function Against({ got, about }: { got: ChangedRows | null; about: RunExtent | null }) {
  if (!got || !about) return null;
  const why = whyNot({ ...about, no_changes: got.no_changes }, true, Boolean(got.runs_hidden));
  const before = firstOnly(got.against);
  if (got.counts && got.against) return <Line>{(got.no_changes || about.state !== "finished") && `${why}. `}Compared with the run of {stamp(got.against.at)}{before ? `, which sent only its first ${num(before)}` : got.against_partial ? (got.against.checked?.state === "hidden" ? ", which may not be whole" : ", which wasn't checked to the end") : ""}.{got.same_commit ? " Same commit." : ""}{got.runs_hidden ? " Runs you can't see may lie between." : ""}</Line>;
  return <Line>{whyNot({ ...about, no_changes: got.no_changes }, false, Boolean(got.runs_hidden))}.</Line>;
}
