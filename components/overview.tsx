"use client";
import { OwnOnlyLine } from "./own-only";
import { clockHere, spanFrom } from "@/lib/when";
import { noneOf, ownOnlyOf, runsOf } from "@/lib/own-only";
import { Failure } from "./pending";
import { Named } from "./named";

import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button, RUN_STATE, Status } from "./ui";
import { DrillLink } from "./drill";
import { AttentionLinks, budgetFigures } from "./attention";
import { stamp as whenStamp } from "@/lib/when";
import { sameCut, testAppsOf, useTests, withoutTestRuns } from "@/lib/test-apps";
import { TestAppsSwitch } from "./test-apps";
import { AgentRef } from "./agent-ref";
import { useSession } from "@/lib/use-session";
import { mayAdd } from "@/lib/may-add";
import { YourApps, useOwnApps } from "./connect/own-apps";
import { useAgentLinks } from "@/lib/use-agent-links";
import { Banner } from "./overlays";
import { PageHeader } from "./section";
import { usePageFacts } from "./assistant";
import { WINDOWS, WindowPick, type Win } from "./window-pick";
import {
  fmtAge,
  fmtCount,
  fmtMoney,
  fmtMs,
  leaders,
  needsOf,
  needsPhase,
  plural,
  rankAgents,
  rankPeople,
  byApps,
  rankTools,
  spendText,
  unpricedWords,
  useFigures,
  useWaiting,
  windowWords,
  type EstateFigures,
  type Need,
  type RankRow,
  type RunMeasure,
  type ToolMeasure,
  runsHref,
} from "./overview-data";
import { Card, CardFigure, Facts, FigureBand, FigureTile, FootNote, InboxDrill, MeasureSwitch, Nothing, RankList, RunsDrill, SpendDrill, TrendBars, type DrillSpec } from "./overview-parts";

/**
 * Overview: what the estate is doing and what needs a person, on one screen.
 *
 * One window scopes every panel: the figures (runs, failed, spend), the three
 * rankings, the latency percentiles and the failure trend. Three figures are
 * about now and say so by carrying no window mark: what is running, what
 * waits at a gate, and what needs attention. Every figure is the platform's
 * own count (`GET /api/estate`, the same answer the Dashboards read); the
 * open items come from the attention queue and the approvals inbox.
 */

const DEFAULT_WINDOW: Win = "7d";

const RUN_MEASURES: { id: RunMeasure; label: string }[] = [
  { id: "runs", label: "Runs" },
  { id: "spend", label: "Spend" },
];
const TOOL_MEASURES: { id: ToolMeasure; label: string }[] = [
  { id: "calls", label: "Calls" },
  { id: "ms", label: "Time" },
];

const percent = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(part && part / whole < 0.1 ? 1 : 0)}%` : "0%");

/** "143 complete · 88 failed": the window's runs by state, the states that have any. */
function statesLine(f: EstateFigures): string {
  return Object.entries(f.runs.by_state)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${fmtCount(n)} ${(RUN_STATE[s]?.label ?? s).toLowerCase()}`)
    .join(" · ");
}

/** A tool's row opens its figures over the window, as the estate answer counts them. */
function toolDrill(f: EstateFigures, win: Win) {
  return (row: RankRow): DrillSpec | null => {
    const t = f.rank.tools.find((x) => x.tool === row.key);
    if (!t) return null;
    return {
      title: <span className="font-mono">{t.tool}</span>,
      subtitle: `Calls to this tool in ${windowWords(win)}`,
      goTo: `/explore?kind=tool_call&window=${win}`,
      body: () => (
        <Facts
          rows={[
            ["Calls", fmtCount(t.calls)],
            ["Ran", fmtCount(t.ran)],
            ["Refused by a control", fmtCount(t.refused)],
            ["Failed", fmtCount(t.failed)],
            ["Still open", fmtCount(t.open)],
            ["Time in the tool", fmtMs(t.ms)],
          ]}
        />
      ),
    };
  };
}

const PRINCIPAL_KIND: Record<string, string> = { person: "A person", key: "An API key", service: "A service", app: "An app, not a person" };

