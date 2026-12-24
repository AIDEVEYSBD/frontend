"use client";

import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { ALL_RUNS, NO_RUN, readRuns, type ResultRun, type ResultTool, type RunPage, type RunState } from "@/lib/api/results-view";
import { asApiError, isAbort } from "@/lib/api/http";
import { Tag } from "../kit/meta";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { Bone, Button, Chip, ChoiceRow, Icon, SearchField, Segmented, TextField, onChoiceKeys } from "../kit/primitives";
import { stamp } from "@/lib/when";
import { MoreButton, SearchDialog, matches } from "../kit/SearchDialog";
import { wordText } from "./layout/words";
import { aboutText, notWhole, runName, sentText, startedText, stateOf, type RunStanding } from "./page-words";

/** A closed picker: what it picks, what is picked, and the button that opens the list. */
export function PickButton({ label, children, onClick, width }: { label: string; children: ReactNode; onClick: () => void; width?: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 0, flex: width ? `0 1 ${width}px` : "1 1 260px" }}>
      <span style={{ fontSize: 11, fontWeight: 500, letterSpacing: ".04em", textTransform: "uppercase", color: "var(--ar-text3)" }}>{label}</span>
      <Button variant="outline" h={36} aria-haspopup="dialog" onClick={onClick} style={{ justifyContent: "space-between", gap: 10, width: "100%", minWidth: 0, textAlign: "left" }}>
        <span className="ar-sr">{label}: </span>
        <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1, overflow: "hidden", whiteSpace: "nowrap" }}>{children}</span>
        <Icon name="upDown" size={12} />
      </Button>
    </div>
  );
}

const cut = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 } as const;

