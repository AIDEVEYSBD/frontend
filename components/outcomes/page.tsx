"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ALL_RUNS, NO_FILTERS, placeOf, runPath, searchOf, toolsPath, type Filters, type PageView, type ResultsPlace, type ResultTool, type RunRecord, type ToolList } from "@/lib/api/results-view";
import { nameOf, useNames } from "@/lib/names";
import { GroupHeader } from "../page-tabs";
import { useResource } from "../shell/resource";
import { WindowPick, type Win } from "../window-pick";
import { Bone, Button, Card, Segmented, Switch } from "../kit/primitives";
import { ResultsHistory } from "./history";
import { RunModal } from "./history/run-modal";
import { ResultsLayout } from "./layout";
import { RunLine } from "./page-run";
import { offerOf, openingRun, openingTool, runStop, type Stop } from "./page-words";
import { RunPicker, ToolPicker } from "./run-picker";

/**
 * Results: pick a tool, then one of its runs, and everything below follows that run (night/pm/RESULTS-CONSOLE.md). This
 * file holds the address, the tools, the chosen run and the refreshing; what a run sent is ResultsLayout's, the past runs
 * are ResultsHistory's, and `summary` draws the figures of every tool over a window.
 */

const VIEWS: { value: PageView; label: string }[] = [
  { value: "results", label: "Results" },
  { value: "history", label: "History" },
  { value: "tools", label: "All tools" },
];
const RUN_POLL_MS = 5_000;
const LIST_POLL_MS = 15_000;

/** The address as a place, and the way to change it: a new entry for what a person picked, in place for the rest. */
function usePlace(): [ResultsPlace, (next: Partial<ResultsPlace>, how: "push" | "replace") => void] {
  const search = useSearchParams()?.toString() ?? "";
  const path = usePathname();
  const place = useMemo(() => placeOf(search), [search]);
  const go = useCallback(
    (next: Partial<ResultsPlace>, how: "push" | "replace") => {
      const q = searchOf({ ...placeOf(window.location.search), ...next });
      window.history[how === "push" ? "pushState" : "replaceState"](null, "", `${path}${q ? `?${q}` : ""}`);
    },
    [path],
  );
  return [place, go];
}

