"use client";

import { NONE_SEEN, seesSome } from "@/lib/runs-hidden";
import { RowOf } from "@/components/block-boundary";
import { FiledBy } from "./run-findings";
import { Suspense, useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { AppName } from "./named";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, TableScroll, Tag } from "./ui";
import { Banner, EmptyState } from "./overlays";
import { Field, Textarea } from "./forms";
import { Pick } from "./select";
import { ActiveFilters, SearchBox } from "./filters";
import { DrillLink, DrillModal, useDrill } from "./drill";
import { LineageDrawer } from "./lineage";
import { GroupHeader } from "./page-tabs";
import { NotConnected, NotConnectedNote, useDoor } from "./pending";
import { notBuilt, notBuiltOf } from "@/lib/not-built";
import { FindingDetail, hasFindingDetail } from "./finding-detail";
import {
  FINDING_STATUSES,
  FINDING_STATUS_META,
  EvidenceMark,
  FindingStatusMark,
  NOT_FOUND_LINE,
  RunLink,
  VerificationMark,
  CitationList,
  CitationMark,
  confirmNeedsCheck,
  emptyListTitle,
  findingRun,
  isNotFound,
  missingChecksLine,
  servesEvidenceFilter,
  SEVERITIES,
  SEVERITY_META,
  SeverityTag,
  SeenIn,
  bySeverityThenRecent,
  count,
  countBySeverity,
  findingStatusMeta,
  useNameFrom,
  useWorkloadName,
  WorkloadOffersProvider,
} from "./finding-marks";
import { useWorkloadOffers } from "@/lib/workloads";
import { listAgents } from "@/lib/api/l2";
import { ask, type Door, type Finding, type FindingList, type FindingStatus, type Scope } from "@/lib/api/pending";
import { stamp } from "@/lib/when";
import { appName, useNames } from "@/lib/names";
import { withPage } from "@/lib/run-list";
import { testAppsOf, useTests } from "@/lib/test-apps";
import { TestAppsSwitch } from "./test-apps";
import { WINDOWS, WindowPick, type Win } from "./window-pick";
import { useOwnApp } from "@/lib/own-app";
import { exportFindings, exportLine, type FindingsFilters } from "@/lib/api/approvals-ui";

/**
 * Findings (features 11.1, 11.2, 11.3): what the four security workloads
 * reported, in one list.
 *
 * The list reads `GET /api/findings` with the workload, status, agent, run
 * and scope it is filtered to; severity and the search narrow what came back,
 * so the counts by severity above the table always describe the same rows the
 * table can show. Rows sort by severity, then the most recent first. A
 * finding opens in a modal over the list, the address unchanged: what it is,
 * the part that differs by workload (components/finding-detail.tsx), its
 * evidence (each entry opens its run's card), its status history, and the
 * control that changes its status with a note. `?id=` opens one on arrival.
 * `?run=`, `?workload=`, `?severity=` and `?status=` preset the filters, so a
 * run's page and the outcome dashboard can link here. `FindingsDrill` is the
 * same list narrowed by an href, drawn in a modal where a figure is clicked.
 *
 * The doors are named in lib/api/pending.ts.
 */

const LIMIT = 500;
/** How many reports of one finding the service sends unless asked for more. */
const FILINGS = 200;

/** The findings door page by page: the first page and every one loaded after it, and how many match in all. */
function useFindingPages(query: Record<string, string | number | undefined>) {
  const { answer, reload } = useDoor<FindingList>("findings", { query });
  const [held, setHeld] = useState<{ of: unknown; rows: Finding[]; next: string | null; busy: boolean; error: string } | null>(null);
  const first = useMemo(() => (answer?.state === "ok" && Array.isArray(answer.data?.findings) ? answer.data.findings : []), [answer]);
  // Pages loaded after another first page (another filter, a reload) are not this list's.
  const more = held && held.of === answer ? held : null;
  const rows = useMemo(() => (more ? withPage(first, more.rows) : first), [first, more]);
  const next = more ? more.next : answer?.state === "ok" ? (answer.data?.next ?? null) : null;
  const loadMore = async () => {
    if (!next || more?.busy) return;
    const at = { of: answer, rows: more?.rows ?? [], next, busy: true, error: "" };
    setHeld(at);
    const got = await ask<FindingList>("findings", { query: { ...query, cursor: next } });
    const ok = got.state === "ok" && Array.isArray(got.data?.findings);
    setHeld((h) =>
      h?.of !== at.of ? h : ok ? { ...at, rows: [...at.rows, ...got.data.findings], next: got.data.next ?? null, busy: false } : { ...at, busy: false, error: got.state === "error" ? got.message : "the service answered without them" },
    );
  };
  return { answer, reload, rows, total: answer?.state === "ok" && typeof answer.data?.total === "number" ? answer.data.total : rows.length, next, busy: more?.busy ?? false, error: more?.error ?? "", loadMore };
}

/** Under a list that holds fewer than match: the next page, or why it could not be read. */
function LoadMore({ next, busy, error, loadMore }: Pick<ReturnType<typeof useFindingPages>, "next" | "busy" | "error" | "loadMore">) {
  if (!next && !error) return null;
  return (
    <>
      {next && (
        <Button size="sm" variant="solid" tone="neutral" loading={busy} onClick={() => void loadMore()}>
          Load more
        </Button>
      )}
      {error && <span className="text-err" role="alert">The next findings could not be read: {error}</span>}
    </>
  );
}