/** A person's (or a key's, or a service's) row opens what they started and spent over the window. */
function personDrill(f: EstateFigures, win: Win) {
  return (row: RankRow): DrillSpec | null => {
    const p = f.rank.people.find((x) => (x.key || "no-person") === row.key);
    if (!p) return null;
    return {
      title: row.label,
      subtitle: `Runs started and model calls made in ${windowWords(win)}`,
      goTo: "/access/users",
      body: () => (
        <Facts
          rows={[
            ["Name", p.name],
            ["Email", p.email],
            ["Kind", PRINCIPAL_KIND[p.kind] ?? p.kind],
            ["Runs started", fmtCount(p.runs)],
            ["Spend", p.cost_usd === null ? "no price set" : fmtMoney(p.cost_usd)],
            ["Calls with no price set", fmtCount(p.unpriced_calls)],
          ]}
        />
      ),
    };
  };
}

/** The console's one date format (lib/when.ts): "23 Nov 2026, 11:02 UTC". */
const dateTime = (iso: string | null | undefined) => whenStamp(iso);
/** What tells one waiting item from another of the same kind: its figures (a budget row) and its run's own suffix. */
const needSubject = (n: { run: string; item?: Parameters<typeof budgetFigures>[0] | null }) =>
  [n.item ? budgetFigures(n.item) : "", n.run ? `run …${n.run.split("-").pop()}` : ""].filter(Boolean).join(" · ");
const LINK = "focusable rounded-sm text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg";

/** An open item of the attention queue, as the queue holds it: what it is, who and which run, how long, and what clears it. */
function NeedDetail({ need }: { need: Need }) {
  const a = need.item;
  if (!a) return null;
  return (
    <>
      <Facts
        rows={[
          ["Kind", <Status key="k" tone={need.tone}>{need.kind}</Status>],
          // A budget row says its figures; the platform's sentence (amounts as 1e-06) is the title.
          ["What happened", budgetFigures(a) ? <span key="w" className="tnum" title={a.detail || undefined}>{budgetFigures(a)}</span> : a.detail ? <span key="w" className="line-clamp-2" title={a.detail}>{a.detail}</span> : ""],
          ["Agent", a.agent ? <AgentRef key="a" id={a.agent} className={LINK}>{a.agent}</AgentRef> : ""],
          ["Run", a.run ? <DrillLink key="r" href={`/runs?id=${encodeURIComponent(a.run)}`} className={`${LINK} font-mono text-[11px] break-all`}>{a.run}</DrillLink> : ""],
          // No start time given, no age: the service does not know since when.
          ...(need.age === null ? [] : [["Open for", `${fmtAge(need.age)} · since ${dateTime(a.since)}`] as [string, string]]),
          ["Deadline", a.deadline ? dateTime(a.deadline) : "none"],
          ["Severity", `${a.severity} of 10`],
          ["What clears it", a.action?.says ?? ""],
        ]}
      />
      <div className="px-4 pb-4 empty:hidden">
        <AttentionLinks item={a} />
      </div>
    </>
  );
}

export function OverviewView() {
  return (
    <Suspense>
      <Overview />
    </Suspense>
  );
}

