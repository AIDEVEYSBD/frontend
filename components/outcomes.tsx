"use client";

import { FINDINGS_HIDDEN, RUNS_HIDDEN } from "@/lib/runs-hidden";
import { useState, type ReactNode } from "react";
import { Button, Status } from "./ui";
import { Banner } from "./overlays";
import { GroupHeader } from "./page-tabs";
import { WindowPick, type Win } from "./window-pick";
import { NotConnected, useDoor } from "./pending";
import { notBuilt, notBuiltOf } from "@/lib/not-built";
import { FINDING_STATUSES, FindingStatusMark, FindingsDrillLink, RunLink, SEVERITIES, SeverityBar, WorkloadOffersProvider, count, findingStatusMeta, runStateMeta, shortWhen } from "./finding-marks";
import { useWorkloadOffers } from "@/lib/workloads";
import { hueFor } from "@/lib/hue";
import { type Answer, type FindingsSummary } from "@/lib/api/pending";

/**
 * The Results summary (feature 2.4): each security workload over a time
 * window. One card per workload: how many runs, the last run and how it
 * ended, the findings by severity as one bar with its figures, the findings
 * by status. A figure opens the findings it counts in a modal over the page,
 * with Go to page to the Findings page filtered to them.
 *
 * The four workloads are the product's structure, so their cards are always
 * here; a workload the summary has nothing for says it has no runs yet. A
 * workload the summary names and this console does not know gets a card too,
 * under the id it came with. The figures are `GET /api/findings/summary`'s
 * and nothing is derived beyond adding a card's severities into its total.
 *
 * The body (`OutcomesBody`) is drawn twice: as the Summary tab of Results,
 * and as the Workload results board on Dashboards. It reads the door itself,
 * so both show the same figures for the same window.
 */

type Entry = FindingsSummary["workloads"][number];

const WINDOW_WORDS: Record<Win, string> = {
  "24h": "in the last 24 hours",
  "7d": "in the last 7 days",
  "30d": "in the last 30 days",
  "90d": "in the last 90 days",
  all: "on record",
};

const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

