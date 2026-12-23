"use client";

import { OwnOnlyLine } from "./own-only";
import { ownOnlyOf } from "@/lib/own-only";
import { Suspense, lazy, useMemo, type ReactNode } from "react";
import { appName, useNames } from "@/lib/names";
import { useSearchParams } from "next/navigation";
import { Button, Meter, RUN_STATE } from "./ui";
import Link from "next/link";
import { DrillLink, DrillTable } from "./drill";
import { ControlRef, resolveControl } from "./control-ref";
import { AgentRef } from "./agent-ref";
import { useAgentLinks } from "@/lib/use-agent-links";
import { SEVERITIES } from "@/lib/api/pending";
import { FindingsDrillLink, findingsFilterLine, useWorkloadName } from "./finding-marks";
import { Banner } from "./overlays";
import { PageHeader } from "./section";
import { usePageFacts } from "./assistant";
import { WINDOWS, WindowPick, type Win } from "./window-pick";
import { NOT_REPORTED, OutcomesBody, RUNS_NOT_SEEN } from "./outcomes";
import { AppRunsLink } from "./app-runs-link";
import { TestAppsSwitch } from "./test-apps";
import { sameCut, testAppsOf, useTests } from "@/lib/test-apps";
import { stamp as whenStamp } from "@/lib/when";
import { fmtAge, fmtCount, fmtMoney, leaders, plural, spendText, unpricedWords, figuresLack, useFigures, useWaiting, windowWords, runsHref, type EstateFigures, type RankRow } from "./overview-data";
import { Card, CardFigure, DrillSection, Facts, FigureBand, FigureTile, FootNote, Nothing, RankList, RunsDrill, SpendDrill, TrendBars, type DrillSpec } from "./overview-parts";
import { rankControls, rankRefusals, resultTotals, spendByAgent, spendByModel, windowDays } from "./dashboards-data";
import { notBuilt, notBuiltOf } from "@/lib/not-built";
import { BoardNote, BoardSwitch, CloudFindingsCard, ValueBars } from "./dashboards-parts";
import type { Answer, FindingsSummary } from "@/lib/api/pending";

/**
 * Dashboards: three fixed boards, and no chart builder.
 *
 *   Security posture   what waits on a person, what was refused or killed,
 *                      the lockdown, the controls that fired, the runs that failed
 *   Cost               spend over the window, by agent and by model, and
 *                      where it stands against the budget
 *   Workload results   the Results summary: findings by severity and status
 *                      for each workload
 *
 * A board holds no record of its own. The security posture and cost boards
 * show the platform's own counts for the window (`GET /api/estate`, the
 * answer the Overview reads too), so a figure here and on the Overview is
 * the same number; the results board reads the findings summary. The board and the window live in the
 * address (`?board=cost&window=30d`), so a reload or a shared link opens on
 * the same board over the same cut.
 */

type Board = "security" | "cost" | "results";

const BOARDS: { id: Board; label: string; line: string }[] = [
  { id: "security", label: "Security posture", line: "Run gates waiting, refused calls and failed runs." },
  { id: "cost", label: "Cost", line: "Model spend by agent and model, against the budget." },
  { id: "results", label: "Workload results", line: "What each security workload found over the window." },
];

const DEFAULT_BOARD: Board = "security";
const DEFAULT_WINDOW: Win = "7d";

const percent = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(part && part / whole < 0.1 ? 1 : 0)}%` : "0%");
const stamp = (t: number, unit: string) =>
  unit === "hour" ? new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
/** A small amount with its cents kept: a cost per run is often under a cent. */
const fmtSmall = (c: number) => (c > 0 && c < 0.01 ? `$${c.toFixed(4)}` : fmtMoney(c));
const fmtTokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(Math.round(n)));
/** No budget over the whole deployment: said of that alone, because apps have limits of their own. */
const NO_BUDGET = (
  <>
    No budget is set for the whole deployment. Each app&apos;s own limit, and what it used, is under{" "}
    <Link href="/guardian" className="focusable rounded-sm text-fg underline">
      Run limits
    </Link>
    ; a budget for the deployment is set on the Costs page.
  </>
);

const PERIOD_WORDS = { day: "24 hours", week: "7 days", month: "30 days" } as const;

/** The findings an href to the Findings page names, as the Findings page reads them; loaded when a tile first opens it. */
const FindingsDrill = lazy(() => import("./findings").then((m) => ({ default: m.FindingsDrill })));

function FindingsBody({ href }: { href: string }) {
  return (
    <Suspense fallback={<Nothing>Reading the findings.</Nothing>}>
      <FindingsDrill href={href} />
    </Suspense>
  );
}

function findingsBody(href: string) {
  return function FindingsTileBody() {
    return <FindingsBody href={href} />;
  };
}

/** "143 complete · 88 failed": a window's runs by state, the states that have any. */
function statesLine(f: EstateFigures): string {
  return Object.entries(f.runs.by_state)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${fmtCount(n)} ${(RUN_STATE[s]?.label ?? s).toLowerCase()}`)
    .join(" · ");
}

const dateTime = (iso: string | null | undefined) => whenStamp(iso);
const LINK = "focusable rounded-sm text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg";

