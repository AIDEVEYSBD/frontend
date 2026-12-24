"use client";

import type { ToolChanges } from "@/lib/tool-changes";
import { ToolChangeFacts } from "../tool-changes";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, Mono, Status } from "../ui";
import { DailyLimitLine } from "../inbox/daily-limit";
import { DrillModal } from "../drill";
import { Field, Textarea } from "../forms";
import { Failure } from "../pending";
import { PageHeader } from "../section";
import { useSession } from "@/lib/use-session";
import { useResource, type Resource } from "@/lib/data/resource";
import { ModeChoice } from "../apps/rule-mode";
import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { approveOff } from "@/lib/rule-mode";
import { whyNotApprove } from "@/lib/may-answer";
import type { ScreeningMode } from "@/lib/api/security-ui";
import { editHref } from "./resubmit";
import { ADD_REQUESTS, requestOf } from "@/lib/api/add-requests";
import { bundleActions, bundleProgress, bundleSaysWho, keyLine, progressOf, saidNo, stoppedKeyLine, stoppedOf, utc, type BundleRead, type Kind, type ProgressRow, type StepState, type Stopped, type UseCaseRead, type WorkloadRead } from "./logic";
import {
  approveUseCase,
  approveWorkload,
  bundleOf,
  bundlePath,
  INBOX_PATH,
  inboxReadings,
  pageOf,
  readApplicationApproval,
  recordPath,
  requestChanges,
  takeStep,
  USE_CASES_PATH,
  useCasesReadOf,
  workloadReadOf,
  type ChangeItem,
  type InboxReading,
  type Rejection,
  type WorkloadPage,
} from "@/lib/api/onboarding";

/**
 * Where an onboarded workload stands: each approval, done or waiting and who can give it, as the service answers now.
 * The approver acts here, item by item: approve exactly what was submitted, or request changes, which sends it back
 * without making them an editor (an editor may no longer approve). The key was shown once at submission, never again;
 * a new one is minted by rotation on the workload's own page.
 *
 * With a bundle id (`?bundle=`), everything is read from the onboarding bundle (`GET /api/onboarding/{id}`): its steps,
 * who may take each, and the address each is taken at. The register is read as well only while a done step does not
 * say who took it. Without a bundle id, the workload's record and its use case are read. Whether a change request can
 * be sent is the approvals inbox's own answer for the item (one `GET /api/inbox` for the page).
 */

const TONE: Record<StepState, "ok" | "warn" | "err" | "neutral"> = { done: "ok", waiting: "warn", failed: "err", not_needed: "neutral" };
const WORD: Record<StepState, string> = { done: "Done", waiting: "Waiting", failed: "Missing", not_needed: "Not needed" };

/** One item waiting for an approver, whichever way it was read. */
export interface Waiting {
  /** The approval step it is (`workload_approval`, `use_case_approval`): the progress row it belongs to. */
  key: string;
  title: string;
  permission: string;
  /** Why this person may not approve it, when the second-person rule keeps them out; else "". */
  barred: string;
  /** The inbox item it is; null when the item has no id yet. */
  change: ChangeItem | null;
  /** What approving records, in one line. */
  approveLine: string;
  /** Approving an agent or application takes the approver's choice of how its rules apply; a use case takes none. */
  needsMode?: boolean;
  /** What changed in its tools since the last approval. */
  changes?: ToolChanges | null;
  /** What registration asked for, when the record says. */
  asked?: ScreeningMode | null;
  approve: (mode?: ScreeningMode) => Promise<unknown>;
}