export function ResultsPage({ summary }: { summary: (win: Win) => ReactNode }) {
  const [place, go] = usePlace();
  const [win, setWin] = useState<Win>("7d");
  const [refresh, setRefresh] = useState(0);
  // The run a finding names ("Proven on"), over the results.
  const [over, setOver] = useState<string | null>(null);
  useNames();
  const onTools = place.view === "tools";

  const list = useResource<ToolList>(onTools ? null : toolsPath(place.tests), undefined, { pollMs: LIST_POLL_MS });
  const tools = useMemo(() => list.data?.tools ?? [], [list.data]);
  const tool = place.tool ? (tools.find((t) => t.id === place.tool) ?? null) : (openingTool(tools) ?? null);
  const run = place.run === "latest" ? "" : place.run;

  // A bare address (or one without a run) settles on what is shown, so a copied link opens the same run for someone else.
  const settled = tool && !onTools ? (run || place.view !== "results" ? run : openingRun(tool)) : "";
  useEffect(() => {
    if (tool && !onTools && (place.tool !== tool.id || (place.view === "results" && settled && place.run !== settled))) go({ tool: tool.id, ...(place.view === "results" ? { run: settled } : {}) }, "replace");
  }, [tool, onTools, place, settled, go]);

  const one = place.view === "results" && settled !== "" && settled !== ALL_RUNS;
  const path = tool && one ? runPath(tool.id, settled, place.tests) : null;
  const [going, setGoing] = useState<string | null>(null);
  const read = useResource<RunRecord>(path, undefined, { pollMs: going !== null && going === path ? RUN_POLL_MS : undefined });
  const record = read.data ?? null;
  const isGoing = record?.run?.state === "going";
  // Poll only while it goes on. When it ends, everything is read once more: the last findings and "latest finished".
  if (isGoing && going !== path) setGoing(path);
  const reloadList = list.reload;
  useEffect(() => {
    if (going === null || going !== path || !record || isGoing) return;
    const t = setTimeout(() => {
      setGoing(null);
      setRefresh((n) => n + 1);
      reloadList();
    }, 0);
    return () => clearTimeout(t);
  }, [going, path, record, isGoing, reloadList]);
  // Each new reading of a run that goes on, and each new list while something goes on, reads the results below again.
  const listGoing = !one && tool?.latest_run?.state === "going";
  const beat = isGoing ? record : listGoing ? list.data : null;
  const [beaten, setBeaten] = useState<unknown>(null);
  if (beat && beat !== beaten) {
    setBeaten(beat);
    if (beaten) setRefresh((n) => n + 1);
  }

  const pickTool = (id: string) => go({ tool: id, run: "", past: null, filters: NO_FILTERS }, "push");
  const pickRun = (id: string) => go({ run: id }, "push");
  const pickView = (view: PageView) => go({ view, past: null, filters: NO_FILTERS, ...(view === "tools" ? {} : { tool: tool?.id ?? "" }) }, "push");
  const setFilters = useCallback((filters: Filters) => go({ filters }, "replace"), [go]);
  const setTests = (tests: boolean) => go({ tests, ...(tests ? {} : { ...(tool?.test_app ? { tool: "", run: "", past: null, filters: NO_FILTERS } : {}) }) }, "push");

  const stop = tool ? null : listStop(list.status, list.error?.text ?? "", list.data ?? null, place);

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col px-5 py-7 max-sm:px-4" style={{ gap: 16 }} data-hue="red">
      <GroupHeader
        group="results"
        tab="outcomes"
        actions={
          <>
            {onTools && <WindowPick value={win} onChange={setWin} />}
            <Segmented label="What to show" options={VIEWS} value={place.view} onChange={pickView} />
          </>
        }
      />
      {onTools ? (
        <div className="flex flex-col gap-5">{summary(win)}</div>
      ) : (
        <>
          {list.status === "loading" && <PageBones />}
          {stop && <StopCard stop={stop} action={list.status === "error" || list.status === "unavailable" ? <Button h={32} onClick={list.reload}>Try again</Button> : place.tool && tools.length ? <Button h={32} onClick={() => pickTool("")}>Open the newest results</Button> : undefined} />}
          {(tools.length > 0 || Boolean(list.data?.test_apps?.count)) && (
            <Card as="section" aria-label="Tool and run" style={{ padding: "14px 18px", display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 12 }}>
                <ToolPicker tools={tools} at={tool} onPick={pickTool} />
                {tool && place.view === "results" && <RunPicker tool={tool} run={settled} about={record?.run ?? null} tests={place.tests} onPick={pickRun} />}
                <TestApps count={list.data?.test_apps?.count ?? 0} ids={list.data?.test_apps?.ids} on={place.tests} onToggle={() => setTests(!place.tests)} />
              </div>
              {tool && one && record && <RunLine record={record} when={false} onRun={pickRun} />}
              {tool && one && record && <Standing tool={tool} record={record} run={settled} onPick={pickRun} />}
              {list.stale && <Line tone="err">The list of tools could not be read again. {list.error?.text}</Line>}
              {read.stale && read.error?.status !== 404 && read.error?.status !== 403 && <Line tone="err">The run could not be read again. {read.error?.text}</Line>}
            </Card>
          )}
          {tool && place.view === "history" && <ResultsHistory key={tool.id} tool={tool} filters={place.filters} onFilters={setFilters} tests={place.tests} refresh={refresh} open={place.past} onOpen={(past) => go({ past }, past ? "push" : "replace")} />}
          {tool && place.view === "results" && !settled && <StopCard stop={tool.runs === null || tool.runs_hidden ? { title: "No run you can see", line: "Some may be hidden from you." } : { title: "No run yet", line: `${tool.name} has not run.` }} />}
          {tool && one && !record && (read.status === "loading" ? <PageBones head={false} /> : read.error && <RunRefused e={read.error} onRetry={read.reload} onOther={openingRun(tool) && openingRun(tool) !== settled ? () => pickRun(openingRun(tool)) : undefined} />)}
          {tool && one && record && (read.error?.status === 404 || read.error?.status === 403) && <RunRefused e={read.error} onRetry={read.reload} />}
          {tool && place.view === "results" && settled && (!one || (record && read.error?.status !== 404 && read.error?.status !== 403)) && (
            <ResultsLayout key={`${tool.id} ${settled}`} tool={tool} run={settled} record={one ? record : null} filters={place.filters} onFilters={setFilters} tests={place.tests} refresh={refresh} onRun={setOver} />
          )}
          {tool && over && place.view === "results" && <RunModal tool={tool} tests={place.tests} refresh={refresh} run={over} change={null} start={NO_FILTERS} shape={null} onOpen={setOver} />}
        </>
      )}
    </div>
  );
}