/** A spend figure: the priced sum with the unpriced calls said apart, or "no price set" when none was priced. */
const costWords = (c: number | null, unpriced: number) => (c === null ? "no price set" : `${fmtMoney(c)}${unpriced ? ` + ${unpriced} unpriced` : ""}`);

/** The calls refused over the window, by agent and by control, as the estate answer counts them. */
function RefusalsDrill({ f, names }: { f: EstateFigures; names: Record<string, string> }) {
  return (
    <>
      <Facts
        rows={[
          ["Refused calls", fmtCount(f.refusals.total)],
          ["In runs", fmtCount(f.refusals.runs)],
        ]}
      />
      <DrillSection title="By agent">
        <DrillTable
          columns={[
            { label: "Agent", cell: (a) => <AgentRef id={a.agent} className={LINK}>{names[a.agent] ?? a.agent}</AgentRef> },
            { label: "Refused", cell: (a) => fmtCount(a.count), right: true },
          ]}
          rows={[...f.refusals.by_agent].sort((a, b) => b.count - a.count)}
          keyOf={(a) => a.agent}
          empty="No call was refused in this window."
        />
      </DrillSection>
      <DrillSection title="By control">
        <DrillTable
          columns={[
            { label: "Control", cell: (c) => (resolveControl(c.control) ? <ControlRef control={c.control} size="md" /> : <span className="font-mono text-[11px]">{c.control}</span>) },
            { label: "Refused", cell: (c) => fmtCount(c.count), right: true },
          ]}
          rows={[...f.refusals.by_control].sort((a, b) => b.count - a.count)}
          keyOf={(c) => c.control}
          empty="No control refused a call in this window."
        />
      </DrillSection>
    </>
  );
}

/** A control's row: the register's statement for it, and how often it fired over the window. */
function controlDrill(win: Win) {
  return (row: RankRow): DrillSpec => {
    const c = resolveControl(row.key);
    return {
      title: row.label,
      subtitle: `Times it fired in ${windowWords(win)}`,
      body: () => (
        <Facts
          rows={[
            ["Control", c ? <ControlRef key="c" control={row.key} size="md" /> : ""],
            ["Statement", c?.statement ?? ""],
            ["Fired", fmtCount(row.value)],
            ["Journalled as", <span key="j" className="font-mono text-[11px]">{row.key}</span>],
          ]}
        />
      ),
    };
  };
}

/** A model's row: its calls, tokens and cost over the window. */
function modelDrill(f: EstateFigures, win: Win) {
  return (row: RankRow): DrillSpec | null => {
    const m = f.rank.models.find((x) => x.model === row.key);
    if (!m) return null;
    return {
      title: <span className="font-mono">{m.model}</span>,
      subtitle: `Model calls in ${windowWords(win)}`,
      goTo: "/finops",
      body: () => (
        <Facts
          rows={[
            ["Calls", fmtCount(m.calls)],
            ["Tokens", fmtCount(m.tokens)],
            ["Cost", costWords(m.cost_usd, m.unpriced_calls)],
            ["Calls with no price set", fmtCount(m.unpriced_calls)],
          ]}
        />
      ),
    };
  };
}

/** The cards of a board: one across, two, then four on a wide window. */
function CardGrid({ children }: { children: ReactNode }) {
  return (
    <div className="@container">
      <div className="grid grid-cols-1 gap-5 @min-[640px]:grid-cols-2 @min-[1360px]:grid-cols-4">{children}</div>
    </div>
  );
}

export function DashboardsView() {
  return (
    <Suspense>
      <Dashboards />
    </Suspense>
  );
}

function Dashboards() {
  const params = useSearchParams();
  const board: Board = BOARDS.find((b) => b.id === params.get("board"))?.id ?? DEFAULT_BOARD;
  const win: Win = WINDOWS.find((w) => w.id === params.get("window"))?.id ?? DEFAULT_WINDOW;
  const [tests, setTests] = useTests();
  const address = (b: Board, w: Win) => {
    const q = new URLSearchParams();
    if (tests) q.set("tests", "true");
    if (b !== DEFAULT_BOARD) q.set("board", b);
    if (w !== DEFAULT_WINDOW) q.set("window", w);
    return q.size ? `/dashboards?${q}` : "/dashboards";
  };
  /* A board is a place (Back returns to the one before); the window is a setting of it. */
  const setBoard = (b: Board) => window.history.pushState(null, "", address(b, win));
  const setWin = (w: Win) => window.history.replaceState(null, "", address(board, w));

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-5 py-7" data-hue="blue">
      <PageHeader
        title="Dashboards"
        action={
          <span className="flex flex-col items-end gap-1">
            <span className="text-[10px] text-faint" title="Every card on the board follows this window">Window</span>
            <WindowPick value={win} onChange={setWin} />
          </span>
        }
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <BoardSwitch value={board} onChange={setBoard} options={BOARDS} />
        <span className="text-[12px] leading-[1.5] text-faint">{BOARDS.find((b) => b.id === board)!.line}</span>
      </div>

      {board === "security" && <SecurityBoard win={win} setWin={setWin} tests={tests} setTests={setTests} />}
      {board === "cost" && <CostBoard win={win} setWin={setWin} tests={tests} setTests={setTests} />}
      {board === "results" && <ResultsBoard win={win} />}
    </div>
  );
}