function Overview() {
  /* The window lives in the address (`?window=30d`), so a reload or a shared link opens on the same cut. */
  const asked = useSearchParams().get("window");
  const win: Win = WINDOWS.find((w) => w.id === asked)?.id ?? DEFAULT_WINDOW;
  const [tests, setTests] = useTests();
  const setWin = (w: Win) => {
    const q = new URLSearchParams();
    if (w !== DEFAULT_WINDOW) q.set("window", w);
    if (tests) q.set("tests", "true");
    window.history.replaceState(null, "", q.size ? `/overview?${q}` : "/overview");
  };

  const { session } = useSession();
  const own = useOwnApps();
  const figures = useFigures(win, undefined, tests);
  const { gates, gatesError, attention, attentionError } = useWaiting();
  const f = figures.data;
  const [agentMeasure, setAgentMeasure] = useState<RunMeasure>("runs");
  const [toolMeasure, setToolMeasure] = useState<ToolMeasure>("calls");
  const [peopleMeasure, setPeopleMeasure] = useState<RunMeasure>("runs");
  // The clock ages are read against: stamped with each answer, so a render is a function of what was read.
  const now = figures.at || 0;

  const loading = f === null && !figures.error;
  const unread = f === null && Boolean(figures.error);
  /* An answer that came once and has failed since: the figures stay as of then, and say so. */
  const stale = f !== null && Boolean(figures.error);
  const chip = WINDOWS.find((w) => w.id === win)!.label;
  const total = f?.runs.total ?? 0;
  const state = (s: string) => f?.runs.by_state[s] ?? 0;

  const held = ownOnlyOf(f?.own_only);
  const none = held ? `none ${held.whose} in this window` : "none in this window";

  const agentLink = useAgentLinks();
  const agents = useMemo(() => (f ? leaders(rankAgents(f, agentMeasure, agentLink)) : { top: [], of: 0 }), [f, agentMeasure, agentLink]);
  const people = useMemo(() => (f ? leaders(rankPeople(f, peopleMeasure)) : { top: [], of: 0 }), [f, peopleMeasure]);
  const tools = useMemo(() => (f ? leaders(rankTools(f, toolMeasure)) : { top: [], of: 0 }), [f, toolMeasure]);
  const peak = f ? Math.max(...f.trend.failed) : 0;
  const names = useMemo(() => Object.fromEntries((f?.rank.agents ?? []).map((a) => [a.id, a.name])), [f]);

  // `now` is the figures' own clock (0 until they are read): a gate's age is unknown until then, never measured from render time.
  const needs = useMemo(() => needsOf(withoutTestRuns(attention, testAppsOf(f)) as typeof attention, gates, now), [attention, f, gates, now]);
  const oldest = f?.now.oldest_gate_since ? now - Date.parse(f.now.oldest_gate_since) : null;
  const phase = needsPhase({ attention, attentionError, gates, gatesError }, needs.length);
  const nobodyAnswered = phase === "failed";
  const latest = f?.now.last_run_at ?? null;

  usePageFacts(
    f
      ? {
          page: "Overview",
          window: win,
          runs_in_window: total,
          failed_in_window: state("failed"),
          spend_in_window_usd: f.spend.cost_usd,
          model_calls_with_no_price: f.spend.unpriced_calls,
          running_now: f.now.running,
          awaiting_approval: f.now.waiting,
          p50_ms: f.latency?.p50 ?? null,
          p95_ms: f.latency?.p95 ?? null,
          open_attention_items: needs.length,
        }
      : null,
  );

  /** What a ranking says in place of rows (null when it has rows to show): `none` is what it says of a window that gives it nothing. */
  const noRows = (has: boolean, none: string) => {
    if (loading) return <Nothing>Reading the figures.</Nothing>;
    if (unread) return <Nothing>The figures could not be read.</Nothing>;
    if (!total && !has) return <Nothing>{latest ? `No ${runsOf(held)} in ${windowWords(win)}.` : `No ${runsOf(held)} yet.`}</Nothing>;
    return has ? null : <Nothing>{none}</Nothing>;
  };
  const sub = (said: string) => (loading ? "reading the figures" : unread ? "figures not read" : said);

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-5 py-7" data-hue="blue">
      <PageHeader
        title="Overview"
        action={
          <span className="flex flex-col items-end gap-1">
            <span className="text-[10px] text-faint" title="Every panel on the page follows this window">Window</span>
            <WindowPick value={win} onChange={setWin} />
            <TestAppsSwitch apps={testAppsOf(f)} on={tests} onChange={setTests} />
          </span>
        }
      >
        What the estate is doing and what is waiting on a person.
      </PageHeader>

      {held && <OwnOnlyLine own={held} none={!latest} />}
      <YourApps {...own} />
      {unread && (
        <Banner tone="err" title="The figures could not be read">
          {figures.error}
        </Banner>
      )}
      {stale && (
        <Banner tone="err" title={`The figures stopped answering; shown as of ${clockHere(figures.at)}`}>
          {figures.error}
        </Banner>
      )}
      {gatesError && gates !== null && (
        <Banner tone="err" title="The approvals inbox stopped answering">
          {gatesError}
        </Banner>
      )}
      {f && !latest && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface px-3 py-2">
          <p className="min-w-0 grow text-[12px] leading-[1.5] text-dim">{held ? `No ${runsOf(held)} yet.` : "No agent has run on this deployment yet."}</p>
          {mayAdd(session) && own.apps?.length === 0 && (
            <Button size="sm" variant="solid" tone="ink" href="/workloads?onboard=1">
              Add your app
            </Button>
          )}
        </div>
      )}
      {f && latest && total === 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface px-3 py-2">
          <p className="min-w-0 grow text-[12px] leading-[1.5] text-dim">
            No {runsOf(held)} in {windowWords(win)} · latest {fmtAge(now - Date.parse(latest))} ago
          </p>
          <Button size="sm" variant="solid" tone="ink" onClick={() => setWin("all")}>
            Show all runs
          </Button>
        </div>
      )}

      {/* ── figures ── */}
      <FigureBand>
          <FigureTile
            label="Runs"
            chip={chip}
            href={runsHref({ win, tests })}
            value={f ? fmtCount(total) : null}
            off={unread}
            sub={sub(total ? `${fmtCount(state("done"))} complete` : none)}
            drill={f && { title: `Runs in ${windowWords(win)}`, subtitle: statesLine(f) || `No ${runsOf(held)} in this window`, size: "xl", body: () => <RunsDrill win={win} tests={tests} names={names} none={`No ${runsOf(held)} in ${windowWords(win)}.`} /> }}
          />
          <FigureTile
            label="Running now"
            href={runsHref({ win: "all", tests, state: "running" })}
            value={f ? fmtCount(f.now.running) : null}
            off={unread}
            tone={f?.now.running ? "run" : undefined}
            sub={sub(f?.now.running ? "in flight" : held ? "none you can see" : "nothing in flight")}
            drill={f && { title: "Running now", subtitle: "Runs in the running state, any window", size: "xl", body: () => <RunsDrill win="all" tests={tests} state="running" names={names} none={held ? `No ${runsOf(held)} running now.` : "Nothing is running."} /> }}
          />
          {/* The inbox's total, as /approvals lists it (the estate counts it as GET /api/inbox/counts does): read with the other figures, no request of its own. */}
          <FigureTile
            label="Awaiting approval"
            href="/approvals"
            value={f ? (f.now.waiting === null ? "Unknown" : fmtCount(f.now.waiting)) : null}
            off={unread}
            tone={f?.now.waiting ? "warn" : undefined}
            sub={sub(f?.now.waiting === null ? "this service does not count its inbox" : f?.now.waiting ? [f.now.at_gate ? `${plural(f.now.at_gate, "run gate")}` : "", oldest !== null ? `oldest gate ${fmtAge(oldest)}` : ""].filter(Boolean).join(" · ") || "in the approvals inbox" : held ? "none you can see" : "nothing waiting")}
            drill={f && { title: "Awaiting approval", subtitle: "Everything in the approvals inbox: run gates, attachments, policy changes and the rest", size: "xl", body: () => <InboxDrill none="Nothing is waiting for a person." /> }}
          />
          <FigureTile
            label="Failed"
            chip={chip}
            href={runsHref({ win, tests, state: "failed" })}
            value={f ? fmtCount(state("failed")) : null}
            off={unread}
            tone={state("failed") ? "err" : undefined}
            sub={sub(total ? [`${percent(state("failed"), total)} of runs`, state("killed") ? `${fmtCount(state("killed"))} killed` : ""].filter(Boolean).join(" · ") : none)}
            drill={f && { title: `Failed runs in ${windowWords(win)}`, subtitle: total ? `${percent(state("failed"), total)} of ${plural(total, "run")}` : `No ${runsOf(held)} in this window`, size: "xl", body: () => <RunsDrill win={win} tests={tests} state="failed" names={names} none={`No run failed in ${windowWords(win)}.`} /> }}
          />
          <FigureTile
            label="Spend"
            chip={chip}
            href={sameCut(`/finops?window=${win}`, { tests })}
            value={f ? spendText(f.spend) : null}
            off={unread}
            sub={sub(!f?.spend.calls ? (held ? `no ${runsOf(held)} called a model` : "no model call in this window") : f.spend.unpriced_calls ? unpricedWords(f.spend) : `across ${plural(f.spend.calls, "model call")}`)}
            drill={f && { title: `Spend in ${windowWords(win)}`, subtitle: "What the model calls were costed at", body: () => <SpendDrill f={f} /> }}
          />
      </FigureBand>

      {/* ── rankings, then latency, failures and what needs a person: three across, two across on a narrow window, one on a phone ── */}
      <div className="@container">
        <div className="grid grid-cols-1 gap-5 @min-[640px]:grid-cols-2 @min-[960px]:grid-cols-3">
          <Card
            title="Top agents"
            action={<MeasureSwitch label="Rank agents by" value={agentMeasure} onChange={setAgentMeasure} options={RUN_MEASURES} />}
            footer={
              <>
                <FootNote>{agents.top.length ? `${agents.top.length} of ${plural(agents.of, "agent")}` : "By runs or spend"}</FootNote>
                <Button size="sm" href="/workloads">
                  View all
                </Button>
              </>
            }
          >
            {noRows(agents.top.length > 0, f?.spend.unpriced_calls ? "No price set." : "No spend recorded in this window.") ?? (
              <RankList rows={agents.top} format={agentMeasure === "runs" ? fmtCount : fmtMoney} measure={agentMeasure === "runs" ? "runs" : "spent"} />
            )}
          </Card>

          <Card
            title="Top tools"
            action={<MeasureSwitch label="Rank tools by" value={toolMeasure} onChange={setToolMeasure} options={TOOL_MEASURES} />}
            footer={
              <>
                <FootNote>{tools.top.length ? `${tools.top.length} of ${plural(tools.of, "tool")}` : "By calls, or time in the tool"}</FootNote>
                <Button size="sm" href={`/explore?kind=tool_call&window=${win}`}>
                  View all
                </Button>
              </>
            }
          >
            {noRows(tools.top.length > 0, "No tool was called in this window.") ?? (
              <RankList rows={tools.top} format={toolMeasure === "calls" ? fmtCount : fmtMs} measure={toolMeasure === "calls" ? "calls" : "in the tool"} drill={f ? toolDrill(f, win) : undefined} />
            )}
          </Card>

          <Card
            title="Top people"
            action={<MeasureSwitch label="Rank people by" value={peopleMeasure} onChange={setPeopleMeasure} options={RUN_MEASURES} />}
            footer={
              <>
                <FootNote>{people.top.length ? `${people.top.length} of ${plural(people.of, "person", "people")}, keys and services included` : "Who started the runs and made the calls"}{f && byApps(f) ? `; ${plural(byApps(f), "run")} started by apps` : ""}</FootNote>
                <Button size="sm" href="/access/users">
                  View all
                </Button>
              </>
            }
          >
            {noRows(people.top.length > 0, peopleMeasure === "runs" ? "No run was started by a person." : f?.spend.unpriced_calls ? "No price set." : "No spend recorded in this window.") ?? (
              <RankList rows={people.top} format={peopleMeasure === "runs" ? fmtCount : fmtMoney} measure={peopleMeasure === "runs" ? "runs" : "spent"} drill={f ? personDrill(f, win) : undefined} />
            )}
          </Card>

          <Card
            title="Latency"
            meta="run duration"
            footer={
              <>
                <FootNote>{f?.latency ? plural(f.latency.runs, "ended run") : "Ended runs"}</FootNote>
                <Button size="sm" href="/runs">
                  View runs
                </Button>
              </>
            }
          >
            {unread ? (
              <Nothing>The figures could not be read.</Nothing>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-4 px-4 pt-4 pb-3">
                  <CardFigure label="p50" value={f?.latency ? fmtMs(f.latency.p50) : "—"} />
                  <CardFigure label="p95" value={f?.latency ? fmtMs(f.latency.p95) : "—"} />
                  <CardFigure label="Slowest" value={f?.latency ? fmtMs(f.latency.max) : "—"} />
                </div>
                {!f?.latency && (
                  <p className="px-4 pb-4 text-[12px] leading-[1.55] text-faint">
                    {loading ? "Reading the figures." : total ? "No run has ended in this window." : latest ? `No ${runsOf(held)} in ${windowWords(win)}.` : `No ${runsOf(held)} yet.`}
                  </p>
                )}
              </>
            )}
          </Card>

          <Card
            title="Failed runs"
            meta={f ? `per ${f.trend.unit}` : undefined}
            footer={
              <>
                <FootNote>{total ? `${fmtCount(state("failed"))} of ${plural(total, "run")} failed` : "Runs that ended in the failed state"}</FootNote>
                <Button size="sm" href="/runs">
                  View runs
                </Button>
              </>
            }
          >
            {unread || !f ? (
              <Nothing>{unread ? "The figures could not be read." : "Reading the figures."}</Nothing>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-4 px-4 pt-4 pb-3">
                  <CardFigure label="Failure rate" value={total ? percent(state("failed"), total) : "—"} tone={state("failed") ? "err" : undefined} />
                  <CardFigure label={`Most in one ${f.trend.unit === "30 days" ? "span" : f.trend.unit}`} value={total ? fmtCount(peak) : "—"} />
                </div>
                {state("failed") > 0 ? (
                  <div className="px-4 pb-4">
                    <TrendBars points={f.trend.failed} from={spanFrom(Date.parse(f.trend.from), f.trend.unit)} to="now" />
                  </div>
                ) : (
                  <p className="px-4 pb-4 text-[12px] leading-[1.55] text-faint">{total ? `No run failed in ${windowWords(win)}.` : latest ? `No ${runsOf(held)} in ${windowWords(win)}.` : `No ${runsOf(held)} yet.`}</p>
                )}
              </>
            )}
          </Card>

          <Card
            title="Needs attention"
            hue="approval"
            meta={needs.length ? `${fmtCount(needs.length)} open` : undefined}
            footer={
              <>
                <FootNote>{needs.length > 5 ? `5 of ${fmtCount(needs.length)}, most urgent first` : attentionError && !nobodyAnswered ? "The attention queue was not read" : "Open items and pending gates"}</FootNote>
                <Button size="sm" href="/control">
                  Control
                </Button>
                <Button size="sm" href="/approvals">
                  Approvals
                </Button>
              </>
            }
          >
            {nobodyAnswered ? (
              <div className="flex flex-col gap-2 p-4">
                {attentionError && <Failure what="The attention queue could not be read" message={attentionError} />}
                {gatesError && <Failure what="The approvals inbox could not be read" message={gatesError} />}
              </div>
            ) : phase === "reading" ? (
              <Nothing>Reading the attention queue.</Nothing>
            ) : phase === "failed-empty" ? (
              <div className="flex flex-col gap-2 p-4">
                {attentionError && <Failure what="The attention queue could not be read" message={attentionError} />}
                {gatesError && <Failure what="The approvals inbox could not be read" message={gatesError} />}
              </div>
            ) : phase === "none" ? (
              // The inbox counts more than gates and alerts (attachments, policy changes and the rest): say where those wait.
              <Nothing>{f?.now.waiting ? `No alert or run gate needs a person. ${plural(f.now.waiting, "request")} wait${f.now.waiting === 1 ? "s" : ""} in Approvals.` : noneOf(held, "Nothing is waiting on a person.")}</Nothing>
            ) : (
              <ul className="flex flex-col px-4 py-1">
                {needs.slice(0, 5).map((n) => {
                  const face = "focusable -mx-2 grid min-h-9 grid-cols-[minmax(0,5.5rem)_minmax(0,1fr)_auto] items-center gap-3 rounded-sm px-2 py-1 hover:bg-raise/50";
                  // Items of one kind share their sentence: a second line says what tells each apart (its figures, its run).
                  const subject = needSubject(n);
                  const inner = (
                    <>
                      <span className="min-w-0 overflow-hidden" title={n.kind}>
                        <Status tone={n.tone}>{n.kind}</Status>
                      </span>
                      <span className="flex min-w-0 flex-col" title={`${n.title}${n.agent ? ` · ${n.agent}` : ""}${n.run ? ` · ${n.run}` : ""}`}>
                        <span className="truncate text-[12px] text-mist">
                          {n.title}
                          {n.agent && <span className="text-faint"> · <Named id={n.agent} /></span>}
                        </span>
                        {subject && <span className="tnum truncate font-mono text-[10.5px] text-faint">{subject}</span>}
                      </span>
                      <span className="tnum text-right font-mono text-[11px] text-dim">{n.age === null ? (n.item ? "" : "age unknown") : fmtAge(n.age)}</span>
                    </>
                  );
                  return (
                    <li key={n.id} className="border-b border-line last:border-0">
                      {/* A gate opens the approvals card with its run picked out; any other item opens as the queue holds it, Go to page where it is cleared. */}
                      {n.item && n.item.kind !== "gate" ? (
                        <DrillLink href={n.href} className={face} title={n.title} subtitle={`${n.kind}${n.agent ? ` · ${n.agent}` : ""}`} size="md" modal={() => <NeedDetail need={n} />}>
                          {inner}
                        </DrillLink>
                      ) : (
                        <DrillLink href="/approvals" label={n.run || undefined} className={face}>
                          {inner}
                        </DrillLink>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