export function ToolPicker({ tools, at, onPick }: { tools: readonly ResultTool[]; at: ResultTool | null; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const found = (q: string) => tools.filter((t) => matches(q, t.name, ...t.use_cases.map((u) => u.name)));
  const pick = (id: string) => {
    setOpen(false);
    onPick(id);
  };
  return (
    <>
      <PickButton label="Tool" width={300} onClick={() => setOpen(true)}>
        <span style={cut}>{at?.name ?? "Choose a tool"}</span>
        {at?.test_app && <Chip>test app</Chip>}
      </PickButton>
      {open && (
        <SearchDialog title="Choose a tool" label="Search the tools" placeholder="Search by name" count={(q) => ({ shown: found(q).length, total: tools.length })} onClose={() => setOpen(false)} onEnter={(q) => found(q)[0] && pick(found(q)[0].id)}>
          {(q) => {
            const list = found(q);
            return (
              <div role="radiogroup" aria-label="Tools">
                {list.map((t, i) => (
                  <ChoiceRow
                    key={t.id}
                    dataKey={t.id}
                    on={t.id === at?.id}
                    tabbable={t.id === at?.id || (!list.some((x) => x.id === at?.id) && i === 0)}
                    onPick={() => pick(t.id)}
                    title={<span style={{ fontFamily: "var(--ar-sans)", fontSize: 13, fontWeight: 500 }}>{t.name}</span>}
                    badge={t.test_app ? <Chip>test app</Chip> : t.retired ? <Chip>retired</Chip> : undefined}
                    sub={toolLine(t)}
                    value=""
                  />
                ))}
              </div>
            );
          }}
        </SearchDialog>
      )}
    </>
  );
}

const toolLine = (t: ResultTool): string => {
  const runs = t.runs === null ? "You can't see its runs" : t.runs === 0 ? "No runs" : `${t.runs.toLocaleString("en-US")} run${t.runs === 1 ? "" : "s"}${t.runs_hidden ? " you can see" : ""}`;
  return [t.use_cases.map((u) => u.name).filter((n) => n !== t.name).join(", "), runs, t.last_result ? `last result ${stamp(t.last_result)}` : "nothing sent yet"].filter(Boolean).join(" · ");
};

/** `run` is ALL_RUNS, NO_RUN, or the chosen run's id; `about` is that run once it is read. */
export function RunPicker({ tool, run, about, tests, onPick }: { tool: ResultTool; run: string; about: ResultRun | null; tests: boolean; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PickButton label="Run" onClick={() => setOpen(true)}>
        {run === ALL_RUNS ? (
          <span style={cut}>All runs, each finding once</span>
        ) : run === NO_RUN ? (
          <span style={cut}>Sent outside a run</span>
        ) : about ? (
          <>
            <span style={{ ...cut, flexShrink: 0, maxWidth: "100%" }}>{runName(about)}</span>
            <span style={{ ...cut, color: "var(--ar-text3)", fontWeight: 400 }}>{aboutText(about)}</span>
          </>
        ) : (
          <span style={cut}>Choose a run</span>
        )}
      </PickButton>
      {open && <RunDialog tool={tool} run={run} tests={tests} onClose={() => setOpen(false)} onPick={(id) => { setOpen(false); onPick(id); }} />}
    </>
  );
}

const STATES: { value: RunState | "any"; label: string }[] = [
  { value: "any", label: "Any" },
  { value: "finished", label: "Finished" },
  { value: "failed", label: "Failed" },
  { value: "stopped", label: "Stopped" },
  { value: "going", label: "Still going" },
];
const PAGE = 50;

/** A picked day's first and last moment in the reader's own zone, as the service takes a time. */
export const dayStart = (day: string): string => (day ? new Date(`${day}T00:00:00`).toISOString() : "");
export const dayEnd = (day: string): string => (day ? new Date(`${day}T23:59:59.999`).toISOString() : "");

interface Held {
  key: string;
  page: RunPage | null;
  error: string;
}

/** Every run of a tool: the service searches, cuts by day and by how it ended, and pages, so five hundred are as quick as five. */
export function RunDialog({ tool, run, tests, onClose, onPick }: { tool: ResultTool; run: string; tests: boolean; onClose: () => void; onPick: (id: string) => void }) {
  const id = useId();
  const [state, setState] = useState<RunState | "any">("any");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  // Searches when the typing stops, not on every letter.
  useEffect(() => {
    const t = setTimeout(() => setQ(text.trim().slice(0, 200)), 300);
    return () => clearTimeout(t);
  }, [text]);
  const [days, setDays] = useState({ from: "", to: "" });
  const [held, setHeld] = useState<Held>({ key: "", page: null, error: "" });
  const [more, setMore] = useState({ busy: false, error: "" });
  const [tick, setTick] = useState(0);
  const ask = useMemo(() => ({ tool: tool.id, tests, state: state === "any" ? ("" as const) : state, from: dayStart(days.from), to: dayEnd(days.to), q, limit: PAGE }), [tool.id, tests, state, days, q]);
  const key = JSON.stringify(ask);
  useEffect(() => {
    const ctl = new AbortController();
    readRuns(ask, { signal: ctl.signal }).then(
      (page) => {
        setHeld({ key, page, error: "" });
        setMore({ busy: false, error: "" });
      },
      (e: unknown) => {
        if (!isAbort(e)) setHeld({ key, page: null, error: asApiError(e).text });
      },
    );
    return () => ctl.abort();
  }, [ask, key, tick]);
  const page = held.page;
  const next = held.key === key ? page?.next : null;
  const loadMore = async () => {
    if (!next || more.busy) return;
    setMore({ busy: true, error: "" });
    try {
      const got = await readRuns({ ...ask, cursor: next });
      setHeld((h) => {
        if (h.key !== key || h.page?.next !== next) return h;
        const has = new Set(h.page.runs.map((r) => r.id));
        return { ...h, page: { ...got, runs: [...h.page.runs, ...got.runs.filter((r) => !has.has(r.id))] } };
      });
      setMore({ busy: false, error: "" });
    } catch (e) {
      setMore({ busy: false, error: asApiError(e).text });
    }
  };
  const any = state === "any" && !days.from && !days.to && !q;
  const runs = page?.runs ?? [];
  const outside = any && page?.outside_runs ? page.outside_runs : null;
  const keys = [...(any ? [ALL_RUNS] : []), ...(outside ? [NO_RUN] : []), ...runs.map((r) => r.id)];
  const first = keys.includes(run) ? run : keys[0];
  // The arrows only move here: a run is opened by Enter, Space or a click, so stepping past thirty runs reads none of them.
  const move = (e: KeyboardEvent<HTMLElement>) => onChoiceKeys(e, keys.map((k) => ({ key: k, available: true })), first ?? null, () => {});
  return (
    <Dialog onClose={onClose} labelledBy={`${id}-t`} width={760} fill={720}>
      <DialogHead id={`${id}-t`} title={`Runs of ${tool.name}`} />
      <div style={{ padding: "12px 22px 0", display: "flex", flexWrap: "wrap", gap: "8px 14px", alignItems: "center" }}>
        <SearchField value={text} onChange={setText} label="Search the runs" placeholder="Day, person or target" style={{ width: 220, maxWidth: "100%" }} />
        <Segmented label="How it ended" size="filter" bg="raised" options={STATES} value={state} onChange={setState} style={{ maxWidth: "100%", overflowX: "auto" }} />
        <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Day label="From" value={days.from} max={days.to} onChange={(from) => setDays((d) => ({ ...d, from }))} />
          <Day label="To" value={days.to} min={days.from} onChange={(to) => setDays((d) => ({ ...d, to }))} />
        </span>
      </div>
      <span role="status" aria-live="polite" style={{ padding: "8px 22px 0", fontSize: 11.5, color: "var(--ar-text3)" }}>
        {page ? `${page.total.toLocaleString("en-US")} run${page.total === 1 ? "" : "s"}${any ? "" : page.total === 1 ? " matches" : " match"}${page.searched ? ` in the newest ${page.searched.toLocaleString("en-US")}` : ""}${page.runs_hidden ? ". Some may be hidden from you" : ""}` : held.error ? "" : "Reading the runs"}
      </span>
      <div id={`${id}-l`} style={{ margin: "10px 22px 0", border: "1px solid var(--ar-line)", borderRadius: 8, overflowY: "auto", overflowX: "hidden", flex: "1 1 auto", minHeight: 0 }}>
        {!page && !held.error && Array.from({ length: 8 }, (_, i) => <div key={i} style={{ padding: "11px 14px" }}><Bone h={26} delay={i * 60} /></div>)}
        {held.error && (
          <div role="alert" style={{ padding: "18px 14px", fontSize: 12.5, color: "var(--ar-err)", display: "flex", flexDirection: "column", gap: 10, alignItems: "flex-start" }}>
            The runs could not be read. {held.error}
            <Button h={32} onClick={() => setTick((t) => t + 1)}>Try again</Button>
          </div>
        )}
        {page && (
          <div role="radiogroup" aria-label="Runs" onKeyDown={move}>
            {any && <ChoiceRow dataKey={ALL_RUNS} on={run === ALL_RUNS} tabbable={first === ALL_RUNS} onPick={() => onPick(ALL_RUNS)} title={<Sans>All runs</Sans>} sub="Each finding once, however many runs it turned up in" value="" />}
            {outside && <ChoiceRow dataKey={NO_RUN} on={run === NO_RUN} tabbable={first === NO_RUN} onPick={() => onPick(NO_RUN)} title={<Sans>Sent outside a run</Sans>} sub={sentText({ ...outside, state: "finished", findings_sent: undefined })} value="" />}
            {runs.map((r) => (
              <RunRow key={r.id} r={r} on={r.id === run} tabbable={first === r.id} latest={r.id === page.latest_finished} onPick={() => onPick(r.id)} />
            ))}
            {!runs.length && <p style={{ margin: 0, padding: "18px 14px", fontSize: 12.5, color: "var(--ar-text3)", textAlign: "center" }}>{any ? (page.runs_hidden ? "No run you can see." : "No runs yet.") : "No run matches."}</p>}
          </div>
        )}
        {next && <MoreButton onClick={() => void loadMore()}>{more.busy ? "Reading more" : `More runs (${(page!.total - runs.length).toLocaleString("en-US")})`}</MoreButton>}
        {more.error && <p role="alert" style={{ margin: 0, padding: "8px 14px", fontSize: 12, color: "var(--ar-err)" }}>More runs could not be read. {more.error}</p>}
      </div>
      <DialogFoot style={{ padding: "14px 22px 18px" }}>
        <Button onClick={onClose}>Close</Button>
      </DialogFoot>
    </Dialog>
  );
}

/** A day, picked from the browser's own calendar. */
export function Day({ label, value, min, max, onChange }: { label: string; value: string; min?: string; max?: string; onChange: (day: string) => void }) {
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--ar-text2)" }}>
      {label}
      <TextField type="date" h={32} value={value} min={min || undefined} max={max || undefined} onChange={(e) => onChange(e.target.value)} style={{ width: 140 }} />
    </label>
  );
}

const Sans = ({ children }: { children: ReactNode }) => <span style={{ fontFamily: "var(--ar-sans)", fontSize: 13, fontWeight: 500 }}>{children}</span>;

export function RunRow({ r, on, tabbable, latest, onPick }: { r: ResultRun; on: boolean; tabbable: boolean; latest: boolean; onPick: () => void }) {
  return (
    <ChoiceRow
      dataKey={r.id}
      on={on}
      tabbable={tabbable}
      onPick={onPick}
      title={<Sans>{runName(r)}</Sans>}
      badge={r.labels?.kind ? <Tag title="What the tool calls this run">{wordText(r.labels.kind)}</Tag> : undefined}
      sub={[aboutText(r), startedText(r), sentText(r), notWhole(r) ? "not checked to the end" : ""].filter(Boolean).join(" · ")}
      value={<StateChip r={r} />}
      note={latest ? "latest finished" : undefined}
    />
  );
}

export function StateChip({ r }: { r: RunStanding }) {
  const st = stateOf(r);
  return (
    <Chip tone={st.tone} dot={{ tone: st.dot, pulse: st.pulse }}>
      {st.word}
    </Chip>
  );
}