/** What the page shows once its reads have answered. `notFound` names what does not exist (the sentence of contracts/12 section 7). */
export interface View {
  name: string;
  rows: ProgressRow[];
  waiting: Waiting[];
  keyPrefix: string | null;
  /** Whether the workload's own approval is given (its key then works, whatever the control). */
  approved: boolean;
  /** It was rejected, refused or retired: nobody is asked for its approval. */
  stopped?: Stopped | null;
  /** The proposer when a key or service proposed it, with the persons behind it (none of them may approve). */
  machine: { key: string; behind: string[] } | null;
  /** The workload's latest run, the first-call check (RW-81); null: none yet; undefined: its record was not read. */
  lastRun?: { id: string; at: string; state: string } | null;
  /** The reader sees none of its runs, so no last run is told (never "none yet"). */
  runsHidden?: boolean;
}

/** The first-call check in one line (RW-81: the status page's `last_run`). */
export function firstCallLine(r: { id: string; at: string; state: string } | null, hidden = false): string {
  if (!r) return hidden ? `First call: ${RUNS_HIDDEN[0]!.toLowerCase()}${RUNS_HIDDEN.slice(1)}.` : "First call: none yet.";
  return `First call: ${[r.at ? utc(r.at) : "", r.state].filter(Boolean).join(" · ") || r.id}.`;
}

type Read = { view: View | null; error: string; notFound: string; reloads: (() => void)[] };

const nameOf = (p: { email?: string; name?: string; sub?: string } | null | undefined): string => (p ? p.name || p.email || p.sub || "" : "");

/** A resource's failure as one sentence ("" while it loads or when it answered). */
const failure = (r: Resource<unknown>): string => (r.status === "error" || r.status === "unavailable" ? (r.error?.text ?? "it could not be read") : "");
const isNotFound = (r: Resource<unknown>): boolean => r.status === "error" && r.error?.status === 404 && !r.error.unavailable;

/** Who approved the workload and the use case, as their records say, keyed by the bundle step each answers. */
export function approvers(w: WorkloadPage | undefined, useCase: UseCaseRead | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (w?.approval?.state === "approved" && w.approval.by) out.workload_approval = [`by ${w.approval.by}`, utc(w.approval.at)].filter(Boolean).join(" · ");
  if (useCase?.state === "approved" && nameOf(useCase.approved_by)) out.use_case_approval = `by ${nameOf(useCase.approved_by)}`;
  return out;
}

/** The persons behind a machine proposer, as the bundle's steps exclude them (the proposing key first). */
function machineOf(b: BundleRead): View["machine"] {
  if (b.proposed_by.kind !== "key" && b.proposed_by.kind !== "service") return null;
  const key = b.proposed_by.email || b.proposed_by.sub || "";
  const behind = [...new Set(b.steps.flatMap((s) => s.not))].filter((n) => n && n !== key);
  return { key, behind };
}

/** The bundle's view: its steps, as the service reads them now, and who took each done step. */
export function bundleView(kind: Kind, b: BundleRead, me: string, by: Record<string, string>): View {
  const waiting = bundleActions(kind, b, me).map(
    (a): Waiting => ({
      key: a.step.step,
      title: a.title,
      permission: a.step.permission,
      barred: a.barred,
      change: a.changeKind === "workload" ? { kind: "workload", id: b.workload_id } : a.changeKind === "use_case" && b.use_case_id ? { kind: "use_case", id: b.use_case_id } : null,
      approveLine:
        a.step.step === "workload_approval"
          ? `Approved exactly at the digest it was submitted at (${String(a.step.body.digest ?? "").slice(0, 19)}…)${kind === "agent" ? "; its key works from then" : ""}.`
          : "Recorded with your name; runs of its workload may then start.",
      needsMode: a.step.step === "workload_approval",
      changes: a.step.tool_changes ?? null,
      approve: (mode) => takeStep(a.step, a.step.step === "workload_approval" ? mode : undefined),
    }),
  );
  const approved = b.steps.some((s) => s.step === "workload_approval" && s.state === "approved");
  return { name: b.workload_id, rows: bundleProgress(kind, b, by), waiting, keyPrefix: b.key_prefix, approved, machine: machineOf(b) };
}

