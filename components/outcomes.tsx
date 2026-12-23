"use client";

import { FINDINGS_HIDDEN, NONE_SEEN, RUNS_HIDDEN } from "@/lib/runs-hidden";
import { useState, type ReactNode } from "react";
import { Button, Status, Tag } from "./ui";
import { OwnOnlyLine } from "./own-only";
import { ownOnlyOf } from "@/lib/own-only";
import { stamp } from "@/lib/when";
import { Banner } from "./overlays";
import { GroupHeader } from "./page-tabs";
import { WindowPick, type Win } from "./window-pick";
import { NotConnected, useDoor } from "./pending";
import { notBuilt, notBuiltOf } from "@/lib/not-built";
import { FINDING_STATUSES, FindingStatusMark, FindingsDrillLink, RunLink, SeverityBar, WorkloadOffersProvider, count, findingStatusMeta, runStateMeta, shortWhen } from "./finding-marks";
import { useWorkloadOffers } from "@/lib/workloads";
import { hueFor } from "@/lib/hue";
import { sameCut, testAppsOf, useTests } from "@/lib/test-apps";
import { TestAppsSwitch } from "./test-apps";
import { AppRunsLink } from "./app-runs-link";
import { type Answer, type FindingsSummary } from "@/lib/api/pending";

/**
 * The Results summary (feature 2.4): each app over a time window. One card per app: how many runs it started, its last
 * run and how it ended, its findings by severity and by where each stands. Every run is under the app that ran, with
 * the use cases it ran for as a label, and a finding reported by several runs is one finding.
 *
 * Every figure is `GET /api/findings/summary`'s, and opens exactly the records it counts: the link carries the card's
 * app, window and test-app choice. An app that has never reported a finding says "Not reported by the app", never 0;
 * a status is a person's decision, so a 0 there is a true 0.
 *
 * A use case the register offers that no app here ran for has a card saying nothing is recorded.
 *
 * The body (`OutcomesBody`) is drawn twice: as the Summary tab of Results, and as the Workload results board on
 * Dashboards. It reads the door itself, so both show the same figures for the same window.
 */

type Entry = FindingsSummary["workloads"][number];

const WINDOW_WORDS: Record<Win, string> = {
  "24h": "in the last 24 hours",
  "7d": "in the last 7 days",
  "30d": "in the last 30 days",
  "90d": "in the last 90 days",
  all: "on record",
};

export const NOT_REPORTED = "Not reported by the app";
/** In place of a number: the app ran, and the reader may see none of its runs. */
export const RUNS_NOT_SEEN = RUNS_HIDDEN;

const CELL = "flex min-w-0 flex-col gap-1.5 bg-surface px-3 py-2.5";
const FIGURE = "tnum text-[17px] leading-none font-semibold tracking-[-0.01em] text-fg";
const LABEL = "text-[10.5px] text-faint";

function Cell({ figure, label, href, title, row = false }: { figure: string; label: React.ReactNode; /** The findings the figure counts, as an href to the Findings page: opened in a modal titled `title`. */ href: string; title: string; /** In the by-status grid: when that grid is narrower than 340px the figure sits on the right of its label, one line per status. */ row?: boolean }) {
  return (
    <FindingsDrillLink href={href} title={title} className={`focusable ${CELL} hover:bg-raise/50 ${row ? "@max-[339px]/status:flex-row-reverse @max-[339px]/status:items-center @max-[339px]/status:justify-between @max-[339px]/status:py-2" : ""}`}>
      <span className={FIGURE}>{figure}</span>
      <span className={LABEL}>{label}</span>
    </FindingsDrillLink>
  );
}

