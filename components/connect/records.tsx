"use client";

import { FILES_HIDDEN, FINDINGS_HIDDEN, NONE_SEEN, RUNS_HIDDEN } from "@/lib/runs-hidden";
import { bucketName } from "@/lib/when";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { said, statusOf } from "@/lib/api/connect";
import { COST_WINDOWS, readAppCosts, readAppFiles, readAppFinding, readAppFindings, readAppRun, readAppRuns, saveFile, type AppCosts, type AppFile, type AppRun, type AppRunRecord, type AppRuns, type CostWindow, type Spent } from "@/lib/api/connect-records";
import { FINDING_STATUSES, SEVERITIES, type Finding } from "@/lib/api/pending";
import { entryWords } from "@/lib/entry-words";
import { OwnAppProvider } from "@/lib/own-app";
import { ownOnlyOf, type OwnOnly } from "@/lib/own-only";
import { clock } from "@/lib/run-fold";
import { LIST_STATES } from "@/lib/run-list";
import { fmtUsd } from "@/lib/run-tree";
import { DrillModal } from "../drill";
import { FINDING_STATUS_META, FindingStatusMark, SEVERITY_META, SeverityTag, bySeverityThenRecent } from "../finding-marks";
import { FindingView, RowMarks } from "../findings";
import { useNow, useViewport } from "../kit/hooks";
import { KeyValue, RelTime, StatTiles } from "../kit/meta";
import { Pagination, pageOf } from "../kit/Pagination";
import { Bone, Button, Callout, Card, CardHead, MONO, SearchField, Segmented, Sparkbars, TableHead, TableRow } from "../kit/primitives";
import { RunTreeBody } from "../run-tree";
import { InsideView } from "../run-subagents";
import { silenceLine } from "@/lib/silent-run";
import { Pick } from "../select";
import { OwnOnlyLine } from "../own-only";
import { StartedBy, startedByOf } from "../started-by";
import { RUN_STATE, Status } from "../ui";
import { Failed, HINT, PAD, SMALL } from "./parts";

/**
 * What one app did, on its own page: its runs, findings, files and cost. For its team and its owner, who may hold no role in Saros.
 * Reading only: nothing here changes a record, and no general page is linked.
 */