/** The view read from the workload's record and its use case, for a status page opened without a bundle id. */
export function recordsView(kind: Kind, w: WorkloadRead, uc: UseCaseRead | null, me: string, asked: ScreeningMode | null = null): View {
  const waiting: Waiting[] = [];
  const approved = w.approval?.state === "approved";
  if (!approved) {
    const mine = Boolean(me && w.approval?.proposed_by?.some((p) => p.toLowerCase() === me));
    const digest = w.policy_digest ?? w.approval?.digest ?? "";
    waiting.push({
      key: "workload_approval",
      title: kind === "agent" ? "Attachment of the agent" : "The application",
      permission: "configure",
      barred: mine ? "You proposed this, so someone else approves it" : "",
      change: { kind: "workload", id: w.id },
      approveLine: `Approved exactly as its policy stands now (digest ${digest.slice(0, 19)}…)${kind === "agent" ? "; its key works from then" : ""}.`,
      needsMode: true,
      changes: w.tool_changes ?? null,
      asked,
      approve: (mode) => (mode ? approveWorkload(w, digest, mode) : Promise.reject(new Error(approveOff("")))),
    });
  }
  if (uc?.state === "awaiting_approval") {
    waiting.push({
      key: "use_case_approval",
      title: `Use case ${uc.name}`,
      permission: "approve",
      barred: "", // one admin decides a use case, whoever registered it
      change: { kind: "use_case", id: uc.id },
      approveLine: "Recorded with your name; runs of its workload may then start.",
      approve: () => approveUseCase(uc.id),
    });
  }
  return { name: w.name, rows: progressOf(kind, w, uc), waiting, keyPrefix: w.key_prefix, approved, machine: null };
}

/** The view of one that was rejected, refused or retired: its own approval says so and is offered to nobody; a retired one waits for nothing at all. */
export function stoppedView(view: View, stopped: Stopped | null): View {
  if (!stopped) return view;
  const rows = view.approved ? view.rows : view.rows.map((r) => (r.step === "workload_approval" ? { ...r, state: "failed" as const, word: stopped.word, line: saidNo(stopped) } : r));
  return { ...view, rows, stopped, waiting: stopped.word === "Rejected" ? view.waiting.filter((w) => w.key !== "workload_approval") : [] };
}

/** The refusal of the request that asked for this one, from `GET /api/add-requests`; null when none says so. */
export function refusalIn(body: unknown, id: string): Rejection | null {
  const all = (body as { requests?: unknown } | null | undefined)?.requests;
  const r = (Array.isArray(all) ? all : []).map(requestOf).find((x) => x.state === "refused" && (x.connect_ref || x.app_id) === id);
  return r ? { by: r.decided_by?.name || r.decided_by?.email || "", at: r.decided_at, reason: r.reason } : null;
}

/** A retired one's request, read only then: the register says it was retired, not that an approver said no. */
function useStopped(record: Resource<WorkloadPage>, id: string): { stopped: Stopped | null; reading: boolean } {
  const w = record.data ? workloadReadOf(record.data) : null;
  const asks = useResource<Rejection | null>(w?.retired && w.approval?.state !== "approved" ? ADD_REQUESTS : null, (b) => refusalIn(b, id));
  return { stopped: w ? stoppedOf(w, asks.data ?? null) : null, reading: Boolean(w?.retired) && w?.approval?.state !== "approved" && asks.status === "loading" };
}

