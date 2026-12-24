"use client";

import { useId, useState, type ReactNode } from "react";
import { NO_FILTERS, readRunRecord, refusalOf, whereOf, type Filters, type ResultRow, type ResultsHistoryProps, type Shape } from "@/lib/api/results-view";
import { stamp } from "@/lib/when";
import { Dialog } from "@/components/kit/Dialog";
import { DrawerTabs, type DrawerTab } from "@/components/kit/Drawer";
import { Pagination } from "@/components/kit/Pagination";
import { Bone, Button, Card, Chevron, CloseButton } from "@/components/kit/primitives";
import { ResultsLayout } from "../layout";
import { filterText } from "../layout/filters";
import { RunLine } from "../page-run";
import { readChanged, type ChangeKind, type ChangedRows } from "./contract";
import { FindingModal } from "./finding";
import { FindingList } from "./finding-list";
import { Empty, Line, RowBones } from "./parts";
import { useRead } from "./use-read";
import { changeText, cutsFindings, pieces, whyNot } from "./words";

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
  const id = useId();
  // The dialog stays while Earlier and Later change the run in it.
  return (
    <Dialog onClose={() => props.onOpen(null)} labelledBy={`${id}-t`} width={1180} fill={880}>
      <Inside key={`${props.run} ${props.change ?? ""}`} id={id} {...props} />
    </Dialog>
  );
}

function Inside({ id, tool, tests, refresh, run, change, start, shape, onOpen }: Props & { id: string }) {
  const [tab, setTab] = useState<Tab>(change ?? "all");
  const [filters, setFilters] = useState<Filters>(start);
  const [page, setPage] = useState(1);
  const [finding, setFinding] = useState<ResultRow | null>(null);
  const record = useRead(`${tool.id} ${run} ${tests}`, refresh, (o) => readRunRecord(tool.id, run, tests, o));
  const asked: ChangeKind = tab === "all" ? "new" : tab;
  const at = tab === "all" ? 1 : page;
  const changed = useRead(JSON.stringify([tool.id, run, tests, asked, at, filters.where, filters.q]), refresh, async (o) => ({ asked, page: await readChanged({ tool: tool.id, run, tests, change: asked, page: at, limit: PER, filters: { ...filters, from: "", to: "" } }, o) }));

  const about = record.data?.run ?? null;
  const got = changed.data?.page ?? null;
  const counts = pieces(got?.counts);
  const kinds = counts.map((c) => c.kind);
  const tabs: DrawerTab<Tab>[] = [{ id: "all", label: "Results" }, ...counts.map((c) => ({ id: c.kind, label: changeText(c.kind, c.n) }))];
  // The clicked change keeps its tab while it is read, and when the filters leave nothing in it.
  if (tab !== "all" && !kinds.includes(tab)) tabs.push({ id: tab, label: changeText(tab, 0) });
  const turn = (t: Tab) => (setTab(t), setPage(1));
  const refused = record.error ? refusalOf(record.error) : null;

  return (
    <>
      <div style={{ flex: "none", padding: "18px 22px 0", borderBottom: "1px solid var(--ar-line)", display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 500, letterSpacing: ".04em", textTransform: "uppercase", color: "var(--ar-text3)", overflowWrap: "anywhere" }}>{tool.name}</div>
            <h2 id={`${id}-t`} style={{ margin: "4px 0 0", fontSize: 17, fontWeight: 600, lineHeight: 1.3 }}>{about ? `Run of ${stamp(about.at)}` : "Past run"}</h2>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Button h={30} disabled={!record.data?.previous} onClick={() => record.data?.previous && onOpen(record.data.previous)}><Chevron dir="left" /> Earlier</Button>
            <Button h={30} disabled={!record.data?.next} onClick={() => record.data?.next && onOpen(record.data.next)}>Later <Chevron /></Button>
            <CloseButton onClick={() => onOpen(null)} label="Close the run" />
          </div>
        </div>
        {record.data && <RunLine record={record.data} when={false} />}
        {!record.data && !record.error && <Bone size={13} width="50%" />}
        {record.error && record.data && <Line tone="err">The run could not be read again. {record.error.text}</Line>}
        {!refused || record.data ? <Against got={got} about={about} /> : null}
        <DrawerTabs label="What to show of this run" tabs={tabs} value={tab} onChange={turn} idBase={id} />
      </div>
      <Panel id={id} tab={tab} own={tab === "all" && Boolean(record.data)}>
        {refused && !record.data ? (
          <Empty bare title={refused === "gone" ? "This run can't be opened" : refused === "not_allowed" ? "You can't read results" : "The run could not be read"} line={refused === "gone" ? "It doesn't exist, or it isn't yours to see." : refused === "not_allowed" ? "Your roles in Saros don't include it." : record.error!.text} onRetry={refused === "failed" ? record.again : undefined} />
        ) : !record.data ? (
          <RowBones label="Reading the run" />
        ) : tab === "all" ? (
          <ResultsLayout tool={tool} run={run} record={record.data} filters={filters} onFilters={setFilters} tests={tests} refresh={refresh} inModal />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <Line>{MEANS[tab]}</Line>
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
                  <FindingList rows={got.rows} shape={shape} onOpen={setFinding} />
                </div>
              ) : (
                <Empty bare title="No findings here" />
              )}
            </Card>
            {got && changed.data?.asked === tab && got.pages > 1 && <Pagination paged={{ page: got.page, pages: got.pages, total: got.matching, from: (got.page - 1) * got.limit + 1, to: Math.min(got.matching, got.page * got.limit) }} onPage={setPage} noun="findings" />}
          </div>
        )}
      </Panel>
      {finding && <FindingModal tool={tool.id} tests={tests} row={finding} shape={shape} onClose={() => setFinding(null)} onOpenRun={(r) => (setFinding(null), r === run ? turn("all") : onOpen(r))} />}
    </>
  );
}

/** The scrolling part under the tabs. The results bring their own margins (`own`). */
function Panel({ id, tab, own, children }: { id: string; tab: string; own: boolean; children: ReactNode }) {
  return (
    <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} tabIndex={0} style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: own ? 0 : "16px 22px 22px" }}>
      {children}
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
function Against({ got, about }: { got: ChangedRows | null; about: { state: "finished" | "failed" | "stopped" | "going" } | null }) {
  if (!got || !about) return null;
  const why = whyNot({ state: about.state, no_changes: got.no_changes }, true, Boolean(got.runs_hidden));
  if (got.counts && got.against) return <Line>{(got.no_changes || about.state !== "finished") && `${why}. `}Compared with the run of {stamp(got.against.at)}{got.against_partial ? ", which wasn't checked to the end" : ""}.{got.runs_hidden ? " Runs you can't see may lie between." : ""}</Line>;
  return <Line>{whyNot({ state: about.state, no_changes: got.no_changes }, false, Boolean(got.runs_hidden))}.</Line>;
}