interface BoardProps {
  win: Win;
  setWin: (w: Win) => void;
  /** Whether test apps count, and the switch. */
  tests: boolean;
  setTests: (on: boolean) => void;
}

const chipOf = (win: Win) => WINDOWS.find((w) => w.id === win)!.label;

/** What a board says when its window holds no runs but the record does: how old the latest is, and the way to it. */
function EmptyWindow({ win, setWin, age }: Pick<BoardProps, "win" | "setWin"> & { age: number }) {
  return (
    <BoardNote
      action={
        <Button size="sm" variant="solid" tone="ink" onClick={() => setWin("all")}>
          Show all runs
        </Button>
      }
    >
      No runs in {windowWords(win)} · latest {fmtAge(age)} ago
    </BoardNote>
  );
}

/* ═══════════════════ security posture ═══════════════════ */

const SECURITY_VIEW = "/explore?view=security";

/** What a board says while its figures are not in hand: reading, or why they could not be read. */
function useBoardFigures(win: Win, tests: boolean, parts: readonly string[] = []) {
  const read = useFigures(win, 30_000, tests);
  // A part this board draws and the answer left out: the board says so in place of a figure that would read as zero.
  const lack = read.data ? figuresLack(read.data, parts) : "";
  const figures = lack ? { ...read, data: null, error: lack } : read;
  const f = figures.data;
  const reading = f === null && !figures.error;
  const unread = f === null && Boolean(figures.error);
  const off: false | string = unread ? (/not built/i.test(figures.error) ? "Not built" : "Not read") : false;
  const stale = f !== null && Boolean(figures.error);
  return { figures, f, reading, unread, off, stale };
}

function FiguresBanners({ figures, unread, stale }: { figures: { error: string; at: number; data: EstateFigures | null }; unread: boolean; stale: boolean }) {
  const own = ownOnlyOf(figures.data?.own_only);
  return (
    <>
      {own && <OwnOnlyLine own={own} none={!figures.data?.now.last_run_at} />}
      {unread && (
        <Banner tone="err" title="The figures could not be read">
          {figures.error}
        </Banner>
      )}
      {stale && (
        <Banner tone="err" title={`The figures stopped answering${figures.at ? `; shown as of ${new Date(figures.at).toLocaleTimeString("en-GB")}` : ""}`}>
          {figures.error}
        </Banner>
      )}
    </>
  );
}

const SECURITY_PARTS = ["refusals.total", "refusals.runs", "refusals.by_agent", "refusals.by_control", "firings.total", "firings.by_control"];