/** The status read through the bundle (`?bundle=`). Reads nothing when `bundle` is null. */
function useBundleRead(kind: Kind, bundle: string | null, me: string): Read {
  const b = useResource<BundleRead>(bundle ? bundlePath(bundle) : null, bundleOf);
  // Only while a done step does not say who took it: the records then name the approver.
  // Read too while its own approval waits: the record says which mode its registration asked for.
  // The record also says whether it was rejected or retired, which the bundle does not: it reads as awaiting there.
  const waits = Boolean(b.data?.steps.some((s) => s.step === "workload_approval" && s.state !== "approved"));
  const need = b.data && (!bundleSaysWho(b.data) || waits) ? b.data.workload_id : null;
  const record = useResource<WorkloadPage>(need ? recordPath(need) : null, pageOf);
  const cases = useResource<UseCaseRead[]>(need && b.data?.use_case_id ? USE_CASES_PATH : null, useCasesReadOf);
  const { stopped, reading } = useStopped(record, b.data?.workload_id ?? "");
  if (!bundle) return { view: null, error: "", notFound: "", reloads: [] };
  if (isNotFound(b)) return { view: null, error: "", notFound: `There is no onboarding bundle ${bundle}`, reloads: [b.reload] };
  if (!b.data) return { view: null, error: failure(b), notFound: "", reloads: [b.reload] };
  // Nobody is told it waits before its record said whether it does.
  if ((waits && record.status === "loading") || reading) return { view: null, error: "", notFound: "", reloads: [b.reload, record.reload] };
  const uc = cases.data?.find((u) => u.id === b.data?.use_case_id) ?? null;
  const asked = record.data?.rule_mode?.mode ?? null;
  const base = bundleView(kind, b.data, me, approvers(record.data, uc));
  const view = { ...base, waiting: base.waiting.map((w) => (w.needsMode ? { ...w, asked } : w)), ...(record.data ? { lastRun: record.data.last_run, runsHidden: record.data.runsHidden } : {}) };
  return { view: stoppedView(view, stopped), error: failure(b) || (waits ? failure(record) : ""), notFound: "", reloads: [b.reload, record.reload, cases.reload] };
}

/** The status read from the workload's record and its use case (no bundle id). Reads nothing unless `on`. */
function useRecordsRead(kind: Kind, id: string, on: boolean, me: string): Read {
  const record = useResource<WorkloadPage>(on ? recordPath(id) : null, pageOf);
  const cases = useResource<UseCaseRead[]>(on ? USE_CASES_PATH : null, useCasesReadOf);
  const { stopped, reading } = useStopped(record, id);
  if (!on) return { view: null, error: "", notFound: "", reloads: [] };
  if (isNotFound(record)) return { view: null, error: "", notFound: `There is no ${kind} ${id}`, reloads: [record.reload] };
  const error = failure(record) || failure(cases);
  if (!record.data || !cases.data || reading) return { view: null, error, notFound: "", reloads: [record.reload, cases.reload] };
  const uc = cases.data.find((u) => u.workload === id) ?? null;
  const view = { ...recordsView(kind, workloadReadOf(record.data), uc, me, record.data.rule_mode?.mode ?? null), lastRun: record.data.last_run, runsHidden: record.data.runsHidden };
  return { view: stoppedView(view, stopped), error, notFound: "", reloads: [record.reload, cases.reload] };
}

export function OnboardingStatus({ kind, id, bundle }: { kind: Kind; id: string; bundle: string | null }) {
  const { session } = useSession();
  const me = (session?.email ?? "").toLowerCase();
  const fromBundle = useBundleRead(kind, bundle, me);
  const fromRecords = useRecordsRead(kind, id, !bundle, me);
  const r = bundle ? fromBundle : fromRecords;
  const items = (r.view?.waiting ?? []).flatMap((w) => (w.change ? [w.change] : []));
  const inbox = useResource<unknown>(items.length ? INBOX_PATH : null);
  const [appApproval, setAppApproval] = useState<"record" | "enforce" | null>(null);
  useEffect(() => {
    if (kind !== "application") return;
    let live = true;
    void readApplicationApproval().then((x) => live && setAppApproval(x.value ?? null));
    return () => {
      live = false;
    };
  }, [kind]);
  const readings = inbox.data !== undefined ? inboxReadings(inbox.data, items) : null;
  const inboxError = failure(inbox);
  const reload = () => [...r.reloads, inbox.reload].forEach((f) => f());
  return <StatusScreen kind={kind} id={id} view={r.view && withInboxAnswer(r.view, inbox)} error={r.error} notFound={r.notFound} readings={readings} inboxError={inboxError} appApproval={appApproval} reload={reload} />;
}