function CardShell({ id, name, tag, line, action, children }: { id: string; name: string; tag?: string; line: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" data-workload={id}>
      <div data-hue={hueFor("finding")} className="flex items-start gap-3 border-b border-line bg-raise/55 px-4 py-2.5">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2 text-[13px] font-semibold tracking-[-0.005em] break-words text-fg">
            {name}
            {tag && <Tag>{tag}</Tag>}
          </span>
          {line && <span className="text-[11px] leading-[1.5] break-words text-faint">{line}</span>}
        </span>
        {action}
      </div>
      <div className="flex flex-col gap-4 p-4">{children}</div>
    </section>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => <p className="text-[12px] text-faint">{children}</p>;

/** An app the reader does not see whole: what is not listed for it is not "none". */
export const unseenIn = (s: FindingsSummary | null, app: string): boolean => s?.runs_hidden === true && !(s.seen_whole ?? []).includes(app);

/** One app's figures. */
export function WorkloadCard({ entry, win, tests = false, twin = false, partial = false }: { entry: Entry; win: Win; tests?: boolean; /** The reader does not see every run and finding of this app. */ partial?: boolean; /** Another card has this name: the id tells them apart. */ twin?: boolean }) {
  const cut = { win, tests };
  const findings = (more = "") => sameCut(`/findings?agent=${encodeURIComponent(entry.workload)}${more}`, cut);
  const uses = entry.use_cases.map((u) => u.name).join(", ");
  const last = entry.last_run;
  const said = Object.entries(entry.verdicts).sort(([a], [b]) => Number(!a) - Number(!b) || a.localeCompare(b));
  return (
    <CardShell
      id={entry.workload}
      name={entry.name}
      tag={entry.retired ? "Retired" : undefined}
      line={[twin ? entry.workload : "", entry.retired ? `Since ${stamp(entry.retired)}` : "", uses ? `Use case: ${uses}` : "", entry.test_app ? "Test app" : ""].filter(Boolean).join(" · ")}
      action={
        <Button size="sm" variant="solid" tone="neutral" href={findings()} className="shrink-0">
          Findings
        </Button>
      }
    >
      {/* Runs, findings and the last run in a row; in a card narrower than 480px the last run takes its own row below the two figures. */}
      <div className="@container/top">
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line @min-[480px]/top:grid-cols-[repeat(2,minmax(0,150px))_minmax(0,1fr)]">
          {entry.runs === null ? (
            <span className={CELL} data-runs-hidden>
              <span className="text-[12px] leading-[1.3] font-medium text-dim">{RUNS_NOT_SEEN}</span>
              <span className={LABEL}>started by others</span>
            </span>
          ) : (
          <AppRunsLink app={entry.workload} name={entry.name} win={win} tests={tests} className={`focusable ${CELL} hover:bg-raise/50`}>
            <span className={FIGURE}>{count(entry.runs)}</span>
            <span className={LABEL}>{`run${entry.runs === 1 ? "" : "s"} ${entry.runs_hidden ? "you can see " : ""}${WINDOW_WORDS[win]}`}</span>
          </AppRunsLink>
          )}
          {entry.reported ? (
            <Cell figure={count(entry.findings)} label={`finding${entry.findings === 1 ? "" : "s"}${partial ? " you can see" : ""}`} href={findings()} title={`${entry.name}: findings`} />
          ) : (
            <span className={CELL} {...(partial ? {} : { "data-not-reported": true })}>
              <span className="text-[12px] leading-[1.3] font-medium text-dim">{partial ? "None you can see" : NOT_REPORTED}</span>
              <span className={LABEL}>findings</span>
            </span>
          )}
          <div className="col-span-2 flex min-w-0 flex-col justify-center gap-1 bg-surface px-3 py-2.5 @min-[480px]/top:col-span-1">
            <span className={LABEL}>{entry.last_run_hidden && last?.id ? "Last run you can see" : "Last run"}</span>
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
              <span className="text-[11.5px] text-faint">{entry.last_run_hidden ? "Not one you can see" : "No run on record"}</span>
            )}
          </div>
        </div>
      </div>

      {entry.reported && (
        <>
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-semibold text-dim">Findings by severity</span>
            {entry.findings === 0 ? <Quiet>{partial ? "No findings you can see" : "No findings"} {WINDOW_WORDS[win]}.</Quiet> : <SeverityBar counts={entry.by_severity} href={(s) => findings(`&severity=${s}`)} />}
          </div>

          {entry.findings > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5" data-app-verdicts>
              <span className="text-[11px] font-semibold text-dim">The app&rsquo;s own verdict</span>
              {said.map(([word, n]) => (
                <FindingsDrillLink key={word || "-"} href={findings(`&verdict=${encodeURIComponent(word || "-")}`)} title={`${entry.name}: ${word || NOT_REPORTED}`} className="focusable flex items-center gap-1.5 rounded-sm hover:underline max-sm:min-h-8">
                  <span className="text-[11px] text-dim">{word ? word[0].toUpperCase() + word.slice(1) : NOT_REPORTED}</span>
                  <span className="tnum text-[11.5px] font-semibold text-fg">{count(n)}</span>
                </FindingsDrillLink>
              ))}
            </div>
          )}

          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-semibold text-dim">Status, as people set it here</span>
            {/* One line per status below 340px, three over two up to 530px, five in a row above. */}
            <div className="@container/status">
              <div className="grid grid-cols-1 gap-px overflow-hidden rounded-md border border-line bg-line @min-[340px]/status:grid-cols-6 @min-[530px]/status:grid-cols-5">
                {FINDING_STATUSES.map((s, i) => (
                  <div key={s} className={`grid min-w-0 @min-[530px]/status:col-span-1 ${i < 3 ? "@min-[340px]/status:col-span-2" : "@min-[340px]/status:col-span-3"}`}>
                    <Cell row figure={count(entry.by_status[s] ?? 0)} label={<FindingStatusMark status={s} />} href={findings(`&status=${s}`)} title={`${entry.name}: ${findingStatusMeta(s).label}`} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </CardShell>
  );
}

/** The summary's answer with the figures every card needs, or null: an answer without them is not read as zeros. */
export function summaryOf(answer: Answer<FindingsSummary> | null): FindingsSummary | null {
  if (answer?.state !== "ok") return null;
  const d = answer.data;
  return d && Array.isArray(d.workloads) && d.totals && d.workloads.every((w) => w && typeof w.workload === "string" && (typeof w.runs === "number" || (w.runs === null && w.runs_hidden === true)) && typeof w.reported === "boolean" && w.by_severity && w.by_status) ? d : null;
}

/**
 * The summary over one window: the note when the door is not there or did not
 * answer, then a card per app. `figures` is drawn between the two from
 * the same answer (the Dashboards board puts its row of figures there).
 */
export function OutcomesBody({ win, figures, compact = false }: { win: Win; figures?: (summary: FindingsSummary | null, answer: Answer<FindingsSummary> | null, tests: boolean) => ReactNode; /** The smaller form of the not-connected note. */ compact?: boolean }) {
  const [tests, setTests] = useTests();
  const { answer, reload } = useDoor<FindingsSummary>("findingsSummary", { query: { window: win, ...(tests ? { tests: "true" } : {}) } });
  const summary = summaryOf(answer);
  const offered = useWorkloadOffers();
  const unproduced = answer?.state === "ok" && notBuilt(notBuiltOf(answer.data), "producer");
  const entries = summary?.workloads ?? [];
  const apps = testAppsOf(answer?.state === "ok" ? answer.data : null);
  // A use case no app here ran for keeps a card, so it is not missing without a word; a hidden test app does not.
  const held = new Set([...entries.flatMap((e) => [e.workload as string, ...e.use_cases.map((u) => u.id)]), ...(tests ? [] : (apps?.ids ?? []))]);
  const idle = summary || answer === null ? (offered.data ?? []).filter((w) => !held.has(w.id)) : [];

  const own = ownOnlyOf(summary?.own_only);
  const names = entries.map((e) => e.name);

  return (
    <WorkloadOffersProvider value={offered}>
      {own && <OwnOnlyLine own={own} />}
      {answer?.state === "pending" && <NotConnected door={answer.door} compact={compact} />}
      {(answer?.state === "error" || (answer?.state === "ok" && !summary)) && (
        <Banner tone="err" title="Could not read the summary" action={<Button size="sm" variant="solid" tone="neutral" onClick={reload}>Try again</Button>}>
          {answer.state === "error" ? answer.message : "The service answered without the figures of each app."}
        </Banner>
      )}
      <TestAppsSwitch apps={apps} on={tests} onChange={setTests} />

      {figures?.(summary, answer, tests)}

      {offered.status === "error" && <p className="text-[11.5px] leading-[1.55] text-err">The workload register could not be read: {offered.error?.text}</p>}
      {answer === null && idle.length === 0 && <Quiet>Reading the summary…</Quiet>}
      {unproduced && <Quiet>Not built</Quiet>}
      {summary && !unproduced && entries.length === 0 && idle.length === 0 && <Quiet>{summary.runs_hidden ? NONE_SEEN : `${summary.scoped ? "None you can see" : "Nothing recorded"}${win === "all" ? "" : " in this window"}.`}</Quiet>}

      {!unproduced && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {entries.map((e) => (
            <WorkloadCard key={e.workload} entry={e} win={win} tests={tests} twin={names.filter((n) => n === e.name).length > 1} partial={unseenIn(summary, e.workload)} />
          ))}
          {idle.map((w) => (
            <CardShell key={w.id} id={w.id} name={w.name} line={w.line}>
              <Quiet>{!summary ? "Reading the summary…" : unseenIn(summary, w.id) ? <span data-runs-hidden>{FINDINGS_HIDDEN}</span> : `${summary.scoped || own ? "No runs or findings you can see" : "No runs or findings"} ${WINDOW_WORDS[win]}.`}</Quiet>
            </CardShell>
          ))}
        </div>
      )}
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
        Runs and findings of each app over the window. The same finding in several runs counts once, if the app reports it in the same words and details.
      </GroupHeader>

      <OutcomesBody win={win} />
    </div>
  );
}