function SecurityBoard({ win, setWin, tests, setTests }: BoardProps) {
  const { figures, f, reading, unread, off, stale } = useBoardFigures(win, tests, SECURITY_PARTS);
  const { gates, gatesError } = useWaiting(30_000, { attention: false });
  const chip = chipOf(win);
  const now = figures.at || 0;
  const held = useNames();
  const names = useMemo(() => Object.fromEntries((f?.rank.agents ?? []).map((a) => [a.id, held.size ? appName(a.id, a.name) : a.name])), [f, held]);
  const agentLink = useAgentLinks();
  const refusers = useMemo(() => (f ? leaders(rankRefusals(f, names, agentLink)) : { top: [], of: 0 }), [f, names, agentLink]);
  const controls = useMemo(() => (f ? leaders(rankControls(f)) : { top: [], of: 0 }), [f]);
  const total = f?.runs.total ?? 0;
  const state = (s: string) => f?.runs.by_state[s] ?? 0;
  const peak = f ? Math.max(...f.trend.failed) : 0;
  const waiting = useMemo(() => [...(gates ?? [])].sort((a, b) => (Date.parse(a.waiting_since) || Infinity) - (Date.parse(b.waiting_since) || Infinity)), [gates]);
  const oldest = f?.now.oldest_gate_since ? now - Date.parse(f.now.oldest_gate_since) : null;
  const latest = f?.now.last_run_at ?? null;
  const lock = f?.now.lockdown ?? null;
  const lockAt = lock?.at ? Date.parse(lock.at) : NaN;

  usePageFacts(
    f
      ? {
          page: "Dashboards",
          board: "Security posture",
          window: win,
          approvals_waiting: f.now.at_gate,
          refused_calls_in_window: f.refusals.total,
          runs_killed_in_window: state("killed"),
          runs_failed_in_window: state("failed"),
          runs_in_window: total,
          lockdown_on: lock?.on ?? null,
        }
      : null,
  );

  const sub = (said: string) => (reading ? "reading the figures" : unread ? "figures not read" : said);
  /** What a card says in place of its rows (null when it has rows): `none` is what it says of a window that gives it nothing. */
  const noRows = (has: boolean, none: string) => {
    if (reading) return <Nothing>Reading the figures.</Nothing>;
    if (off) return <Nothing>{off}</Nothing>;
    return has ? null : <Nothing>{latest ? none : "No runs yet."}</Nothing>;
  };

  return (
    <>
      <FiguresBanners figures={figures} unread={unread} stale={stale} />
      <TestAppsSwitch apps={testAppsOf(f)} on={tests} onChange={setTests} />
      {f && !latest && !f.own_only && <BoardNote>No agent has run on this deployment yet.</BoardNote>}
      {f && latest && total === 0 && <EmptyWindow win={win} setWin={setWin} age={now - Date.parse(latest)} />}

      <FigureBand>
        <FigureTile
          label="Gates waiting"
          href="/approvals"
          value={f ? fmtCount(f.now.at_gate) : null}
          off={off}
          tone={f?.now.at_gate ? "warn" : undefined}
          sub={sub(f?.now.at_gate ? (oldest !== null ? `oldest waiting ${fmtAge(oldest)}` : "gates open") : "no gates open")}
        />
        <FigureTile
          label="Refused calls"
          chip={chip}
          href={`/explore?kind=refusal&window=${win}`}
          value={f ? fmtCount(f.refusals.total) : null}
          off={off}
          tone={f?.refusals.total ? "err" : undefined}
          sub={sub(f?.refusals.total ? `in ${plural(f.refusals.runs, "run")}` : "no call refused")}
          drill={f && { title: `Refused calls in ${windowWords(win)}`, subtitle: "Calls a control refused, by agent and by control", body: () => <RefusalsDrill f={f} names={names} /> }}
        />
        <FigureTile
          label="Runs killed"
          chip={chip}
          href={runsHref({ win, tests, state: "killed" })}
          value={f ? fmtCount(state("killed")) : null}
          off={off}
          tone={state("killed") ? "err" : undefined}
          sub={sub(state("killed") ? `of ${plural(total, "run")}` : "no run killed")}
          drill={f && { title: `Runs killed in ${windowWords(win)}`, subtitle: total ? `${fmtCount(state("killed"))} of ${plural(total, "run")}` : "No runs in this window", size: "xl", body: () => <RunsDrill win={win} tests={tests} state="killed" names={names} none={`No run was killed in ${windowWords(win)}.`} /> }}
        />
        <FigureTile
          label="Lockdown"
          href="/control"
          value={lock ? (lock.on ? "On" : "Off") : null}
          off={off}
          tone={lock?.on ? "err" : undefined}
          sub={sub(!lock ? "" : Number.isNaN(lockAt) ? (lock.on ? "nothing new starts" : "never set") : `${lock.on ? "set" : "lifted"} ${fmtAge(now - lockAt)} ago${lock.by ? ` by ${lock.by}` : ""}`)}
          drill={
            lock && {
              title: `Lockdown is ${lock.on ? "on" : "off"}`,
              subtitle: lock.on ? "No new run starts while it is on" : "Runs start as usual",
              size: "md",
              body: () => (
                <Facts
                  rows={[
                    ["State", lock.on ? "On" : "Off"],
                    [lock.on ? "Set" : "Last lifted", Number.isNaN(lockAt) ? (lock.on ? "" : "never set") : `${dateTime(lock.at)} · ${fmtAge(now - lockAt)} ago`],
                    ["By", lock.by],
                    ["Reason", lock.reason],
                  ]}
                />
              ),
            }
          }
        />
        <FigureTile
          label="Failed runs"
          chip={chip}
          href={runsHref({ win, tests, state: "failed" })}
          value={f ? fmtCount(state("failed")) : null}
          off={off}
          tone={state("failed") ? "err" : undefined}
          sub={sub(total ? `${percent(state("failed"), total)} of ${plural(total, "run")}` : "no runs in this window")}
          drill={f && { title: `Failed runs in ${windowWords(win)}`, subtitle: total ? `${percent(state("failed"), total)} of ${plural(total, "run")}` : "No runs in this window", size: "xl", body: () => <RunsDrill win={win} tests={tests} state="failed" names={names} none={`No run failed in ${windowWords(win)}.`} /> }}
        />
      </FigureBand>

      <CardGrid>
        <Card
          title="Run gates waiting"
          meta={waiting.length ? "oldest first" : undefined}
          footer={
            <>
              <FootNote>{waiting.length > 5 ? `5 of ${fmtCount(waiting.length)} gates` : waiting.length ? plural(waiting.length, "gate") : "Gates a person has to answer"}</FootNote>
              <Button size="sm" href="/approvals">
                Approvals
              </Button>
            </>
          }
        >
          {gates === null && !gatesError ? (
            <Nothing>Reading the approvals inbox.</Nothing>
          ) : gates === null ? (
            <Nothing>The approvals inbox could not be read: {gatesError}</Nothing>
          ) : waiting.length === 0 ? (
            <Nothing>{f?.now.waiting ? `No run gate is waiting. ${plural(f.now.waiting, "request")} wait${f.now.waiting === 1 ? "s" : ""} in Approvals.` : "Nothing is waiting on a person."}</Nothing>
          ) : (
            <ul className="flex flex-col px-4 py-1">
              {waiting.slice(0, 5).map((g) => {
                const since = Date.parse(g.waiting_since);
                const asks = g.asks || `${g.node || "A step"} is waiting for an answer`;
                return (
                  <li key={g.run} className="border-b border-line last:border-0">
                    {/* The approvals card, with this gate's run picked out; its Open page goes to Approvals. */}
                    <DrillLink href="/approvals" label={g.run} className="focusable -mx-2 grid h-9 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-sm px-2 hover:bg-raise/50">
                      <span className="truncate text-[12px] text-mist" title={`${asks}${g.agent ? ` · ${names[g.agent] ?? appName(g.agent)}` : ""}`}>
                        {asks}
                        {g.agent && <span className="text-faint"> · {names[g.agent] ?? appName(g.agent)}</span>}
                      </span>
                      <span className="tnum text-right font-mono text-[11px] text-dim">{Number.isNaN(since) ? "" : fmtAge(now - since)}</span>
                    </DrillLink>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card
          title="Refused calls by agent"
          footer={
            <>
              <FootNote>{f?.refusals.total ? `${plural(f.refusals.total, "refused call")} in ${plural(f.refusals.runs, "run")}` : "Calls a control refused"}</FootNote>
              <Button size="sm" href={SECURITY_VIEW}>
                Security events
              </Button>
            </>
          }
        >
          {noRows(refusers.top.length > 0, `No call was refused in ${windowWords(win)}.`) ?? <RankList rows={refusers.top} format={fmtCount} measure="refused calls" />}
        </Card>

        <Card
          title="Controls that fired most"
          footer={
            <>
              <FootNote>{f?.firings.total ? plural(f.firings.total, "firing") : "Times a control fired"}</FootNote>
              <Button size="sm" href="/guardrails">
                Controls
              </Button>
            </>
          }
        >
          {noRows(controls.top.length > 0, `No control fired in ${windowWords(win)}.`) ?? <RankList rows={controls.top} format={fmtCount} measure="firings" drill={controlDrill(win)} />}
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
          {off ? (
            <Nothing>{off}</Nothing>
          ) : !f || !total ? (
            <Nothing>{reading ? "Reading the figures." : latest ? `No runs in ${windowWords(win)}.` : "No runs yet."}</Nothing>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 px-4 pt-4 pb-3">
                <CardFigure label="Failure rate" value={percent(state("failed"), total)} tone={state("failed") ? "err" : undefined} />
                <CardFigure label={`Most in one ${f.trend.unit === "30 days" ? "span" : f.trend.unit}`} value={fmtCount(peak)} />
              </div>
              {state("failed") > 0 ? (
                <div className="px-4 pb-4">
                  <TrendBars points={f.trend.failed} from={stamp(Date.parse(f.trend.from), f.trend.unit)} to="now" />
                </div>
              ) : (
                <p className="px-4 pb-4 text-[12px] leading-[1.55] text-faint">No run failed in {windowWords(win)}.</p>
              )}
            </>
          )}
        </Card>
      </CardGrid>

      <CloudFindingsCard now={now} />
    </>
  );
}

/* ═══════════════════ cost ═══════════════════ */

function CostBoard({ win, setWin, tests, setTests }: BoardProps) {
  const { figures, f, reading, unread, off, stale } = useBoardFigures(win, tests, ["rank.models", "trend.cost_usd", "trend.unpriced_calls"]);
  const chip = chipOf(win);
  const now = figures.at || 0;
  const agentLink = useAgentLinks();
  const agents = useMemo(() => (f ? leaders(spendByAgent(f, agentLink)) : { top: [], of: 0 }), [f, agentLink]);
  const models = useMemo(() => (f ? leaders(spendByModel(f)) : { top: [], of: 0 }), [f]);
  const spend = f?.spend ?? null;
  const total = f?.runs.total ?? 0;
  const days = f ? windowDays(f) : 1;
  const series = f?.trend ?? null;
  const peak = series ? Math.max(...series.cost_usd) : 0;
  const span = series ? (series.unit === "30 days" ? "span" : series.unit) : "day";
  const latest = f?.now.last_run_at ?? null;
  const budget = f?.budget ?? null;
  const used = budget?.used ?? null;
  const budgetTone = budget?.exceeded === true ? "err" : budget && (budget.exceeded === null || (used !== null && used > 0.8)) ? "warn" : undefined;
  /** Unpriced calls leave the budget's standing unknown: the service's reason. */
  const budgetUnknown = budget !== null && (budget.exceeded === null || budget.used === null || budget.remaining === null || budget.spent === null);
  const priced = spend?.cost_usd ?? null;

  usePageFacts(
    f && spend
      ? {
          page: "Dashboards",
          board: "Cost",
          window: win,
          spend_in_window_usd: spend.cost_usd,
          model_calls_with_no_price: spend.unpriced_calls,
          runs_in_window: total,
          model_calls_in_window: spend.calls,
          budget_usd: budget?.budget_usd ?? null,
          budget_period: budget?.period ?? null,
          budget_used_share: used,
        }
      : null,
  );

  const sub = (said: string) => (reading ? "reading the figures" : unread ? "figures not read" : said);
  /** What a spend card says in place of its rows (null when it has rows). */
  const noRows = (has: boolean) => {
    if (reading) return <Nothing>Reading the figures.</Nothing>;
    if (off) return <Nothing>{off}</Nothing>;
    if (!spend?.calls) return <Nothing>{latest ? `No model calls in ${windowWords(win)}.` : "No model calls yet."}</Nothing>;
    return has ? null : <Nothing>{spend.unpriced_calls ? "No price set." : "No spend recorded for these calls."}</Nothing>;
  };
  const costs = sameCut(`/finops?window=${win}`, { tests });
  const finops = (
    <Button size="sm" href={costs}>
      Costs
    </Button>
  );
  const unpricedNote = spend?.unpriced_calls ? ` · ${unpricedWords(spend)}` : "";
  const held = useNames();
  const names = useMemo(() => Object.fromEntries((f?.rank.agents ?? []).map((a) => [a.id, held.size ? appName(a.id, a.name) : a.name])), [f, held]);
  const spendDrill: DrillSpec | null = f && { title: `Spend in ${windowWords(win)}`, subtitle: "What the model calls were costed at", body: () => <SpendDrill f={f} /> };
  const runsDrill: DrillSpec | null = f && {
    title: `Runs in ${windowWords(win)}`,
    subtitle: statesLine(f) || "No runs in this window",
    size: "xl",
    body: () => <RunsDrill win={win} tests={tests} names={names} none={`No runs in ${windowWords(win)}.`} />,
  };

  return (
    <>
      <FiguresBanners figures={figures} unread={unread} stale={stale} />
      <TestAppsSwitch apps={testAppsOf(f)} on={tests} onChange={setTests} />
      {f && !latest && !f.own_only && <BoardNote>No agent has run on this deployment yet.</BoardNote>}
      {f && latest && total === 0 && <EmptyWindow win={win} setWin={setWin} age={now - Date.parse(latest)} />}

      <FigureBand>
        <FigureTile
          label="Spend"
          chip={chip}
          href={costs}
          value={spend ? spendText(spend) : null}
          off={off}
          sub={sub(!spend?.calls ? "nothing spent in this window" : spend.unpriced_calls ? unpricedWords(spend) : `across ${plural(spend.calls, "model call")}`)}
          drill={spendDrill}
        />
        <FigureTile label="Runs" chip={chip} href={costs} value={f ? fmtCount(total) : null} off={off} sub={sub(!total ? "none in this window" : `${((spend?.calls ?? 0) / total).toFixed(1)} model calls per run`)} drill={runsDrill} />
        <FigureTile
          label="Cost per run"
          chip={chip}
          href={costs}
          value={f ? (!total ? "No runs" : priced === null ? "Not priced" : fmtSmall(priced / total)) : null}
          off={off}
          sub={sub(total ? (spend?.unpriced_calls ? "priced spend divided by runs" : "spend divided by runs") : "none in this window")}
          drill={runsDrill && { ...runsDrill, title: `Cost per run in ${windowWords(win)}` }}
        />
        <FigureTile label="Tokens" chip={chip} href={costs} value={spend ? fmtTokens(spend.tokens_in + spend.tokens_out) : null} off={off} sub={sub(spend?.calls ? "in and out, every model call" : "none in this window")} drill={spendDrill} />
        <FigureTile
          label="Budget used"
          href={costs}
          value={f ? (budget === null ? "Not set" : budget.used === null ? "Unknown" : percent(budget.used, 1)) : null}
          off={off}
          tone={budgetTone}
          sub={sub(budget === null ? "none for the whole deployment" : budget.exceeded === true ? "spent, new runs are refused" : budgetUnknown ? "spend not known" : `${fmtMoney(budget.spent ?? 0)} of ${fmtMoney(budget.budget_usd)} this ${budget.period}`)}
          drill={
            f && {
              title: "Budget",
              subtitle: budget ? `A cap of ${fmtMoney(budget.budget_usd)} per ${budget.period}` : "None for the whole deployment",
              size: "md",
              body: () =>
                budget === null ? (
                  <Nothing>{NO_BUDGET}</Nothing>
                ) : (
                  <Facts
                    rows={[
                      ["Budget", `${fmtMoney(budget.budget_usd)} per ${budget.period}`],
                      ["Period from", dateTime(budget.since)],
                      ["Spent", budget.spent === null ? "unknown" : fmtMoney(budget.spent)],
                      ["Calls with no price set", fmtCount(budget.unpriced)],
                      ["Left", budget.remaining === null ? "unknown" : fmtMoney(Math.max(0, budget.remaining))],
                      ["Used", budget.used === null ? "unknown" : percent(budget.used, 1)],
                      ["New runs", budget.exceeded === true ? "refused: the budget is spent" : budget.exceeded === null ? "not known" : "allowed"],
                      ...(budget.unknown_why ? ([["Why unknown", budget.unknown_why]] as [string, ReactNode][]) : []),
                    ]}
                  />
                ),
            }
          }
        />
      </FigureBand>

      <CardGrid>
        <Card
          title="Spend over time"
          meta={`per ${series?.unit ?? "day"}`}
          footer={
            <>
              <FootNote>{spend?.calls ? `${spendText(spend)} across ${plural(spend.calls, "model call")}${unpricedNote}` : "What the model calls were costed at"}</FootNote>
              {finops}
            </>
          }
        >
          {off ? (
            <Nothing>{off}</Nothing>
          ) : !spend?.calls || !series ? (
            <Nothing>{reading ? "Reading the figures." : latest ? `No model calls in ${windowWords(win)}.` : "No model calls yet."}</Nothing>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 px-4 pt-4 pb-3">
                <CardFigure label="A day, on average" value={priced === null ? "Not priced" : fmtSmall(priced / days)} />
                <CardFigure label={`Most in one ${span}`} value={fmtSmall(peak)} />
              </div>
              {peak > 0 ? (
                <div className="px-4 pb-4">
                  <ValueBars
                    points={series.cost_usd}
                    titles={series.cost_usd.map(
                      (v, i) =>
                        `${series.unit === "hour" ? "Hour" : series.unit === "day" ? "Day" : series.unit === "week" ? "Week" : "30 days"} from ${stamp(series.starts ? Date.parse(series.starts[i]) : Date.parse(series.from) + i * series.size_s * 1000, series.unit)}: ${fmtSmall(v)}${series.unpriced_calls[i] ? `, and ${plural(series.unpriced_calls[i], "call")} with no price` : ""}`,
                    )}
                    from={stamp(Date.parse(series.from), series.unit)}
                    to="now"
                    describe={`Spend per ${span}`}
                  />
                </div>
              ) : (
                <p className="px-4 pb-4 text-[12px] leading-[1.55] text-faint">{spend.unpriced_calls ? "No price set." : "No spend recorded for these calls."}</p>
              )}
            </>
          )}
        </Card>

        <Card
          title="Spend by agent"
          footer={
            <>
              <FootNote>{agents.top.length ? `${agents.top.length} of ${plural(agents.of, "agent")}` : "Where the spend went"}</FootNote>
              {finops}
            </>
          }
        >
          {noRows(agents.top.length > 0) ?? <RankList rows={agents.top} format={fmtMoney} measure="spent" />}
        </Card>

        <Card
          title="Spend by model"
          footer={
            <>
              <FootNote>{models.top.length ? `${models.top.length} of ${plural(models.of, "model")}` : "Which models the spend went to"}</FootNote>
              {finops}
            </>
          }
        >
          {noRows(models.top.length > 0) ?? <RankList rows={models.top} format={fmtMoney} measure="spent" drill={f ? modelDrill(f, win) : undefined} />}
        </Card>

        <Card
          title="Budget"
          meta={budget ? `per ${budget.period}` : undefined}
          footer={
            <>
              <FootNote>{budget ? "Runs are refused once the budget is spent" : "A cap on spend per day, week or month"}{budget && !tests && testAppsOf(f)?.count ? "; counts test apps too" : ""}</FootNote>
              {finops}
            </>
          }
        >
          {reading ? (
            <Nothing>Reading the figures.</Nothing>
          ) : off ? (
            <Nothing>{off}</Nothing>
          ) : budget === null ? (
            <Nothing>{NO_BUDGET}</Nothing>
          ) : (
            <div className="flex flex-col gap-3 px-4 pt-4 pb-4">
              <div className="grid grid-cols-2 gap-4">
                <CardFigure label="Used" value={budget.used === null ? "Unknown" : percent(budget.used, 1)} tone={budget.exceeded === true ? "err" : undefined} />
                <CardFigure label="Left" value={budget.remaining === null ? "Unknown" : fmtMoney(Math.max(0, budget.remaining))} />
              </div>
              {budget.used !== null && <Meter value={budget.used} tone={budgetTone ?? "run"} />}
              {/* Unpriced calls in the period leave what was spent unknown: the figures above say "Unknown", and only a refusal is said here. */}
              {(!budgetUnknown || budget.exceeded === true) && (
                <p className="text-[12px] leading-[1.55] text-faint">
                  {budgetUnknown
                    ? "Spent: new runs are refused."
                    : `${fmtMoney(budget.spent ?? 0)} of ${fmtMoney(budget.budget_usd)} spent in the last ${PERIOD_WORDS[budget.period]}${budget.exceeded ? "; new runs are refused" : ""}.`}
                </p>
              )}
            </div>
          )}
        </Card>
      </CardGrid>
    </>
  );
}

/* ═══════════════════ workload results ═══════════════════ */

const COUNT_LINK = "focusable rounded-sm text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg";

/** The summary's figures per app: its runs and last run, its findings by severity and by status. A count opens what it counts. */
export function WorkloadsDrill({ summary, win, tests = false }: { summary: FindingsSummary; win: Win; tests?: boolean }) {
  type Row = FindingsSummary["workloads"][number];
  const countCell = (w: Row, v: number | undefined, q: string, title: string) =>
    !w.reported ? (
      <span className="text-ghost" title={NOT_REPORTED}>
        —
      </span>
    ) : v ? (
      <FindingsDrillLink href={sameCut(`/findings?agent=${encodeURIComponent(w.workload)}&${q}`, { win, tests })} title={`${w.name}: ${title}`} className={COUNT_LINK}>
        {fmtCount(v)}
      </FindingsDrillLink>
    ) : (
      <span className="text-ghost">0</span>
    );
  // No scroll box of its own: the modal's body scrolls both ways, so the header row stays pinned.
  return (
    <div className="sm:min-w-[860px]">
      <DrillTable<Row>
        columns={[
          {
            label: "App",
            cell: (w) => (
              <span className="flex flex-col">
                <span className="text-fg">{w.name}</span>
                {w.retired && <span className="text-[10px] text-faint">Retired · {w.workload}</span>}
                {!w.reported && <span className="text-[10px] text-faint">Findings: not reported by the app</span>}
              </span>
            ),
          },
          {
            label: "Runs",
            cell: (w) =>
              w.runs ? (
                <AppRunsLink app={w.workload} name={w.name} win={win} tests={tests} className={COUNT_LINK}>
                  {fmtCount(w.runs)}
                </AppRunsLink>
              ) : w.runs === null ? (
                <span className="text-[10.5px] text-faint">{RUNS_NOT_SEEN}</span>
              ) : (
                <span className="text-ghost">0</span>
              ),
            right: true,
          },
          {
            label: "Last run",
            cell: (w) =>
              w.last_run ? (
                <span className="flex flex-col">
                  <DrillLink href={`/runs?id=${encodeURIComponent(w.last_run.id)}`} className={`${LINK} font-mono text-[10.5px] break-all`}>
                    <span title={w.last_run.id}>{w.last_run.id}</span>
                  </DrillLink>
                  <span className="text-[10px] text-faint">
                    {RUN_STATE[w.last_run.state]?.label ?? w.last_run.state} · {dateTime(w.last_run.at)}
                  </span>
                </span>
              ) : (
                "—"
              ),
          },
          ...SEVERITIES.map((sv) => ({ label: sv[0].toUpperCase() + sv.slice(1), cell: (w: Row) => countCell(w, w.by_severity[sv], `severity=${sv}`, sv), right: true })),
          { label: "Open", cell: (w) => countCell(w, w.by_status.open, "status=open", "open"), right: true },
          { label: "Remediated", cell: (w) => countCell(w, w.by_status.remediated, "status=remediated", "remediated"), right: true },
        ]}
        rows={summary.workloads}
        keyOf={(w) => String(w.workload)}
        empty="No app has a run or a finding in this window."
        stack
        stickyFirst
      />
    </div>
  );
}

function ResultFigures({ summary, answer, win, tests }: { summary: FindingsSummary | null; answer: Answer<FindingsSummary> | null; win: Win; tests: boolean }) {
  const chip = chipOf(win);
  /* The door is not there, did not answer, or answered without its figures: the tiles say so and carry no figure. */
  // The summary names its producer as not built: every figure is empty because nothing can fill it, so the tiles say "Not built" instead of zeros.
  const unproduced = answer?.state === "ok" && notBuilt(notBuiltOf(answer.data), "producer");
  const off = answer?.state === "pending" || unproduced ? "Not built" : answer !== null && !summary ? "Not read" : false;
  const t = unproduced ? null : resultTotals(summary);
  const sub = (said: string) => (answer === null ? "reading the summary" : t ? said : "summary not read");
  /* A tile over the summary opens it per app; a tile that names findings opens those findings, as the Findings page reads them. */
  const perApp = (title: string): DrillSpec | null => t && summary && { title, subtitle: `Per app, ${windowWords(win)}`, size: "xl", body: () => <WorkloadsDrill summary={summary} win={win} tests={tests} /> };
  const href = (q = "") => sameCut(`/findings${q}`, { win, tests });
  const findings = (title: string, to: string): DrillSpec | null => t && { title, subtitle: findingsFilterLine(to), size: "xl", body: findingsBody(to) };
  return (
    <FigureBand>
      <FigureTile label="Runs" chip={chip} href={runsHref({ win, tests })} value={t ? (t.runs === null ? "—" : fmtCount(t.runs)) : null} off={off} sub={sub(t?.runs === null ? "none you can see" : t?.runs ? `across ${plural(t.apps, "app")}` : "none in this window")} drill={perApp("Runs")} />
      <FigureTile label="Findings" chip={chip} href={href()} value={t ? fmtCount(t.findings) : null} off={off} sub={sub(t?.findings ? "each counted once" : "none in this window")} drill={findings("Findings", href())} />
      <FigureTile label="Critical and high" chip={chip} href={href()} value={t ? fmtCount(t.severe) : null} off={off} tone={t?.severe ? "err" : undefined} sub={sub(t?.findings ? `${percent(t.severe, t.findings)} of findings` : "none in this window")} drill={perApp("Findings by severity")} />
      <FigureTile label="Open" chip={chip} href={href("?status=open")} value={t ? fmtCount(t.open) : null} off={off} tone={t?.open ? "warn" : undefined} sub={sub(t?.open ? "no decision yet" : "none in this window")} drill={findings("Open findings", href("?status=open"))} />
      <FigureTile label="Remediated" chip={chip} href={href("?status=remediated")} value={t ? fmtCount(t.remediated) : null} off={off} sub={sub(t?.remediated ? "marked fixed by a person" : "none in this window")} drill={findings("Remediated findings", href("?status=remediated"))} />
    </FigureBand>
  );
}

function ResultsBoard({ win }: { win: Win }) {
  /* The Results summary's own body, so the board and the Summary tab are one implementation over one door. */
  return <OutcomesBody win={win} compact figures={(summary, answer, tests) => <ResultFigures summary={summary} answer={answer} win={win} tests={tests} />} />;
}