const permissionOf = (p: string): "approve" | "configure" => (p === "approve" ? "approve" : "configure");

/** An action dialog's state: which item and what, its refusal and the note. Opening or closing one starts it clean. */
export interface ActionState {
  action: { what: "approve" | "changes"; on: Waiting } | null;
  error: string;
  note: string;
  /** The approver's choice of how its rules apply; empty until picked. */
  mode?: ScreeningMode | "";
}

/** Open (or close, with null) an action dialog: a refusal or a note never carries into the next one. */
export const openAction = (action: ActionState["action"]): ActionState => ({ action, error: "", note: "" });

/** Why "Request changes" is off for an item, from the inbox's own answer ("" when it can be sent). */
export function changeOff(w: Waiting, readings: Record<string, InboxReading> | null, inboxError: string): string {
  if (!w.change) return "this item has no id the inbox can name yet";
  if (inboxError) return `the approvals inbox could not be read: ${inboxError}`;
  if (!readings) return "reading the approvals inbox";
  return readings[`${w.change.kind}:${w.change.id}`]?.noChange ?? "the approvals inbox does not list this item";
}

/** Each waiting item with the inbox's own answer on whether this person may approve it; an item the inbox has no id for keeps what its bundle says. */
export const withInboxAnswer = (view: View, inbox: Pick<Resource<unknown>, "data" | "error">): View => ({ ...view, waiting: view.waiting.map((w) => (w.change ? { ...w, barred: whyNotApprove(inbox, w.change.kind, w.change.id) } : w)) });