/** Why there is no tool to show. Null while the list is read. */
export function listStop(status: string, error: string, list: ToolList | null, place: Pick<ResultsPlace, "tool" | "tests">): Stop | null {
  if (status === "loading") return null;
  if (!list) return { title: "The results could not be read", line: error };
  if (place.tool) {
    if (!place.tests && list.test_apps?.ids?.includes(place.tool)) return { title: `${nameOf(place.tool)} is a test app`, line: "Show test apps to open it." };
    return { title: "This tool can't be opened", line: "It doesn't exist, or it isn't yours to see." };
  }
  if (list.tools.length) return null;
  return list.runs_hidden ? { title: "No results you can see", line: "Some may be hidden from you." } : { title: "No results yet", line: "They show here after a tool's first run." };
}

/** What the reader should know of the chosen run beside its own line: it goes on, or nothing newer has finished. */
export function standingText(tool: Pick<ResultTool, "latest_finished">, record: RunRecord): string {
  if (record.run?.state === "going") return "New results show here by themselves.";
  return tool.latest_finished ? "" : "No run has finished yet.";
}

function Standing({ tool, record, run, onPick }: { tool: ResultTool; record: RunRecord; run: string; onPick: (id: string) => void }) {
  const text = standingText(tool, record);
  const latest = tool.latest_finished;
  const newer = latest && latest.id !== run && record.run && latest.at > record.run.at ? latest.id : "";
  const offer = offerOf(tool, record.run);
  if (!text && !newer && !offer) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
      {text && <Line>{text}</Line>}
      {offer && (
        <Button h={28} onClick={() => onPick(offer)}>
          Open the latest run with results
        </Button>
      )}
      {newer && !offer && (
        <Button h={28} onClick={() => onPick(newer)}>
          Open the latest finished run
        </Button>
      )}
    </div>
  );
}

function RunRefused({ e, onRetry, onOther }: { e: unknown; onRetry: () => void; onOther?: () => void }) {
  const stop = runStop(e);
  return <StopCard stop={stop} action={stop.title.includes("read") && !stop.title.startsWith("You") ? <Button h={32} onClick={onRetry}>Try again</Button> : onOther && <Button h={32} onClick={onOther}>Open the latest run</Button>} />;
}

function TestApps({ count, ids, on, onToggle }: { count: number; ids?: string[]; on: boolean; onToggle: () => void }) {
  if (!on && !count) return null;
  return (
    <span title={(ids ?? []).map((i) => nameOf(i)).join(", ") || undefined} style={{ display: "inline-flex", alignItems: "center", gap: 8, height: 36, fontSize: 12, color: "var(--ar-text2)" }}>
      <Switch label="Show test apps" on={on} onToggle={onToggle} />
      Test apps ({count})
    </span>
  );
}

const Line = ({ children, tone }: { children: ReactNode; tone?: "err" }) => <p role={tone ? "alert" : undefined} style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: tone ? "var(--ar-err)" : "var(--ar-text3)" }}>{children}</p>;

function StopCard({ stop, action }: { stop: Stop; action?: ReactNode }) {
  return (
    <Card as="section" style={{ padding: "28px 18px", display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10 }} data-results-stop="">
      <div>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{stop.title}</h2>
        <p style={{ margin: "4px 0 0", fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-text2)", overflowWrap: "anywhere" }}>{stop.line}</p>
      </div>
      {action}
    </Card>
  );
}

function PageBones({ head = true }: { head?: boolean }) {
  return (
    <div role="status" aria-label="Reading the results" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {head && <Card style={{ padding: "14px 18px", display: "flex", gap: 12 }}><Bone h={36} width={300} /><Bone h={36} /></Card>}
      <Card style={{ padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
        <Bone h={48} />
        {[0, 1, 2, 3, 4].map((i) => <Bone key={i} h={18} delay={i * 60} />)}
      </Card>
    </div>
  );
}