/** Above a list under the evidence filter: how many findings it leaves out because their evidence can't be read, and the way to see them. */
export function UnreadEvidence({ list, onShow }: { list: FindingList | null | undefined; onShow: () => void }) {
  const n = list?.evidence_unreadable;
  if (typeof n !== "number" || !(n > 0)) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 text-[12px] text-dim" role="status">
      <span>{n === 1 ? "1 finding isn't shown: its evidence can't be read." : `${count(n)} findings aren't shown: their evidence can't be read.`}</span>
      <Button size="sm" variant="solid" tone="neutral" onClick={onShow}>
        Clear the evidence filter
      </Button>
    </p>
  );
}

/* A person's team is set on the IAM page; the platform answers a person with no team their own findings for "My team". */
const SCOPES: { id: Scope; label: string; title: string; off?: boolean }[] = [
  { id: "mine", label: "Mine", title: "Findings of runs you started" },
  { id: "team", label: "My team", title: "Findings of runs your team started; with no team set on the IAM page, your own" },
  { id: "all", label: "All", title: "Every finding you may see" },
];

const HEAD = ["Severity", "Finding", "App", "Status", "Run", "Last seen"];

/** The filters an address of this page names, as the findings door takes them: the page and the list in a modal read the same ones. */
function askedIn(q: { get(name: string): string | null }) {
  const at = (k: string) => q.get(k) ?? "";
  const scope = at("scope");
  const win = at("window");
  return {
    run: at("run"),
    workload: at("workload"),
    severity: at("severity"),
    status: at("status"),
    agent: at("agent"),
    /** The app's own verdict; "-" is none. */
    verdict: at("verdict"),
    /** `none`: only findings that cite no evidence. */
    evidence: at("evidence") === "none" ? "none" : "",
    // `mine`, `team` (the platform answers a person with no team their own) or every finding.
    scope: (scope === "mine" || scope === "team" ? scope : "all") as Scope,
    window: (WINDOWS.find((w) => w.id === win)?.id ?? "all") as Win,
    tests: at("tests") === "true",
  };
}

/** The app that reported a finding, and the use case it ran for where that has another name. */
function AppOf({ finding }: { finding: Finding }) {
  const workloadName = useWorkloadName();
  const f = finding;
  if (!f.agent) return <>{workloadName(f.workload)}</>;
  return (
    <span className="flex flex-col gap-0.5">
      <AppName id={f.agent} />
      {f.workload && f.workload !== f.agent && <span className="text-[10.5px] text-faint">for {workloadName(f.workload)}</span>}
    </span>
  );
}

/** A left click with no modifier: the one a modal takes over. Any other click opens the link as a link. */
const plainClick = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

const findingHref = (id: string) => `/findings?id=${encodeURIComponent(id)}`;

export const EVIDENCE_OPTIONS = [
  { value: "", label: "Any evidence" },
  { value: "none", label: "No evidence cited" },
];

/** What the detail says where the evidence list is empty. */
export const noEvidenceLine = (f: Pick<Finding, "evidence_cited">): string => (f.evidence_cited === false ? "The finding cites no evidence." : "No journal entry is linked to this finding.");

/** Where a refused status change is shown: the service's 400 is about the note, so it shows at the field; anything else under the button. */
export function triageRefusal(a: { state: string; status?: number; message?: string }): { at: "note" | "line"; message: string } | null {
  if (a.state !== "error") return null;
  return { at: a.status === 400 ? "note" : "line", message: a.message ?? "" };
}

/** The marks a row carries under its title: verification state and no evidence cited. */
export function RowMarks({ finding }: { finding: Finding }) {
  if (!finding.seen && !finding.verification && finding.evidence_cited !== false) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5">
      <SeenIn finding={finding} />
      <VerificationMark finding={finding} />
      <EvidenceMark finding={finding} />
    </div>
  );
}

/** A labelled filter. On a phone the filters sit two to a row (`wide` takes a whole row); from 640px up each has its `width`. */
function Filter({ label, width = "sm:w-44", wide = false, children }: { label: string; width?: string; wide?: boolean; children: ReactNode }) {
  return (
    <span className={`flex w-full min-w-0 flex-col gap-1 ${width} ${wide ? "col-span-2" : ""}`}>
      <span className="text-[11px] font-medium text-faint">{label}</span>
      {children}
    </span>
  );
}

function Block({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="flex items-baseline gap-2">
        <span className="text-[11px] font-semibold text-dim">{title}</span>
        {meta !== undefined && <span className="tnum text-[11px] text-faint">{meta}</span>}
      </span>
      {children}
    </div>
  );
}

/** How sure the run said it was. Read as a share when it is one, as a percentage otherwise. */
function confidenceText(c: unknown): string {
  if (typeof c !== "number" || !Number.isFinite(c) || c < 0) return "";
  return `${Math.round(c <= 1 ? c * 100 : c)}%`;
}

/* ═══════════════════ triage ═══════════════════ */