export function StatusScreen({
  kind,
  id,
  view,
  error,
  notFound,
  readings,
  inboxError,
  appApproval,
  reload,
}: {
  kind: Kind;
  id: string;
  view: View | null;
  error: string;
  notFound: string;
  readings: Record<string, InboxReading> | null;
  inboxError: string;
  appApproval: "record" | "enforce" | null;
  reload: () => void;
}) {
  const [state, setState] = useState<ActionState>(openAction(null));
  const [busy, setBusy] = useState(false);
  const { action } = state;
  const setAction = (a: ActionState["action"]) => setState(openAction(a));
  const changesOn = (w: Waiting | undefined) => (w?.change ? (readings?.[`${w.change.kind}:${w.change.id}`]?.changes ?? []) : []);
  /** The latest change request on the item a progress row reports, while it is not yet answered by a resubmission (`current`). */
  const askedOn = (row: ProgressRow) => changesOn(view?.waiting.find((w) => w.key === row.step)).find((c, i) => i === 0 && c.current) ?? null;
  /** An approver sent it back: the proposer edits the waiting records (the workload, its own use case) in the wizard and resubmits (RW-81). */
  const asks = (view?.rows ?? []).flatMap((r) => askedOn(r) ?? []);
  const rejected = view?.stopped?.word === "Rejected" ? view.stopped : null;
  // The step itself says it was sent back, also when the inbox, which holds the note, could not be read.
  const sentBack = asks.length > 0 || Boolean(rejected) || Boolean(view?.rows.some((r) => r.step === "workload_approval" && r.state === "waiting" && r.word));

  const act = async () => {
    if (!action) return;
    setBusy(true);
    try {
      if (action.what === "changes" && action.on.change) await requestChanges(action.on.change, state.note.trim());
      else await action.on.approve(state.mode || undefined);
      setAction(null);
      reload();
    } catch (e) {
      setState((s) => ({ ...s, error: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  if (notFound) {
    return (
      <div className="mx-auto flex w-full max-w-[900px] flex-col gap-4 px-5 py-7">
        <PageHeader title="Not found" />
        <p className="text-[13px] text-fg" role="status">
          {notFound}.
        </p>
        <Link href="/workloads" className="focusable w-fit text-[12.5px] font-medium text-dim hover:underline">
          Back to Workloads
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[900px] flex-col gap-4 px-5 py-7">
      <PageHeader
        title={`Onboarding: ${view?.name || id}`}
        action={
          <Button size="sm" variant="solid" tone="neutral" onClick={reload}>
            Refresh
          </Button>
        }
      >
        {kind === "agent" ? "Agent" : "Application"} <Mono className="text-[12px]">{id}</Mono>
      </PageHeader>
      {error && <Failure what="The onboarding status could not be read" message={error} />}
      {!view && !error && <p className="text-[12px] text-faint">Reading the status…</p>}
      {view?.machine && (
        <p className="text-[12px] text-dim">
          Proposed by the key <Mono className="text-[11px]">{view.machine.key}</Mono>
          {view.machine.behind.length ? `, on behalf of ${view.machine.behind.join(", ")}; none of them may approve it.` : "; it may not approve it."}
        </p>
      )}
      {sentBack && (
        <p className="flex flex-wrap items-center gap-2 text-[12px] text-dim" data-resubmit>
          <span>
            {rejected && <>Rejected {saidNo(rejected).replace(/\.$/, "")}. </>}
            {asks.map((c) => (
              <span key={`${c.at}:${c.by}`}>
                {c.by || "An approver"} asked for changes: {c.note.replace(/\.$/, "")}.{" "}
              </span>
            ))}
            {!rejected && !asks.length && "An approver asked for changes. "}
            Change it and send it for approval again.
          </span>
          <Button size="sm" variant="solid" tone="ink" permission="configure" href={editHref(kind, id)}>
            Edit and resubmit
          </Button>
        </p>
      )}
      {view && view.lastRun !== undefined && (
        <p className="text-[12px] text-dim" data-first-call>
          {firstCallLine(view.lastRun, view.runsHidden)}
        </p>
      )}
      {view && (
        <section className="flex flex-col rounded-md border border-line bg-surface">
          <header className="border-b border-line bg-raise/55 px-3 py-1.5 text-[12px] font-semibold">Approval progress</header>
          <ol className="flex flex-col divide-y divide-line">
            {view.rows.map((r) => {
              const asked = r.state === "waiting" ? askedOn(r) : null;
              return (
                <li key={r.what} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2">
                  <span className="w-[110px] shrink-0">
                    <Status tone={TONE[r.state]}>{asked ? "Changes asked" : r.word ? r.word[0].toUpperCase() + r.word.slice(1) : WORD[r.state]}</Status>
                  </span>
                  <span className="text-[12.5px] font-medium text-fg">{asked || r.word ? r.what.replace(/ approved$/, "") : r.what}</span>
                  <span className="text-[11.5px] text-dim">{asked ? `${asked.by || "an approver"} asked for changes${asked.at ? ` at ${utc(asked.at)}` : ""}; waiting for the proposer` : r.line}</span>
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {view && (
        <section className="flex flex-col gap-1 rounded-md border border-line bg-surface px-3 py-2.5">
          <span className="text-[12px] font-semibold">Key</span>
          <span className="text-[12px] text-dim">
            Shown once when it was submitted, never again{view.keyPrefix ? <> (<Mono className="text-[11px]">{view.keyPrefix}…</Mono>)</> : null}. {view.stopped ? stoppedKeyLine(view.stopped) : keyLine(kind, view.approved, appApproval)}{" "}
            {(!view.stopped || view.stopped.word === "Rejected") && (
              <Link href={`/workloads/${encodeURIComponent(view.name || id)}`} className="focusable underline">
                Make a new key on its own page.
              </Link>
            )}
          </span>
        </section>
      )}
      {view && view.waiting.length > 0 && (
        <section className="flex flex-col rounded-md border border-line bg-surface">
          <header className="border-b border-line bg-raise/55 px-3 py-1.5 text-[12px] font-semibold">Waiting for an approver</header>
          {view.waiting.map((w) => {
            const off = changeOff(w, readings, inboxError);
            const changes = changesOn(w).filter((c) => !asks.includes(c)); // the one that stands is said above
            return (
              <div key={w.key} className="flex flex-col gap-1.5 border-b border-line px-3 py-2.5 last:border-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12.5px] font-medium text-fg" title={`Needs the ${w.permission} permission`}>
                    {w.title}
                  </span>
                  <span className="grow" />
                  <Button size="sm" variant="solid" tone="ok" permission={permissionOf(w.permission)} disabled={Boolean(w.barred)} title={w.barred || undefined} onClick={() => setAction({ what: "approve", on: w })}>
                    Approve
                  </Button>
                  <Button size="sm" variant="solid" tone="warn" permission={permissionOf(w.permission)} disabled={Boolean(off) || Boolean(w.barred)} title={off || w.barred || undefined} onClick={() => setAction({ what: "changes", on: w })}>
                    Request changes
                  </Button>
                </div>
                {w.barred && <span className="text-[11.5px] text-faint">{w.barred.replace(/\.$/, "")}.</span>}
                {changes.map((c) => (
                  <span key={`${c.at}:${c.by}`} className="text-[11.5px] text-warn">
                    Changes asked by {c.by || "someone"}
                    {c.at ? ` at ${utc(c.at)}` : ""}: {c.note}
                  </span>
                ))}
                {off && !w.barred && <span className="text-[11.5px] text-faint">Request changes: {off}.</span>}
              </div>
            );
          })}
        </section>
      )}
      {action && (
        <DrillModal title={action.what === "changes" ? `Request changes: ${action.on.title}` : `Approve: ${action.on.title}`} size="md" onClose={() => !busy && setAction(null)}>
          {action.what !== "changes" && action.on.change?.kind === "workload" && <DailyLimitLine id={action.on.change.id} />}
          <ActionBody state={state} busy={busy} onNote={(note) => setState((s) => ({ ...s, note }))} onMode={(mode) => setState((s) => ({ ...s, mode }))} onAct={() => void act()} />
        </DrillModal>
      )}
    </div>
  );
}

/** The body of an action dialog: the note or what approving records, the refusal, and the one action. Dismissing is the dialog's own Close. */
export function ActionBody({ state, busy, onNote, onMode = () => {}, onAct }: { state: ActionState; busy: boolean; onNote: (note: string) => void; onMode?: (mode: ScreeningMode) => void; onAct: () => void }) {
  const { action, error, note } = state;
  if (!action) return null;
  const off = action.what === "approve" && action.on.needsMode ? approveOff(state.mode ?? "") : "";
  return (
    <div className="flex flex-col gap-3 p-4">
      {action.what === "changes" ? (
        <Field label="What should change" htmlFor="ob-note" hint="Sent to the proposer; the item is not edited, so you can approve the next version.">
          <Textarea id="ob-note" value={note} onChange={onNote} rows={4} />
        </Field>
      ) : (
        <>
          <p className="text-[12.5px] text-dim">{action.on.approveLine}</p>
          <div>
            <ToolChangeFacts changes={action.on.changes ?? null} />
          </div>
          {action.on.needsMode && <ModeChoice app={action.on.change?.id ?? ""} value={state.mode ?? ""} asked={action.on.asked} onPick={onMode} />}
        </>
      )}
      {error && (
        <p className="text-[12px] text-err" role="alert">
          {error}
        </p>
      )}
      <span className="flex flex-wrap items-center justify-end gap-2">
        {off && <span className="text-[12px] text-dim">{off}</span>}
        <Button size="sm" variant="solid" tone={action.what === "changes" ? "warn" : "ok"} loading={busy} disabled={(action.what === "changes" && !note.trim()) || Boolean(off)} title={off || undefined} onClick={onAct}>
          {action.what === "changes" ? "Send back" : "Approve"}
        </Button>
      </span>
    </div>
  );
}