function Cell({
  figure,
  label,
  href,
  title,
  row = false,
}: {
  figure: string;
  label: React.ReactNode;
  /** The findings the figure counts, as an href to the Findings page: opened in a modal titled `title`. */ href?: string;
  title?: string;
  /** In the by-status grid: when that grid is narrower than 340px the figure sits on the right of its label, one line per status. */
  row?: boolean;
}) {
  const inner = (
    <>
      <span className="tnum text-[17px] leading-none font-semibold tracking-[-0.01em] text-fg">{figure}</span>
      <span className="text-[10.5px] text-faint">{label}</span>
    </>
  );
  const cls = `flex min-w-0 flex-col gap-1.5 bg-surface px-3 py-2.5 ${row ? "@max-[339px]/status:flex-row-reverse @max-[339px]/status:items-center @max-[339px]/status:justify-between @max-[339px]/status:py-2" : ""}`;
  return href ? (
    <FindingsDrillLink href={href} title={title ?? "Findings"} className={`focusable ${cls} hover:bg-raise/50`}>
      {inner}
    </FindingsDrillLink>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

export function WorkloadCard({ id, name, line, entry, state, win, unproduced = false, scoped = false, unseen = false }: { id: string; name: string; line: string; entry: Entry | undefined; state: "reading" | "ok" | "pending" | "error"; win: Win; /** The platform names the producer of findings as not built. */ unproduced?: boolean; /** The summary counts only what the person may see. */ scoped?: boolean; /** The reader does not see every run of this app. */ unseen?: boolean }) {
  const findingsHref = `/findings?workload=${encodeURIComponent(id)}`;
  const bySeverity = entry?.by_severity ?? {};
  const byStatus = entry?.by_status ?? {};
  const total = SEVERITIES.reduce((a, s) => a + n(bySeverity[s]), 0);
  const runs = n(entry?.runs);
  const last = entry?.last_run;
  const hidden = entry?.runs_hidden === true || unseen;
  const nothing = !entry || (runs === 0 && total === 0 && !last);
  const none = nothing && hidden;

  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" data-workload={id}>
      <div data-hue={hueFor("finding")} className="flex items-start gap-3 border-b border-line bg-raise/55 px-4 py-2.5">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[13px] font-semibold tracking-[-0.005em] break-words text-fg">{name}</span>
          {line && <span className="text-[11px] leading-[1.5] text-faint">{line}</span>}
        </span>
        <Button size="sm" variant="solid" tone="neutral" href={findingsHref} className="shrink-0">
          Findings
        </Button>
      </div>

      <div className="flex flex-col gap-4 p-4">
        {state === "reading" && <p className="text-[12px] text-faint">Reading the summary…</p>}
        {state === "pending" && <p className="text-[12px] text-faint">Not built</p>}
        {state === "error" && <p className="text-[12px] text-faint">Not read.</p>}
        {state === "ok" && none && <p className="text-[12px] text-faint" data-runs-hidden>{FINDINGS_HIDDEN}</p>}
        {state === "ok" && nothing && !none && unproduced && <p className="text-[12px] text-dim">Not built</p>}
        {state === "ok" && nothing && !none && !unproduced && <p className="text-[12px] text-faint">{scoped ? "None you can see" : "No findings recorded"}{win === "all" ? "" : " in this window"}.</p>}
        {state === "ok" && !nothing && (
          <>
            {/* Runs, findings and the last run in a row; in a card narrower than 480px the last run takes its own row below the two figures. */}
            <div className="@container/top">
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line @min-[480px]/top:grid-cols-[repeat(2,minmax(0,150px))_minmax(0,1fr)]">
                {hidden && !runs ? (
                  <span className="flex items-center bg-surface px-3 py-2.5 text-[11.5px] text-faint" data-runs-hidden>{RUNS_HIDDEN}</span>
                ) : (
                  <Cell figure={count(runs)} label={`run${runs === 1 ? "" : "s"} ${hidden ? "you can see " : ""}${WINDOW_WORDS[win]}`} />
                )}
                <Cell figure={count(total)} label={`finding${total === 1 ? "" : "s"}${hidden ? " you can see" : ""}`} href={findingsHref} title={`${name} findings`} />
                <div className="col-span-2 flex min-w-0 flex-col justify-center gap-1 bg-surface px-3 py-2.5 @min-[480px]/top:col-span-1">
                  <span className="text-[10.5px] text-faint">Last run</span>
                  {last?.id ? (
                    <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <Status tone={runStateMeta(last.state).tone}>{runStateMeta(last.state).label}</Status>
                      <span className="min-w-0 max-w-full truncate">
                        <RunLink run={last.id} />
                      </span>
                      {last.at && (
                        <span className="tnum text-[11px] text-faint" title={last.at}>
                          {shortWhen(last.at)}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="text-[11.5px] text-faint">{hidden ? RUNS_HIDDEN : "—"}</span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-[11px] font-semibold text-dim">Findings by severity</span>
              {total === 0 ? <p className="text-[12px] text-faint">{hidden ? "No findings you can see" : "No findings"} {WINDOW_WORDS[win]}.</p> : <SeverityBar counts={bySeverity} href={(s) => `${findingsHref}&severity=${s}`} />}
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-[11px] font-semibold text-dim">Findings by status</span>
              {/* One line per status below 340px, three over two up to 530px, five in a row above. */}
              <div className="@container/status">
                <div className="grid grid-cols-1 gap-px overflow-hidden rounded-md border border-line bg-line @min-[340px]/status:grid-cols-6 @min-[530px]/status:grid-cols-5">
                  {FINDING_STATUSES.map((s, i) => (
                    <div key={s} className={`grid min-w-0 @min-[530px]/status:col-span-1 ${i < 3 ? "@min-[340px]/status:col-span-2" : "@min-[340px]/status:col-span-3"}`}>
                      <Cell row figure={count(n(byStatus[s]))} label={<FindingStatusMark status={s} />} href={`${findingsHref}&status=${s}`} title={`${findingStatusMeta(s).label} findings`} />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/**
 * The summary over one window: the note when the door is not there or did not
 * answer, then a card per workload. `figures` is drawn between the two from
 * the same answer (the Dashboards board puts its row of figures there).
 */
export function OutcomesBody({ win, figures, compact = false }: { win: Win; figures?: (answer: Answer<FindingsSummary> | null) => ReactNode; /** The smaller form of the not-connected note. */ compact?: boolean }) {
  const { answer, reload } = useDoor<FindingsSummary>("findingsSummary", { query: { window: win } });
  // A card per workload the register lists (contracts/16 section 11.14), then any workload the summary names beyond it.
  const offered = useWorkloadOffers();
  const offers = offered.data ?? [];
  const entries: Entry[] = answer?.state === "ok" && Array.isArray(answer.data?.workloads) ? answer.data.workloads : [];
  const state = answer === null ? "reading" : answer.state;
  const unproduced = answer?.state === "ok" && notBuilt(notBuiltOf(answer.data), "producer");
  const scoped = answer?.state === "ok" && answer.data?.scoped === true;
  const whole = answer?.state === "ok" && answer.data?.runs_hidden === true ? answer.data.seen_whole ?? [] : null;
  const unseen = (id: string) => whole !== null && !whole.includes(id);
  const known = new Set<string>(offers.map((w) => w.id));
  const others = entries.filter((e) => e && typeof e.workload === "string" && !known.has(e.workload));

  return (
    <WorkloadOffersProvider value={offered}>
      {answer?.state === "pending" && <NotConnected door={answer.door} compact={compact} />}
      {answer?.state === "error" && (
        <Banner tone="err" title="Could not read the summary" action={<Button size="sm" variant="solid" tone="neutral" onClick={reload}>Try again</Button>}>
          {answer.message}
        </Banner>
      )}

      {figures?.(answer)}

      {offered.status === "error" && <p className="text-[11.5px] leading-[1.55] text-err">The workload register could not be read: {offered.error?.text}</p>}
      {offered.status === "unavailable" && <p className="text-[11.5px] leading-[1.55] text-faint">The workload register is not available on this service yet.</p>}
      {offered.status === "ready" && offers.length === 0 && others.length === 0 && <p className="text-[11.5px] leading-[1.55] text-faint">No security workload is registered yet.</p>}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {offers.map((w) => (
          <WorkloadCard key={w.id} id={w.id} name={w.name} line={w.line} entry={entries.find((e) => e?.workload === w.id)} state={state} win={win} unproduced={unproduced} scoped={scoped} unseen={unseen(w.id)} />
        ))}
        {others.map((e) => (
          <WorkloadCard key={e.workload} id={e.workload} name={e.workload} line="" entry={e} state={state} win={win} unproduced={unproduced} scoped={scoped} unseen={unseen(e.workload)} />
        ))}
      </div>
    </WorkloadOffersProvider>
  );
}

export function OutcomesView() {
  const [win, setWin] = useState<Win>("7d");

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-5 py-7" data-hue="red">
      <GroupHeader
        group="results"
        tab="outcomes"
        actions={
          <span className="flex items-center gap-2">
            <span className="text-[11px] font-medium text-faint">Window</span>
            <WindowPick value={win} onChange={setWin} />
          </span>
        }
      >
        Findings and runs per security workload over the window.
      </GroupHeader>

      <OutcomesBody win={win} />
    </div>
  );
}