/** Change a finding's status, with a note that says why. */
function Triage({ finding, disabled = false, onChanged }: { finding: Finding | null; disabled?: boolean; onChanged: () => void }) {
  const [to, setTo] = useState<FindingStatus | "">("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** A 400 from the service is about the note (G-approvals-21: confirming an unverified finding names the check). */
  const [noteError, setNoteError] = useState("");
  const [pending, setPending] = useState<Door | null>(null);
  const options = FINDING_STATUSES.filter((s) => s !== finding?.status);
  const needsCheck = confirmNeedsCheck(finding, to);
  const ready = Boolean(finding && to && note.trim());

  const submit = async () => {
    if (!finding || !to || !note.trim()) return;
    setBusy(true);
    setError("");
    setNoteError("");
    const a = await ask<unknown>("findingTriage", { params: { id: finding.id }, body: { status: to, note: note.trim() } });
    setBusy(false);
    if (a.state === "pending") return setPending(a.door);
    const refused = triageRefusal(a);
    if (refused) return refused.at === "note" ? setNoteError(refused.message) : setError(refused.message);
    setTo("");
    setNote("");
    onChanged();
  };

  return (
    <Block title="Change status">
      <div className="flex flex-col gap-2.5 rounded-md border border-line bg-canvas p-3">
        <Field label="New status" hint={to ? `${FINDING_STATUS_META[to].means}.` : undefined}>
          <Pick<FindingStatus | "">
            value={to}
            onChange={setTo}
            disabled={disabled || busy}
            options={[{ value: "", label: "Choose a status" }, ...options.map((s) => ({ value: s, label: FINDING_STATUS_META[s].label }))]}
          />
        </Field>
        <Field label="Note" hint={needsCheck ? "Required: name the check that confirms it. The finding is unverified." : "Required. Kept in the finding's history."} error={noteError || undefined}>
          <Textarea
            value={note}
            onChange={(v) => {
              setNote(v);
              setNoteError("");
            }} rows={2} disabled={disabled || busy} placeholder="Why the status changes" />
        </Field>
        <span className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="solid" tone="ink" permission="approve" disabled={disabled || !ready} loading={busy} onClick={submit}>
            Change status
          </Button>
          {error && <span className="text-[11.5px] text-err">{error}</span>}
        </span>
        {(disabled || pending) && <NotConnectedNote door={pending ?? "findingTriage"} />}
      </div>
    </Block>
  );
}

/* ═══════════════════ one finding ═══════════════════ */

/** One finding in full. Presentational, apart from the triage control. */
export function FindingView({ finding, onChanged, onMoreFilings, partial = false }: { finding: Finding; onChanged: () => void; /** Reads more of its reports, where there are more. */ onMoreFilings?: () => void; /** Only the list's row is known; the finding's own door has not answered. */ partial?: boolean }) {
  /** The piece of evidence open over the page: the journal entry itself, with what it came from. */
  const [entry, setEntry] = useState<{ run: string; entry: string } | null>(null);
  const workloadName = useWorkloadName();
  const own = useOwnApp();
  const f = finding;
  const evidence = Array.isArray(f.evidence) ? f.evidence : [];
  const history = Array.isArray(f.history) ? f.history : [];
  const confidence = confidenceText(f.confidence);
  return (
    <div className="grid grid-cols-1 gap-x-6 gap-y-5 p-4 sm:p-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <SeverityTag severity={f.severity} />
          <FindingStatusMark status={f.status} />
          <SeenIn finding={f} />
          <VerificationMark finding={f} />
          <EvidenceMark finding={f} />
          <CitationMark finding={f} />
          {confidence && (
            <span className="text-[11px] text-faint" title="As the run recorded it">
              Confidence <span className="tnum font-medium text-dim">{confidence}</span>
            </span>
          )}
        </div>
        {missingChecksLine(f) && <p className="text-[11.5px] text-dim">{missingChecksLine(f)}</p>}
        <CitationList finding={f} />
        {f.summary && (
          <Block title="Summary">
            <p className="max-w-[86ch] text-[12.5px] leading-[1.55] break-words whitespace-pre-wrap text-mist">{f.summary}</p>
          </Block>
        )}
        {f.recommendation && (
          <Block title="Recommendation">
            <p className="max-w-[86ch] text-[12.5px] leading-[1.55] break-words whitespace-pre-wrap text-mist">{f.recommendation}</p>
          </Block>
        )}
        {hasFindingDetail(f) && (
          <div className="flex min-w-0 flex-col gap-3 border-t border-line pt-4">
            <span className="text-[12px] font-semibold text-fg">{workloadName(f.workload)}</span>
            <FindingDetail finding={f} />
          </div>
        )}
        {!f.summary && !f.recommendation && !hasFindingDetail(f) && <p className="text-[12px] text-faint">No summary, recommendation or detail recorded.</p>}
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-md border border-line px-3 py-2.5">
          <dt className="text-[11.5px] text-faint">Use case</dt>
          <dd className="text-[12px] text-fg">{workloadName(f.workload)}</dd>
          <dt className="text-[11.5px] text-faint">App</dt>
          <dd className="text-[12px] [overflow-wrap:anywhere] text-fg">{f.agent ? <AppName id={f.agent} /> : workloadName(f.workload)}</dd>
          <dt className="text-[11.5px] text-faint">Run</dt>
          <dd className="flex min-w-0 items-center [overflow-wrap:anywhere]">
            <RunLink run={findingRun(f)} hidden={(f as { runs_hidden?: boolean }).runs_hidden} />
          </dd>
          {f.owner?.name && (
            <>
              <dt className="text-[11.5px] text-faint">Owner</dt>
              <dd className="text-[12px] break-words text-fg">
                {f.owner.name}
                {f.owner.team ? <span className="text-faint"> · {f.owner.team}</span> : null}
              </dd>
            </>
          )}
          <dt className="text-[11.5px] text-faint">Reported</dt>
          <dd className="tnum text-[12px] text-fg" title={f.created_at}>
            {stamp(f.created_at)}
          </dd>
          {f.updated_at && (
            <>
              <dt className="text-[11.5px] text-faint">Updated</dt>
              <dd className="tnum text-[12px] text-fg" title={f.updated_at}>
                {stamp(f.updated_at)}
              </dd>
            </>
          )}
        </dl>

        {f.seen && f.seen.filings > 1 && Array.isArray(f.filings) && (
          <Block title="Seen in" meta={f.seen.runs ? `${count(f.seen.runs)} run${f.seen.runs === 1 ? "" : "s"}` : undefined}>
            <ul className="af-list flex max-h-60 flex-col overflow-y-auto rounded-md border border-line" data-filings>
              {f.filings.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-line px-3 py-1.5 last:border-b-0">
                  <SeverityTag severity={x.severity} />
                  <span className="tnum text-[11px] text-faint">{stamp(x.at)}</span>
                  <RunLink run={x.run} />
                </li>
              ))}
            </ul>
            {f.seen.filings > f.filings.length && (
              <span className="flex flex-wrap items-center gap-3">
                <span className="text-[11px] text-faint">The newest {count(f.filings.length)} of {count(f.seen.filings)} reports.</span>
                {onMoreFilings && (
                  <Button size="sm" variant="solid" tone="neutral" onClick={onMoreFilings}>
                    Load more
                  </Button>
                )}
              </span>
            )}
          </Block>
        )}

        <Block title="Evidence" meta={evidence.length || undefined}>
          {evidence.length === 0 ? (
            <p className="text-[12px] text-faint">{partial ? "—" : noEvidenceLine(f)}</p>
          ) : (
            <ul className="flex flex-col overflow-hidden rounded-md border border-line">
              {evidence.map((e, i) => (
                <li key={`${e.run}-${e.entry}-${i}`} className="border-b border-line last:border-b-0">
                  {!e.entry ? (
                    // It names no journal entry: nothing to open.
                    <div className="px-3 py-2 text-[12px] break-words text-fg">{e.label || e.ref || "Evidence without a name"}</div>
                  ) : (
                    <button type="button" aria-haspopup="dialog" onClick={() => setEntry({ run: e.run, entry: e.entry })} className="focusable flex w-full cursor-pointer flex-col gap-0.5 bg-surface px-3 py-2 text-left hover:bg-raise/50">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 text-[12px] font-medium break-words text-fg underline decoration-line-strong underline-offset-2">{e.label || `Entry ${e.entry}`}</span>
                        {e.kind && <Tag>{e.kind}</Tag>}
                      </span>
                      <span className="font-mono text-[10.5px] [overflow-wrap:anywhere] text-faint">
                        run {e.run} · entry {e.entry}
                      </span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Block>

        {entry && <LineageDrawer runId={entry.run} entryId={entry.entry} onClose={() => setEntry(null)} />}
        <Block title="Status history" meta={history.length || undefined}>
          {history.length === 0 ? (
            <p className="text-[12px] text-faint">{partial ? "—" : "No status change is recorded."}</p>
          ) : (
            <ol className="flex flex-col overflow-hidden rounded-md border border-line">
              {history.map((h, i) => (
                <li key={`${h.at}-${i}`} className="flex flex-col gap-1 border-b border-line px-3 py-2 last:border-b-0">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    {h.from ? (
                      <>
                        <FindingStatusMark status={h.from} />
                        <span className="text-[11px] text-faint">to</span>
                      </>
                    ) : (
                      <span className="text-[11px] text-faint">Reported as</span>
                    )}
                    <FindingStatusMark status={h.to} />
                  </span>
                  <span className="text-[11px] text-faint">
                    {h.by ? `${h.by} · ` : ""}
                    <span className="tnum" title={h.at}>
                      {stamp(h.at)}
                    </span>
                  </span>
                  {h.note && <span className="text-[12px] leading-[1.5] break-words text-mist">{h.note}</span>}
                </li>
              ))}
            </ol>
          )}
        </Block>

        {!own && <Triage finding={f} onChanged={onChanged} />}
      </div>
    </div>
  );
}

/** One finding in a modal. `row` is the list's copy, shown until the finding's own door answers; `href`, given, is its Go to page. */
function FindingPanel({ id, row, href, onClose, onChanged }: { id: string; row: Finding | null; href?: string; onClose: () => void; onChanged: () => void }) {
  const [filings, setFilings] = useState(FILINGS);
  const { answer, reload } = useDoor<Finding>("finding", { params: { id }, query: filings > FILINGS ? { filings } : {} });
  const full = answer?.state === "ok" && answer.data && typeof answer.data === "object" ? answer.data : null;
  const shown = full ?? row;
  const changed = () => {
    reload();
    onChanged();
  };
  return (
    <DrillModal
      title={shown?.title || "Finding"}
      href={href}
      onClose={onClose}
      subtitle={
        <span className="font-mono text-[10.5px] [overflow-wrap:anywhere]">
          {id}
          {shown?.agent ? <> · <AppName id={shown.agent} /></> : null}
          {shown ? " · not on the chain" : ""}
        </span>
      }
    >
      {isNotFound(answer) && <p className="px-5 pt-5 text-[12px] text-dim">{NOT_FOUND_LINE}</p>}
      {answer?.state === "error" && !isNotFound(answer) && (
        <div className="px-5 pt-5">
          <Banner tone="err" title="Could not read this finding">
            {answer.message}
          </Banner>
        </div>
      )}
      {answer?.state === "pending" && (
        <div className="flex flex-col gap-4 p-5">
          <NotConnected door={answer.door} />
          {!row && (
            <div className="max-w-[520px]">
              <Triage finding={null} disabled onChanged={changed} />
            </div>
          )}
        </div>
      )}
      {!answer && !shown && <p className="p-5 text-[12px] text-faint">Reading the finding…</p>}
      {shown && !isNotFound(answer) && <FindingView finding={shown} partial={!full} onChanged={changed} onMoreFilings={() => setFilings((n) => n + 1000)} />}
    </DrillModal>
  );
}

/* ═══════════════════ the list ═══════════════════ */

function FindingsTable({ rows, selected, onOpen }: { rows: Finding[]; selected: string | null; onOpen: (id: string) => void }) {
  return (
    // Below 1024px each row is a card: the title on top, then a line per column. The list then scrolls with the page.
    // From 1024px to 1440px, beside the sidebar, the Run column steps out and the run sits under the finding's title,
    // so every column is on screen with no sideways scroll.
    <TableScroll stack="md" className="af-list af-list-tall max-lg:max-h-none!">
      <table className="w-full border-collapse text-[11.5px]">
        <thead>
          <tr className="border-b border-line bg-raise/55 text-left text-[10.5px] text-faint">
            {HEAD.map((h, i) => (
              <th key={h} className={`py-2 font-medium whitespace-nowrap ${i === 0 ? "px-4" : "px-3"} ${h === "Run" ? "max-[1440px]:hidden" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => (
<RowOf key={f.id} what="This finding" table draw={() => (
            <tr key={f.id} onClick={() => onOpen(f.id)} className={`cursor-pointer border-b border-line align-top last:border-0 hover:bg-raise/50 ${selected === f.id ? "bg-raise/50" : ""}`}>
              <td className="px-4 py-2">
                <SeverityTag severity={f.severity} />
              </td>
              <td data-label="" className="max-w-[420px] min-w-[240px] px-3 py-2 max-lg:order-first max-lg:max-w-none max-lg:min-w-0">
                {/* Keeps its href for a new tab; a plain click opens the finding over the list. */}
                <Link
                  href={findingHref(f.id)}
                  prefetch={false}
                  data-drill-link=""
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!plainClick(e)) return;
                    e.preventDefault();
                    onOpen(f.id);
                  }}
                  className="focusable rounded-sm text-[12px] font-medium break-words text-fg hover:underline"
                >
                  {f.title || f.id}
                </Link>
                <div className="font-mono text-[10.5px] [overflow-wrap:anywhere] text-faint">{f.id}</div>
                <RowMarks finding={f} />
                <div className="mt-0.5 hidden text-[10.5px] lg:max-[1440px]:block">
                  <RunLink run={findingRun(f)} hidden={(f as { runs_hidden?: boolean }).runs_hidden} />
                </div>
              </td>
              <td className="px-3 py-2 text-dim">
                <AppOf finding={f} />
              </td>
              <td className="px-3 py-2">
                <FindingStatusMark status={f.status} />
                <div>
                  <FiledBy finding={f} />
                </div>
              </td>
              <td className="px-3 py-2 whitespace-nowrap max-[1440px]:hidden">
                <RunLink run={findingRun(f)} hidden={(f as { runs_hidden?: boolean }).runs_hidden} />
              </td>
              <td className="tnum px-3 py-2 whitespace-nowrap text-faint" title={f.created_at}>
                {stamp(f.created_at)}
              </td>
            </tr>
          )} />
))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** The workload filter's choices: each workload the register lists, by name. */
export function workloadOptions(offers: readonly { id: string; name: string }[]): { value: string; label: string }[] {
  return offers.map((w) => ({ value: w.id, label: w.name }));
}

/** What the list narrows by that an export does not take (it has no scope or search parameter), as one short sentence. */
export function notAppliedLine(whose: boolean, searched: boolean): string {
  const left = [whose ? "Whose" : "", searched ? "the search box" : ""].filter(Boolean);
  return left.length ? ` ${left.join(" and ").replace(/^t/, "T")} ${left.length > 1 ? "are" : "is"} not applied to an export.` : "";
}

/**
 * Export what the list's filters match (`GET /api/findings/export`), as CSV or JSON, through the shell's request:
 * one line says how many rows the file holds and whether it was kept to what you may see, or the service's refusal
 * (more than it exports at once: narrow the filters). The export does not take Whose, so a narrowed Whose says so.
 */
export function ExportFindings({ filters, whose, searched = false }: { filters: FindingsFilters; whose: Scope; /** The list's search box holds text: the export does not take it. */ searched?: boolean }) {
  const [busy, setBusy] = useState<"csv" | "json" | null>(null);
  const [line, setLine] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (format: "csv" | "json") => {
    setBusy(format);
    setLine(null);
    const e = await exportFindings(format, filters);
    if (e.ok) {
      const url = URL.createObjectURL(e.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = e.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    setLine({ ok: e.ok, text: exportLine(e) + (e.ok ? notAppliedLine(whose !== "all", searched) : "") });
    setBusy(null);
  };
  return (
    <span className="flex flex-col items-end gap-1" data-findings-export>
      <span className="flex gap-2">
        <Button size="sm" disabled={busy !== null} onClick={() => void run("csv")}>
          {busy === "csv" ? "Exporting…" : "Export CSV"}
        </Button>
        <Button size="sm" disabled={busy !== null} onClick={() => void run("json")}>
          {busy === "json" ? "Exporting…" : "Export JSON"}
        </Button>
      </span>
      {line && (
        <span className={`text-[11px] ${line.ok ? "text-faint" : "text-err"}`} role={line.ok ? "status" : "alert"} data-export-line>
          {line.text}
        </span>
      )}
    </span>
  );
}

function FindingsPage() {
  // The workload filter offers what the register lists (contracts/16 section 11.14), never a fixed list: one read,
  // shared with every row, panel and drill on the page.
  const offered = useWorkloadOffers();
  const offers = offered.data ?? [];
  const workloadName = useNameFrom(offered.data);
  const params = useSearchParams();
  const router = useRouter();
  const { run, workload, severity, status, agent, verdict, evidence, scope, window: win, tests } = askedIn(params);
  const [, setTests] = useTests();
  useNames();
  /** `?id=` opens a finding on arrival (a link from elsewhere); a click on a row opens one without touching the address. */
  const urlId = params.get("id");
  const [selected, setSelected] = useState<string | null>(urlId);
  // A new `?id=` while the page is open (a link followed from the assistant) opens that finding.
  const [arrived, setArrived] = useState(urlId);
  if (urlId !== arrived) {
    setArrived(urlId);
    if (urlId) setSelected(urlId);
  }
  const [q, setQ] = useState("");
  const [agents, setAgents] = useState<string[]>([]);
  /** Why the agents were not read: the agent filter then offers only those on the findings read, and says why. */
  const [agentsError, setAgentsError] = useState("");

  const hrefWith = useCallback(
    (next: Record<string, string | null>) => {
      const merged: Record<string, string | null> = { run, workload, severity, status, agent, verdict, evidence, scope: scope === "all" ? null : scope, window: win === "all" ? null : win, tests: tests ? "true" : null, ...next };
      const query = new URLSearchParams();
      for (const [k, v] of Object.entries(merged)) if (v) query.set(k, v);
      const s = query.toString();
      return `/findings${s ? `?${s}` : ""}`;
    },
    [run, workload, severity, status, agent, verdict, evidence, scope, win, tests],
  );
  /** Filters replace the address and keep the scroll. */
  const filter = useCallback((next: Record<string, string | null>) => router.replace(hrefWith(next), { scroll: false }), [router, hrefWith]);
  /** Closing a finding that arrived at `?id=` takes the id off the address, so a reload does not open it again. */
  const close = useCallback(() => {
    setSelected(null);
    if (urlId) router.replace(hrefWith({}), { scroll: false });
  }, [urlId, router, hrefWith]);

  const list = useFindingPages({ run, agent, workload, severity, status, verdict, evidence, scope, window: win, tests: tests ? "true" : "", limit: LIMIT });
  const { answer, reload, rows, total } = list;
  const testApps = testAppsOf(answer?.state === "ok" ? answer.data : null);

  useEffect(() => {
    let live = true;
    listAgents()
      .then((a) => {
        if (!live) return;
        setAgents(a.map((x) => x.id));
        setAgentsError("");
      })
      .catch((e) => {
        if (!live) return;
        setAgents([]);
        setAgentsError((e as Error).message);
      });
    return () => {
      live = false;
    };
  }, []);

  const searched = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((f) => [f.title, f.id, findingRun(f) ?? "", f.agent, appName(f.agent), f.summary ?? "", workloadName(f.workload)].some((x) => x.toLowerCase().includes(needle)));
  }, [rows, q, workloadName]);
  // The service's counts, over every match and not only the rows read here; a search narrows the rows on the page, and its counts are theirs.
  const counts: Partial<Record<string, number>> | null = q.trim() ? countBySeverity(searched) : (answer?.state === "ok" && answer.data?.by_severity) || null;
  const shown = useMemo(() => [...searched].sort(bySeverityThenRecent), [searched]);

  // Agents to filter by: the registry's, and any the findings name that it does not.
  const agentOptions = useMemo(() => [...new Set([...agents, ...rows.map((f) => f.agent), agent].filter(Boolean))].sort(), [agents, rows, agent]);
  const set = [workload, severity, status, agent, run, verdict, evidence].filter(Boolean).length + (win === "all" ? 0 : 1) + (scope === "all" ? 0 : 1) + (q.trim() ? 1 : 0);
  const selectedRow = selected ? (rows.find((f) => f.id === selected) ?? null) : null;

  return (
    <WorkloadOffersProvider value={offered}>
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-5 py-7" data-hue="red">
      <GroupHeader group="results" tab="findings" actions={<ExportFindings filters={{ run, agent, workload, severity, status, verdict, evidence, window: win === "all" ? "" : win, tests: tests ? "true" : "" }} whose={scope} searched={Boolean(q.trim())} />}>
        Each finding once, however many runs reported it.
      </GroupHeader>

      <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface px-4 py-3 elev-1">
        {/* On a phone: Whose and Search take a row each, the four picks two to a row. */}
        <div className="grid grid-cols-2 gap-x-3 gap-y-3 sm:flex sm:flex-wrap sm:items-end sm:gap-x-4">
          <span className="col-span-2 flex flex-col gap-1">
            <span className="text-[11px] font-medium text-faint">Whose</span>
            <span className="flex h-10 items-center rounded-md border border-line bg-canvas p-0.5 sm:h-8" role="radiogroup" aria-label="Whose findings">
              {SCOPES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={scope === s.id}
                  aria-disabled={s.off || undefined}
                  disabled={s.off}
                  title={s.title}
                  onClick={() => filter({ scope: s.id === "all" ? null : s.id })}
                  className={`focusable h-full flex-1 rounded-[5px] px-2.5 text-[11.5px] sm:flex-none font-medium whitespace-nowrap ${s.off ? "cursor-not-allowed text-ghost" : scope === s.id ? "cursor-pointer bg-surface text-fg elev-1" : "cursor-pointer text-faint hover:text-fg"}`}
                >
                  {s.label}
                  {s.off && <span className="ml-1 text-[10px] font-normal">not built</span>}
                </button>
              ))}
            </span>
          </span>
          <Filter label="Use case" width="sm:w-44">
            <Pick value={workload} onChange={(v) => filter({ workload: v || null })} aria-label="Use case" options={[{ value: "", label: "Every use case" }, ...workloadOptions(offers)]} />
          </Filter>
          <Filter label="Severity" width="sm:w-36">
            <Pick value={severity} onChange={(v) => filter({ severity: v || null })} aria-label="Severity" options={[{ value: "", label: "Every severity" }, ...SEVERITIES.map((s) => ({ value: s as string, label: SEVERITY_META[s].label }))]} />
          </Filter>
          <Filter label="Status" width="sm:w-36">
            <Pick
              value={status}
              onChange={(v) => filter({ status: v || null })}
              aria-label="Status"
              options={[{ value: "", label: "Every status" }, ...FINDING_STATUSES.map((s) => ({ value: s as string, label: FINDING_STATUS_META[s].label })), ...(status && !FINDING_STATUSES.includes(status as FindingStatus) ? [{ value: status, label: findingStatusMeta(status).label }] : [])]}
            />
          </Filter>
          <Filter label="App" width="sm:w-44">
            <Pick value={agent} onChange={(v) => filter({ agent: v || null })} aria-label="App" options={[{ value: "", label: "Every app" }, ...agentOptions.map((a) => ({ value: a, label: appName(a) }))]} />
            {agentsError && <span className="text-[10.5px] leading-[1.4] text-err" title={agentsError}>The apps could not be read.</span>}
          </Filter>
          {(evidence || servesEvidenceFilter(rows)) && (
            <Filter label="Evidence" width="sm:w-40">
              <Pick value={evidence} onChange={(v) => filter({ evidence: v || null })} aria-label="Evidence" options={EVIDENCE_OPTIONS} />
            </Filter>
          )}
          <Filter label="Search" width="sm:w-52" wide>
            <span className="flex h-9 items-center sm:h-8">
              <SearchBox value={q} onChange={setQ} placeholder="Title, id, run or app" width="w-full" />
            </span>
          </Filter>
          <Filter label="Window" width="sm:w-auto" wide>
            <span className="flex h-9 items-center sm:h-8">
              <WindowPick value={win} onChange={(w) => filter({ window: w === "all" ? null : w })} />
            </span>
          </Filter>
        </div>
        <TestAppsSwitch apps={testApps} on={tests} onChange={setTests} />
        {set > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <ActiveFilters
              items={[...(run ? [{ key: "run", label: `Run ${run}` }] : []), ...(verdict ? [{ key: "verdict", label: verdict === "-" ? "No verdict from the app" : `The app said ${verdict}` }] : [])]}
              onClear={(key) => filter({ [key]: null })}
            />
            <Button
              size="sm"
              variant="solid"
              tone="neutral"
              onClick={() => {
                setQ("");
                router.replace(tests ? "/findings?tests=true" : "/findings", { scroll: false });
              }}
            >
              Clear {set} filter{set === 1 ? "" : "s"}
            </Button>
          </div>
        )}
      </div>

      {answer?.state === "error" && (
        <Banner tone="err" title="Could not read the findings" action={<Button size="sm" variant="solid" tone="neutral" onClick={reload}>Try again</Button>}>
          {answer.message}
        </Banner>
      )}

      {answer?.state === "ok" && (
        // Three over two on a phone (six tracks: the first three take two each, the last two three each), five in a row from 640px.
        <div className="grid grid-cols-6 overflow-hidden rounded-md border border-line bg-surface sm:grid-cols-5" aria-label="Findings by severity">
          {SEVERITIES.map((s, i) => {
            const on = severity === s;
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                title={on ? "Show every severity" : `Show only ${SEVERITY_META[s].label.toLowerCase()}`}
                onClick={() => filter({ severity: on ? null : s })}
                className={`focusable -mr-px -mb-px flex min-w-0 cursor-pointer flex-col items-start gap-1.5 border-r border-b border-line px-3 py-2.5 text-left hover:bg-raise/50 sm:col-span-1 ${i < 3 ? "col-span-2" : "col-span-3"} ${on ? "bg-raise/80" : ""}`}
              >
                <SeverityTag severity={s} />
                <span className="tnum text-[22px] leading-none font-semibold tracking-[-0.02em] text-fg">{counts ? !counts[s] && seesSome(answer.data) ? <span className="text-[12px] font-normal text-faint">Not shown</span> : count(counts[s] ?? 0) : "—"}</span>
              </button>
            );
          })}
        </div>
      )}

      <section className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
        {evidence && answer?.state === "ok" && <UnreadEvidence list={answer.data} onShow={() => filter({ evidence: null })} />}
        <FindingsTable rows={shown} selected={selected} onOpen={setSelected} />
        {answer === null && <p className="px-4 py-6 text-[12px] text-faint">Reading the findings…</p>}
        {answer?.state === "pending" && (
          <div className="p-4">
            <NotConnected door={answer.door} />
          </div>
        )}
        {answer?.state === "error" && <p className="px-4 py-6 text-[12px] text-faint">Not read.</p>}
        {answer?.state === "ok" && shown.length === 0 && (
          <div className="p-4">
            {rows.length === 0 && notBuilt(notBuiltOf(answer.data), "producer") ? (
              <EmptyState title="Not built" />
            ) : rows.length === 0 ? (
              <EmptyState title={seesSome(answer.data) ? NONE_SEEN : emptyListTitle(answer.data?.scoped, set > 0, "finding")} />
            ) : (
              <EmptyState title="No finding matches" />
            )}
          </div>
        )}
        {answer?.state === "ok" && rows.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-2 text-[11px] text-faint">
            <span className="tnum">
              {shown.length === total ? `${count(total)} finding${total === 1 ? "" : "s"}` : `${count(shown.length)} of ${count(total)} findings shown`}
            </span>
            <span>Sorted by severity, then most recent.</span>
            {q.trim() && list.next && <span>The search covers the newest {count(rows.length)}.</span>}
            <LoadMore {...list} />
          </div>
        )}
      </section>

      {selected && <FindingPanel key={selected} id={selected} row={selectedRow} onClose={close} onChanged={reload} />}
    </div>
    </WorkloadOffersProvider>
  );
}

/* ═══════════════════ a list in a modal ═══════════════════ */

/**
 * The findings an href to the Findings page names (its workload, severity,
 * status, agent, run and scope), as the body of a modal opened from a figure.
 * It reads the findings door as the page does, narrows by severity as the page
 * does, and a row opens the finding in a modal above, with its status control.
 */
export function FindingsDrill({ href }: { href: string }) {
  const workloadName = useWorkloadName();
  const q = new URLSearchParams(href.split("?")[1] ?? "");
  const { window: win, tests, evidence: named, ...asked } = askedIn(q);
  const [evidence, setEvidence] = useState(named);
  const list = useFindingPages({ ...asked, evidence, window: win, tests: tests ? "true" : "", limit: LIMIT });
  const { answer, reload, rows, total } = list;
  const drill = useDrill();
  const shown = useMemo(() => [...rows].sort(bySeverityThenRecent), [rows]);
  const openFinding = (f: Finding) => drill.open((close) => <FindingPanel id={f.id} row={f} href={findingHref(f.id)} onClose={close} onChanged={reload} />);

  return (
    <div className="flex flex-col">
      {answer === null && <p className="px-4 py-6 text-[12px] text-faint">Reading the findings…</p>}
      {answer?.state === "pending" && (
        <div className="p-4">
          <NotConnected door={answer.door} />
        </div>
      )}
      {answer?.state === "error" && (
        <div className="p-4">
          <Banner tone="err" title="Could not read the findings" action={<Button size="sm" variant="solid" tone="neutral" onClick={reload}>Try again</Button>}>
            {answer.message}
          </Banner>
        </div>
      )}
      {evidence && answer?.state === "ok" && <UnreadEvidence list={answer.data} onShow={() => setEvidence("")} />}
      {answer?.state === "ok" && shown.length === 0 && (
        <div className="p-4">{rows.length === 0 && notBuilt(notBuiltOf(answer.data), "producer") ? <EmptyState title="Not built" /> : <EmptyState title={rows.length === 0 && (answer.data?.scoped === true || seesSome(answer.data)) ? NONE_SEEN : "No finding matches"} />}</div>
      )}
      {shown.length > 0 && (
        // Below 1024px each finding is a card of "label: value" lines. From 1024px, in the modal's width, the Run column
        // steps out and the run sits under the finding's title, so every column is in the modal with no sideways scroll.
        <TableScroll stack="md">
          <table className="w-full border-collapse text-[11.5px]">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="border-b border-line text-left text-[10.5px] text-faint">
                {HEAD.map((h, i) => (
                  <th key={h} className={`py-2 font-medium whitespace-nowrap ${i === 0 ? "px-4" : "px-3"} ${h === "Run" ? "lg:hidden" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((f) => (
<RowOf key={f.id} what="This finding" table draw={() => (
                <tr key={f.id} onClick={() => openFinding(f)} className="cursor-pointer border-b border-line align-top last:border-0 hover:bg-raise/50">
                  <td className="px-4 py-2">
                    <SeverityTag severity={f.severity} />
                  </td>
                  <td data-label="" className="max-w-[360px] min-w-[220px] px-3 py-2 max-lg:order-first max-lg:max-w-none max-lg:min-w-0">
                    <Link
                      href={findingHref(f.id)}
                      prefetch={false}
                      data-drill-link=""
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!plainClick(e)) return;
                        e.preventDefault();
                        openFinding(f);
                      }}
                      className="focusable rounded-sm text-[12px] font-medium break-words text-fg hover:underline"
                    >
                      {f.title || f.id}
                    </Link>
                    <div className="font-mono text-[10.5px] [overflow-wrap:anywhere] text-faint">{f.id}</div>
                    <RowMarks finding={f} />
                    <div className="mt-0.5 hidden text-[10.5px] lg:block">
                      <RunLink run={findingRun(f)} hidden={(f as { runs_hidden?: boolean }).runs_hidden} />
                    </div>
                  </td>
                  <td className="px-3 py-2 text-dim">
                    <AppOf finding={f} />
                  </td>
                  <td className="px-3 py-2">
                    <FindingStatusMark status={f.status} />
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap lg:hidden">
                    <RunLink run={findingRun(f)} hidden={(f as { runs_hidden?: boolean }).runs_hidden} />
                  </td>
                  <td className="tnum px-3 py-2 whitespace-nowrap text-faint" title={f.created_at}>
                    {stamp(f.created_at)}
                  </td>
                </tr>
              )} />
))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {answer?.state === "ok" && rows.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-2 text-[11px] text-faint">
          <span className="tnum">{rows.length < total ? `${count(rows.length)} of ${count(total)} findings shown` : `${count(total)} finding${total === 1 ? "" : "s"}`}</span>
          <span>Sorted by severity, then most recent.</span>
          <LoadMore {...list} />
        </div>
      )}
      {drill.element}
    </div>
  );
}

export function FindingsView() {
  return (
    <Suspense>
      <FindingsPage />
    </Suspense>
  );
}