const PER = 20;
const n = (x: number) => x.toLocaleString("en-GB");
const count = (x: number, one: string, many = `${one}s`) => `${n(x)} ${x === 1 ? one : many}`;
const money = (v: number | null | undefined) => (typeof v === "number" ? fmtUsd(v) : "Unknown");
const took = (ms: number | null | undefined) => (typeof ms !== "number" ? "" : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 60_000)} min`);
const size = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const wrap = { overflowWrap: "anywhere", minWidth: 0 } as const;
const state = (s: string) => {
  const m = RUN_STATE[s];
  return <Status tone={!m || m.tone === "neutral" ? "queue" : m.tone}>{m?.label ?? s}</Status>;
};

interface Got<T> {
  key: string;
  data: T | null;
  error: string;
  status: number;
}

/** One read of the service for `key`; another key asks again, and an answer for an old key is dropped. */
function useRead<T>(key: string, read: () => Promise<T>) {
  const [got, setGot] = useState<Got<T>>({ key: "", data: null, error: "", status: 0 });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    read().then(
      (data) => live && setGot({ key, data, error: "", status: 200 }),
      (e: unknown) => live && setGot({ key, data: null, error: said(e), status: statusOf(e) }),
    );
    return () => {
      live = false;
    };
    // `read` is made again on every draw; `key` says what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  const current = got.key === key ? got : null;
  return { data: current?.data ?? null, error: current?.error ?? "", status: current?.status ?? 0, again: () => setTick((t) => t + 1) };
}

function Unread({ what, error, again }: { what: string; error: string; again: () => void }) {
  return (
    <div style={{ padding: PAD, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10 }}>
      <Failed>{what} could not be read. {error}</Failed>
      <Button h={32} onClick={again}>
        Try again
      </Button>
    </div>
  );
}

function Bones({ rows = 4, what }: { rows?: number; what: string }) {
  return (
    <div role="status" aria-label={`Reading ${what}`} style={{ padding: PAD, display: "grid", gap: 14 }}>
      {Array.from({ length: rows }, (_, i) => (
        <Bone key={i} size={13} width={`${90 - i * 9}%`} delay={i} />
      ))}
    </div>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p style={{ ...SMALL, padding: PAD }}>{children}</p>;

/** "5 runs and 1 shadow run, newest first": every run of the app, the shadow runs apart as on every other page. */
export function runsHeld(answer: Pick<AppRuns, "totals"> | null | undefined): string {
  const t = answer?.totals;
  if (typeof t?.runs !== "number") return "Newest first";
  const shadows = t.shadows ?? 0;
  return `${[t.runs - shadows || !shadows ? count(t.runs - shadows, "run") : "", shadows ? count(shadows, "shadow run") : ""].filter(Boolean).join(" and ")}, newest first`;
}

export type RecordsView = "runs" | "findings" | "cost";

/** One of the three parts, with the run and the finding each opening over the page. */
export function AppRecords({ reference, id, name, view }: { reference: string; id: string; name: string; view: RecordsView }) {
  const [run, setRun] = useState("");
  const [finding, setFinding] = useState("");
  const openRun = useCallback((r: string) => (setFinding(""), setRun(r)), []);
  const own = useMemo(() => ({ id, name, openRun }), [id, name, openRun]);
  return (
    <OwnAppProvider value={own}>
      <div data-app-records={view} style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
        {view === "runs" && <Runs reference={reference} onOpen={openRun} />}
        {view === "findings" && (
          <>
            <Findings reference={reference} onOpen={setFinding} />
            <Files reference={reference} />
          </>
        )}
        {view === "cost" && <Costs reference={reference} />}
      </div>
      {run && <RunModal key={run} reference={reference} id={run} onClose={() => setRun("")} onFinding={(f) => (setRun(""), setFinding(f))} />}
      {finding && <FindingModal key={finding} reference={reference} id={finding} onClose={() => setFinding("")} />}
    </OwnAppProvider>
  );
}

/* ═══════════════════ runs ═══════════════════ */

const RUNS_WIDE = "minmax(0,1.5fr) minmax(0,1fr) minmax(0,1.2fr) 80px 80px";

function Runs({ reference, onOpen }: { reference: string; onOpen: (id: string) => void }) {
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState({ state: "", q: "" });
  useEffect(() => {
    const t = setTimeout(() => setAsked((a) => (a.q === typed.trim() ? a : { ...a, q: typed.trim() })), 300);
    return () => clearTimeout(t);
  }, [typed]);
  const key = `${reference}\n${asked.state}\n${asked.q}`;
  const first = useRead<AppRuns>(key, () => readAppRuns(reference, { ...asked, cursor: "" }));
  const [more, setMore] = useState<{ key: string; runs: AppRun[]; next: string | null; busy: boolean; error: string } | null>(null);
  const later = more?.key === key ? more : null;
  const own = ownOnlyOf(first.data?.own_only);
  const rows = [...(first.data?.runs ?? []), ...(later?.runs ?? [])];
  const next = later ? later.next : (first.data?.next ?? null);
  const load = async () => {
    if (!next || later?.busy) return;
    const held = later?.runs ?? [];
    setMore({ key, runs: held, next, busy: true, error: "" });
    try {
      const page = await readAppRuns(reference, { ...asked, cursor: next });
      setMore((m) => (m?.key === key ? { key, runs: [...held, ...page.runs], next: page.next, busy: false, error: "" } : m));
    } catch (e) {
      setMore((m) => (m?.key === key ? { key, runs: held, next, busy: false, error: said(e) } : m));
    }
  };
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        <SearchField value={typed} onChange={(v) => setTyped(v.slice(0, 200))} placeholder="Run id or person" label="Search runs" style={{ flex: "1 1 200px", maxWidth: 320 }} />
        <span style={{ width: 190, maxWidth: "100%" }}>
          <Pick value={asked.state} onChange={(s) => setAsked((a) => ({ ...a, state: s }))} aria-label="State" options={[{ value: "", label: "Every state" }, ...LIST_STATES.map((s) => ({ value: s as string, label: RUN_STATE[s]?.label ?? s }))]} />
        </span>
      </div>
      <Card as="section" aria-label="Runs">
        <CardHead title="Runs" sub={own && !rows.length ? "Newest first" : runsHeld(first.data)} />
        {own && <OwnOnlyLine own={own} none={!rows.length && !asked.q && !asked.state} className="px-[22px] py-3" />}
        {first.error ? <Unread what="The runs" error={first.error} again={first.again} /> : !first.data ? <Bones what="the runs" /> : <RunRows rows={rows} narrowed={Boolean(asked.q || asked.state)} own={own} onOpen={onOpen} />}
        {later?.error && <div style={{ padding: PAD }}><Failed>The next runs could not be read. {later.error}</Failed></div>}
        {next && (
          <div style={{ padding: PAD }}>
            <Button h={32} disabled={later?.busy} onClick={() => void load()}>
              {later?.busy ? "Reading" : "Show more"}
            </Button>
          </div>
        )}
      </Card>
    </>
  );
}

export function RunRows({ rows, narrowed, own = null, onOpen }: { rows: AppRun[]; narrowed: boolean; own?: OwnOnly | null; onOpen: (id: string) => void }) {
  const { narrow } = useViewport();
  if (!rows.length && own && !narrowed) return null; // the line above says it
  if (!rows.length) return <Empty>{narrowed ? `No run ${own ? "you can see" : "of this app"} matches.` : "This app has not run yet."}</Empty>;
  return (
    <>
      {!narrow && <TableHead template={RUNS_WIDE} cols={[{ label: "Run" }, { label: "State" }, { label: "Started by" }, { label: "Took", align: "right" }, { label: "Cost", align: "right" }]} />}
      {rows.map((r) => {
        const figures = [took(r.ms), money(r.cost) === "Unknown" ? "cost unknown" : money(r.cost)].filter(Boolean).join(" · ");
        return (
          <TableRow key={r.id} template={narrow ? "minmax(0,1fr)" : RUNS_WIDE} onClick={() => onOpen(r.id)} title={r.id}>
            <span style={{ display: "grid", gap: 2, ...wrap }}>
              <span style={{ fontSize: 13, fontWeight: 500 }}><RelTime iso={r.at} /></span>
              <span style={{ ...HINT, fontFamily: MONO, ...wrap }}>{r.id}</span>
            </span>
            <span>{state(r.state)}</span>
            <StartedBy value={startedByOf(r.started_by)} />
            {narrow ? (
              <span style={HINT}>{figures}</span>
            ) : (
              <>
                <span style={{ ...SMALL, textAlign: "right" }}>{took(r.ms)}</span>
                <span style={{ ...SMALL, textAlign: "right" }}>{money(r.cost)}</span>
              </>
            )}
          </TableRow>
        );
      })}
    </>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} style={{ borderTop: "1px solid var(--ar-line)", minWidth: 0 }}>
      <h3 style={{ margin: 0, padding: "14px 18px 8px", fontSize: 13, fontWeight: 600 }}>{title}</h3>
      {children}
    </section>
  );
}

const missing = (status: number) => status === 404;

function RunModal({ reference, id, onClose, onFinding }: { reference: string; id: string; onClose: () => void; onFinding: (id: string) => void }) {
  const got = useRead<AppRunRecord>(`${reference}\n${id}`, () => readAppRun(reference, id));
  return (
    <DrillModal title="Run" subtitle={id} onClose={onClose}>
      {missing(got.status) ? <Empty>This app has no such run.</Empty> : got.error ? <Unread what="The run" error={got.error} again={got.again} /> : got.data ? <RunRecord run={got.data} onFinding={onFinding} /> : <Bones what="the run" rows={6} />}
    </DrillModal>
  );
}

const STEPS = 100;

/** One run: its figures, the agents and sub-runs in it, what it filed, and its steps. */
export function RunRecord({ run, onFinding }: { run: AppRunRecord; onFinding: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const now = useNow(Boolean(run.silent), 30_000);
  const steps = all ? run.entries : run.entries.slice(0, STEPS);
  const started = startedByOf(run.startedBy);
  return (
    <div data-app-run={run.id}>
      <div style={{ padding: PAD, display: "grid", gap: 12 }}>
        <KeyValue
          items={[
            { label: "State", value: state(run.state) },
            { label: "Started", value: <RelTime iso={run.startedAt} fallback="Not yet" /> },
            { label: "Took", value: took(run.ms) || "Unknown" },
            { label: "Cost", value: money(run.cost) },
            { label: "Tokens", value: n(run.tokens) },
            { label: "Tool calls", value: n(run.toolCalls) },
            ...(run.model ? [{ label: "Model", value: run.model }] : []),
            ...(started ? [{ label: "Started by", value: <StartedBy value={started} /> }] : []),
            ...(run.waitingOn ? [{ label: "Waiting on", value: run.waitingOn }] : []),
            ...(run.silent ? [{ label: "Agent", value: <span suppressHydrationWarning>{silenceLine(run.silent, now)}</span> }] : []),
          ]}
        />
        {!run.contentShown && <Callout>Prompts, replies and error text are hidden. They need a role that can read run content.</Callout>}
        {run.error && <Failed>{run.error}</Failed>}
      </div>
      {run.result && (
        <Part title="Result">
          <pre style={{ ...SMALL, padding: "0 18px 14px", whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontFamily: MONO, maxHeight: 320, overflowY: "auto" }}>{run.result}</pre>
        </Part>
      )}
      {run.inside && (
        <Part title="Agents inside">
          <InsideView run={run.inside} entries={run.entries} start="table" />
        </Part>
      )}
      {((run.tree && run.tree.nodes.length > 1) || run.otherApps > 0) && (
        <Part title="Sub-runs">
          {run.tree && run.tree.nodes.length > 1 && <RunTreeBody tree={run.tree} />}
          {run.otherApps > 0 && <Empty>{count(run.otherApps, "sub-run")} {run.otherApps === 1 ? "belongs" : "belong"} to another app and {run.otherApps === 1 ? "is" : "are"} not shown.</Empty>}
        </Part>
      )}
      {run.findings.length > 0 && (
        <Part title={`Findings (${n(run.findings.length)})`}>
          {run.findings.map((f) => (
            <TableRow key={f.id} template="80px minmax(0,1fr)" onClick={() => onFinding(f.id)}>
              <SeverityTag severity={f.severity as Finding["severity"]} />
              <span style={{ fontSize: 13, ...wrap }}>{f.title}</span>
            </TableRow>
          ))}
        </Part>
      )}
      {run.files.length > 0 && (
        <Part title={`Files (${n(run.files.length)})`}>
          {run.files.map((f) => (
            <TableRow key={f.id} template="minmax(0,1fr) auto">
              <span style={{ fontSize: 13, ...wrap }}>{f.title}</span>
              <Save path={f.download} title={f.title} />
            </TableRow>
          ))}
        </Part>
      )}
      <Part title={`Steps (${n(run.entries.length)})`}>
        {!run.entries.length && <Empty>No step is recorded yet.</Empty>}
        {steps.map((e) => (
          <TableRow key={e.id} template="56px minmax(0,1fr)" style={{ alignItems: "start" }}>
            <span style={{ ...HINT, fontFamily: MONO }}>{clock(e.t)}</span>
            <span style={{ display: "grid", gap: 2, ...wrap }}>
              <span style={{ fontSize: 12.5, ...wrap }}>{e.title && e.title !== e.kind ? e.title : entryWords(e.kind)}</span>
              {e.title && e.title !== e.kind && <span style={HINT}>{e.kind}</span>}
              {e.detail && <span style={{ ...SMALL, whiteSpace: "pre-wrap", maxHeight: 160, overflowY: "auto", ...wrap }}>{e.detail}</span>}
            </span>
          </TableRow>
        ))}
        {!all && run.entries.length > STEPS && (
          <div style={{ padding: PAD }}>
            <Button h={32} onClick={() => setAll(true)}>
              Show all {n(run.entries.length)} steps
            </Button>
          </div>
        )}
      </Part>
    </div>
  );
}

/* ═══════════════════ findings and files ═══════════════════ */

const FINDINGS_WIDE = "90px minmax(0,2fr) minmax(0,1fr) 110px";

function Findings({ reference, onOpen }: { reference: string; onOpen: (id: string) => void }) {
  const [asked, setAsked] = useState({ severity: "", status: "" });
  const got = useRead(`${reference}\n${asked.severity}\n${asked.status}`, () => readAppFindings(reference, asked));
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        <span style={{ width: 170, maxWidth: "100%" }}>
          <Pick value={asked.severity} onChange={(severity) => setAsked((a) => ({ ...a, severity }))} aria-label="Severity" options={[{ value: "", label: "Every severity" }, ...SEVERITIES.map((s) => ({ value: s as string, label: SEVERITY_META[s].label }))]} />
        </span>
        <span style={{ width: 170, maxWidth: "100%" }}>
          <Pick value={asked.status} onChange={(status) => setAsked((a) => ({ ...a, status }))} aria-label="Status" options={[{ value: "", label: "Every status" }, ...FINDING_STATUSES.map((s) => ({ value: s as string, label: FINDING_STATUS_META[s].label }))]} />
        </span>
      </div>
      <Card as="section" aria-label="Findings">
        <CardHead title="Findings" sub={got.data?.runs_hidden ? "Of the runs you can see, most severe first" : got.data ? (got.data.total > got.data.findings.length ? `The newest ${n(got.data.findings.length)} of ${n(got.data.total)}, most severe first` : `${n(got.data.total)}, most severe first`) : "Most severe first"} />
        {got.error ? <Unread what="The findings" error={got.error} again={got.again} /> : !got.data ? <Bones what="the findings" /> : <FindingRows key={`${asked.severity} ${asked.status}`} findings={got.data.findings} hidden={got.data.runs_hidden} narrowed={Boolean(asked.severity || asked.status)} onOpen={onOpen} />}
      </Card>
    </>
  );
}

export function FindingRows({ findings, narrowed, hidden = false, onOpen }: { findings: Finding[]; narrowed: boolean; /** The reader does not see every run of the app. */ hidden?: boolean; onOpen: (id: string) => void }) {
  const { narrow } = useViewport();
  const [page, setPage] = useState(1);
  if (!findings.length) return <Empty>{hidden && !narrowed ? FINDINGS_HIDDEN : narrowed ? (hidden ? NONE_SEEN : "No finding of this app matches.") : "This app has filed no finding."}</Empty>;
  const paged = pageOf([...findings].sort(bySeverityThenRecent), page, PER);
  return (
    <>
      {!narrow && <TableHead template={FINDINGS_WIDE} cols={[{ label: "Severity" }, { label: "Finding" }, { label: "Status" }, { label: "Reported", align: "right" }]} />}
      {paged.rows.map((f) => (
        <TableRow key={f.id} template={narrow ? "minmax(0,1fr)" : FINDINGS_WIDE} onClick={() => onOpen(f.id)}>
          <span><SeverityTag severity={f.severity} /></span>
          <span style={{ fontSize: 13, fontWeight: 500, ...wrap }}>
            {f.title}
            <RowMarks finding={f} />
          </span>
          <span><FindingStatusMark status={f.status} /></span>
          <span style={{ ...HINT, textAlign: narrow ? "left" : "right" }}><RelTime iso={f.created_at} /></span>
        </TableRow>
      ))}
      {paged.pages > 1 && <Pagination paged={paged} onPage={setPage} noun="findings" />}
    </>
  );
}

function FindingModal({ reference, id, onClose }: { reference: string; id: string; onClose: () => void }) {
  const got = useRead<Finding>(`${reference}\n${id}`, () => readAppFinding(reference, id));
  return (
    <DrillModal title={got.data?.title || "Finding"} subtitle={id} onClose={onClose}>
      {missing(got.status) ? <Empty>This app has no such finding.</Empty> : got.error ? <Unread what="The finding" error={got.error} again={got.again} /> : got.data ? <FindingView finding={got.data} onChanged={got.again} /> : <Bones what="the finding" rows={6} />}
    </DrillModal>
  );
}

function Save({ path, title }: { path: string; title: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = () => {
    setBusy(true);
    setError("");
    saveFile(path).then(
      () => setBusy(false),
      (e: unknown) => (setBusy(false), setError(said(e))),
    );
  };
  return (
    <span style={{ display: "grid", justifyItems: "end", gap: 4 }}>
      <Button h={28} disabled={busy} onClick={save} aria-label={`Download ${title}`}>
        {busy ? "Saving" : "Download"}
      </Button>
      {error && <Failed>{error}</Failed>}
    </span>
  );
}

function Files({ reference }: { reference: string }) {
  const got = useRead(reference, () => readAppFiles(reference));
  const [page, setPage] = useState(1);
  const paged = pageOf<AppFile>(got.data?.deliverables ?? [], page, PER);
  return (
    <Card as="section" aria-label="Files">
      <CardHead title="Files" sub={got.data && got.data.count >= 200 ? "The newest 200 reports and files it delivered" : "Reports and files it delivered"} />
      {got.error ? <Unread what="The files" error={got.error} again={got.again} /> : !got.data ? <Bones what="the files" rows={2} /> : !paged.total ? <Empty>{got.data.runs_hidden ? FILES_HIDDEN : "This app has delivered no file."}</Empty> : null}
      {paged.rows.map((f) => (
        <TableRow key={f.id} template="minmax(0,1fr) auto">
          <span style={{ display: "grid", gap: 2, ...wrap }}>
            <span style={{ fontSize: 13, fontWeight: 500, ...wrap }}>{f.title}</span>
            <span style={HINT}>
              {[f.format.toUpperCase(), size(f.bytes)].filter(Boolean).join(" · ")} · <RelTime iso={f.at} />
            </span>
          </span>
          <Save path={f.download} title={f.title} />
        </TableRow>
      ))}
      {paged.pages > 1 && <Pagination paged={paged} onPage={setPage} noun="files" />}
    </Card>
  );
}

/* ═══════════════════ cost ═══════════════════ */

const WINDOW_WORDS: Record<CostWindow, string> = { "24h": "24 hours", "7d": "7 days", "30d": "30 days", "90d": "90 days", all: "All" };

function Costs({ reference }: { reference: string }) {
  const [window, setWindow] = useState<CostWindow>("30d");
  const got = useRead<AppCosts>(`${reference}\n${window}`, () => readAppCosts(reference, window));
  return (
    <>
      <div className="ar-noscroll" style={{ overflowX: "auto" }}>
        <Segmented label="Period" size="filter" value={window} onChange={setWindow} options={COST_WINDOWS.map((w) => ({ value: w, label: WINDOW_WORDS[w] }))} />
      </div>
      {got.error ? <Card><Unread what="The cost" error={got.error} again={got.again} /></Card> : got.data ? <CostBody costs={got.data} /> : <Card><Bones what="the cost" /></Card>}
    </>
  );
}

const COST_ROW = "minmax(0,1fr) 80px 90px 90px";

function Cut({ title, rows }: { title: string; rows: (Spent & { key: string; name: string })[] }) {
  const { narrow } = useViewport();
  const [page, setPage] = useState(1);
  const paged = pageOf(rows, page, PER);
  const template = narrow ? "minmax(0,1fr) 80px" : COST_ROW;
  return (
    <Card as="section" aria-label={title}>
      <CardHead title={title} />
      <TableHead template={template} cols={[{ label: title === "By model" ? "Model" : "Person" }, ...(narrow ? [] : [{ label: "Calls", align: "right" as const }, { label: "Tokens", align: "right" as const }]), { label: "Cost", align: "right" }]} />
      {paged.rows.map((r) => (
        <TableRow key={r.key} template={template}>
          <span style={{ fontSize: 13, ...wrap }}>{r.name}</span>
          {!narrow && <span style={{ ...SMALL, textAlign: "right" }}>{n(r.calls)}</span>}
          {!narrow && <span style={{ ...SMALL, textAlign: "right" }}>{n(r.tokens_in + r.tokens_out)}</span>}
          <span style={{ ...SMALL, textAlign: "right" }} title={r.unpriced_calls ? `${count(r.unpriced_calls, "call")} with no price` : undefined}>{money(r.cost_usd)}</span>
        </TableRow>
      ))}
      {paged.pages > 1 && <Pagination paged={paged} onPage={setPage} />}
    </Card>
  );
}

export function CostBody({ costs }: { costs: AppCosts }) {
  const t = costs.totals;
  if (!t.calls) return <Card><Empty>{costs.runs_hidden ? `${RUNS_HIDDEN}, so its cost is not shown.` : "No model call in this period."}</Empty></Card>;
  const points = costs.series.points;
  return (
    <>
      {costs.runs_hidden && <Callout>Only your own runs are counted. You can&apos;t see the others.</Callout>}
      <StatTiles
        label="Cost of this app"
        items={[
          { label: "Cost", value: money(t.cost_usd) },
          { label: "Model calls", value: n(t.calls) },
          { label: "Runs", value: n(t.runs) },
          { label: "Tokens", value: n(t.tokens_in + t.tokens_out) },
        ]}
      />
      {t.unpriced_calls > 0 && <Callout>{count(t.unpriced_calls, "call")} used a model with no price and {t.unpriced_calls === 1 ? "is" : "are"} not in the cost.</Callout>}
      {points.length > 1 && (
        <Card as="section" aria-label="Cost over time">
          <CardHead title="Over time" sub={costs.series.bucket === "hour" ? "Cost per hour" : "Cost per day"} />
          <div style={{ padding: PAD }}>
            <Sparkbars h={72} bars={points.map((p) => ({ value: p.cost_usd ?? 0, title: `${bucketName(p.at, costs.series.bucket === "hour")}: ${money(p.cost_usd)}, ${count(p.calls, "call")}` }))} />
          </div>
        </Card>
      )}
      <Cut title="By model" rows={costs.by_model.map((m) => ({ ...m, key: m.model, name: m.label || m.model }))} />
      <Cut title="By person" rows={costs.by_person.map((p) => ({ ...p, key: p.sub, name: p.name }))} />
    </>
  );
}
