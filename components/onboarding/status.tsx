"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Mono, Status } from "../ui";
import { DrillModal } from "../drill";
import { Field, Textarea } from "../forms";
import { Failure } from "../pending";
import { PageHeader } from "../section";
import { useSession } from "@/lib/use-session";
import { bundleActions, bundleProgress, progressOf, utc, type BundleRead, type Kind, type ProgressRow, type StepState } from "./logic";
import {
  approveWorkload,
  approveUseCase,
  NotServed,
  readBundle,
  readChangeRequests,
  readSecondPerson,
  readStatus,
  Refused,
  requestChanges,
  takeStep,
  type ChangeItem,
  type ChangeRequest,
  type Status as RecordsRead,
} from "@/lib/api/onboarding";

/**
 * Where an onboarded workload stands: each approval, done or waiting and who can give it, as the service answers now.
 * The approver acts here, item by item: approve exactly what was submitted, or request changes, which sends it back
 * without making them an editor (an editor may no longer approve). The key was shown once at submission, never again.
 *
 * With a bundle id (`?bundle=`), everything is read from the onboarding bundle (`GET /api/onboarding/{id}`): its steps,
 * who may take each, and the address each is taken at. Without one (a service that does not serve the bundle), the
 * attachment or application and its use case are read from their own addresses.
 */

const TONE: Record<StepState, "ok" | "warn" | "err" | "neutral"> = { done: "ok", waiting: "warn", failed: "err", not_needed: "neutral" };
const WORD: Record<StepState, string> = { done: "done", waiting: "waiting", failed: "missing", not_needed: "not needed" };

/** One item waiting for an approver, whichever way it was read. */
interface Waiting {
  /** The approval step it is (`workload_approval`, `use_case_approval`): the progress row it belongs to. */
  key: string;
  title: string;
  permission: string;
  /** Why this person may not approve it, when the second-person rule keeps them out; else "". */
  barred: string;
  /** Where a change request goes (the inbox answers for itself whether it takes it); null when the item has no id yet. */
  change: ChangeItem | null;
  /** What approving records, in one line. */
  approveLine: string;
  approve: () => Promise<unknown>;
}

interface View {
  name: string;
  rows: ProgressRow[];
  waiting: Waiting[];
  keyPrefix: string | null;
}

interface Loaded {
  view: View | null;
  error: string;
  reload: () => void;
}

const nameOf = (p: { email?: string; name?: string; sub?: string } | null | undefined): string => (p ? p.name || p.email || p.sub || "" : "");
const at = (t: string | null | undefined): string => (t ? ` · ${utc(t)}` : "");

/** Who approved the workload and the use case, as their records say, keyed by the bundle step each answers. */
function approvers(r: RecordsRead): Record<string, string> {
  const out: Record<string, string> = {};
  const a = r.workload?.approval;
  if (a?.state === "approved" && nameOf(a.by)) out.workload_approval = `by ${nameOf(a.by)}${at(a.at)}`;
  if (r.useCase?.state === "approved" && nameOf(r.useCase.approved_by)) out.use_case_approval = `by ${nameOf(r.useCase.approved_by)}`;
  return out;
}

/** The bundle's view: its steps, as the service reads them now. Reads nothing when `bundle` is null. */
function useBundleView(kind: Kind, id: string, bundle: string | null, me: string): Loaded {
  const [read, setRead] = useState<BundleRead | null>(null);
  /** Who gave each step that is done, from the workload's and the use case's own records. */
  const [by, setBy] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const reload = useCallback(() => {
    if (!bundle) return;
    readBundle(bundle)
      .then((b) => {
        setRead(b);
        setError("");
        return readStatus(kind, b.workload_id).then((r) => setBy(approvers(r)));
      })
      .catch((e: Error) => setError(e.message));
  }, [bundle, kind]);
  useEffect(reload, [reload]);
  if (!read) return { view: null, error, reload };
  const waiting = bundleActions(kind, read, me).map(
    (a): Waiting => ({
      key: a.step.step,
      title: a.title,
      permission: a.step.permission,
      barred: a.barred,
      change: a.changeKind === "workload" ? { kind: "workload", id: read.workload_id } : a.changeKind === "use_case" && read.use_case_id ? { kind: "use_case", id: read.use_case_id } : null,
      approveLine:
        a.step.step === "workload_approval"
          ? `Approved exactly at the digest it was submitted at (${String(a.step.body.digest ?? "").slice(0, 19)}…)${kind === "agent" ? "; its key works from then" : ""}.`
          : "Recorded with your name; runs of its workload may then start.",
      approve: () => takeStep(a.step),
    }),
  );
  return { view: { name: read.workload_id || id, rows: bundleProgress(kind, read, by), waiting, keyPrefix: read.key_prefix }, error, reload };
}

/** The view read from the attachment or application and its use case, for a service without the bundle. Reads nothing unless `on`. */
function useRecordsView(kind: Kind, id: string, on: boolean, me: string): Loaded {
  const [read, setRead] = useState<RecordsRead | null>(null);
  const [error, setError] = useState("");
  /** Whether a second person must approve; unknown (not read) is treated as yes, the service's default. */
  const [second, setSecond] = useState(true);
  const reload = useCallback(() => {
    if (!on) return;
    readStatus(kind, id)
      .then((r) => {
        setRead(r);
        setError("");
      })
      .catch((e: Error) => setError(e.message));
  }, [kind, id, on]);
  useEffect(() => {
    reload();
    if (on) void readSecondPerson().then((r) => setSecond(r.value !== false));
  }, [reload, on]);
  if (!read) return { view: null, error, reload };
  const w = read.workload;
  const waiting: Waiting[] = [];
  if (w && w.asked && w.approval?.state !== "approved") {
    const mine = second && Boolean(w.approval?.proposed_by?.some((p) => p.toLowerCase() === me));
    const digest = w.policy_digest ?? w.approval?.digest ?? "";
    waiting.push({
      key: "workload_approval",
      title: kind === "agent" ? "Attachment of the agent" : "The application",
      permission: "configure",
      barred: mine ? "You proposed this, so someone else approves it" : "",
      change: { kind: "workload", id: w.id },
      approveLine: `Approved exactly as its policy stands now (digest ${digest.slice(0, 19)}…)${kind === "agent" ? "; its key works from then" : ""}.`,
      approve: () => approveWorkload(w, digest),
    });
  }
  const uc = read.useCase;
  if (uc?.state === "awaiting_approval") {
    const mine = second && Boolean(me && uc.registered_by?.email?.toLowerCase() === me);
    waiting.push({
      key: "use_case_approval",
      title: `Use case ${uc.name}`,
      permission: "approve",
      barred: mine ? "You registered this use case, so someone else approves it" : "",
      change: { kind: "use_case", id: uc.id },
      approveLine: "Recorded with your name; runs of its workload may then start.",
      approve: () => approveUseCase(uc.id),
    });
  }
  return { view: { name: w?.name ?? id, rows: progressOf(kind, w, read.useCase), waiting, keyPrefix: w?.key_prefix ?? null }, error, reload };
}

export function OnboardingStatus({ kind, id, bundle }: { kind: Kind; id: string; bundle: string | null }) {
  const { session } = useSession();
  const me = (session?.email ?? "").toLowerCase();
  const fromBundle = useBundleView(kind, id, bundle, me);
  const fromRecords = useRecordsView(kind, id, !bundle, me);
  const { view, error, reload } = bundle ? fromBundle : fromRecords;
  return <StatusScreen kind={kind} id={id} view={view} error={error} reload={reload} />;
}

const permissionOf = (p: string): "approve" | "configure" => (p === "approve" ? "approve" : "configure");

function StatusScreen({ kind, id, view, error, reload }: { kind: Kind; id: string; view: View | null; error: string; reload: () => void }) {
  /** Change requests already made, per item, or why they could not be read for that item (not served, or refused). */
  const [changes, setChanges] = useState<Record<string, ChangeRequest[] | string>>({});
  const [action, setActionNow] = useState<{ what: "approve" | "changes"; on: Waiting } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  /** Items whose change request the service refused as not possible now (409), with its sentence: the button is then off for them. */
  const [cannotChange, setCannotChange] = useState<Record<string, string>>({});
  /** Bumped after each action, so the change requests are read again. */
  const [acted, setActed] = useState(0);
  /** Open or close an action dialog: each starts clean, so a refusal or a note never carries into the next one. */
  const setAction = (a: { what: "approve" | "changes"; on: Waiting } | null) => {
    setActionNow(a);
    setActionError("");
    setNote("");
  };

  const itemsKey = (view?.waiting ?? [])
    .flatMap((w) => (w.change ? [`${w.change.kind}:${w.change.id}`] : []))
    .join(",");
  // The change requests of each waiting item, each read on its own: one the inbox refuses says so for that item only.
  useEffect(() => {
    if (!itemsKey) return;
    let live = true;
    void Promise.all(
      itemsKey.split(",").map(async (k) => {
        const [itemKind, itemId] = k.split(":") as [ChangeItem["kind"], string];
        const read = await readChangeRequests({ kind: itemKind, id: itemId }).catch((e: Error) => (e instanceof NotServed ? e.message : `the change requests could not be read: ${e.message}`));
        return [k, read] as const;
      }),
    ).then((pairs) => live && setChanges(Object.fromEntries(pairs)));
    return () => {
      live = false;
    };
  }, [itemsKey, acted]);
  const changesOf = (w: Waiting | undefined): ChangeRequest[] | string => (w?.change ? (changes[`${w.change.kind}:${w.change.id}`] ?? []) : []);
  /** The latest change request on the item a progress row reports, if any. */
  const askedOn = (row: ProgressRow): ChangeRequest | null => {
    const read = changesOf(view?.waiting.find((w) => w.key === row.step));
    return typeof read === "string" || read.length === 0 ? null : read[0];
  };

  const act = async () => {
    if (!action) return;
    setBusy(true);
    setActionError("");
    try {
      if (action.what === "changes" && action.on.change) await requestChanges(action.on.change, note.trim());
      else await action.on.approve();
      setAction(null);
      setActed((n) => n + 1);
      reload();
    } catch (e) {
      setActionError((e as Error).message);
      const item = action.on.change;
      if (action.what === "changes" && item && e instanceof Refused && e.status === 409) setCannotChange((c) => ({ ...c, [`${item.kind}:${item.id}`]: e.message }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-[900px] flex-col gap-4 px-5 py-7">
      <PageHeader
        title={`Onboarding: ${view?.name ?? id}`}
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
      {view && (
        <section className="flex flex-col rounded-md border border-line bg-surface">
          <header className="border-b border-line bg-raise/55 px-3 py-1.5 text-[12px] font-semibold">Approval progress</header>
          <ol className="flex flex-col divide-y divide-line">
            {view.rows.map((r) => {
              const asked = r.state === "waiting" ? askedOn(r) : null;
              return (
                <li key={r.what} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2">
                  <span className="w-[110px] shrink-0">
                    <Status tone={TONE[r.state]}>{asked ? "changes asked" : (r.word ?? WORD[r.state])}</Status>
                  </span>
                  <span className="text-[12.5px] font-medium text-fg">{r.what}</span>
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
            Shown once when it was submitted, never again{view.keyPrefix ? <> (<Mono className="text-[11px]">{view.keyPrefix}…</Mono>)</> : null}.
          </span>
        </section>
      )}
      {view && view.waiting.length > 0 && (
        <section className="flex flex-col rounded-md border border-line bg-surface">
          <header className="border-b border-line bg-raise/55 px-3 py-1.5 text-[12px] font-semibold">Waiting for an approver</header>
          {view.waiting.map((w) => {
            const read = changesOf(w);
            const noChange = !w.change ? "this item has no id the inbox can name yet" : typeof read === "string" ? read : (cannotChange[`${w.change.kind}:${w.change.id}`] ?? "");
            return (
              <div key={w.key} className="flex flex-col gap-1.5 border-b border-line px-3 py-2.5 last:border-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12.5px] font-medium text-fg">{w.title}</span>
                  <Mono className="text-[10.5px] text-faint">{w.permission}</Mono>
                  <span className="grow" />
                  <Button size="sm" variant="solid" tone="ok" permission={permissionOf(w.permission)} disabled={Boolean(w.barred)} title={w.barred || undefined} onClick={() => setAction({ what: "approve", on: w })}>
                    Approve
                  </Button>
                  <Button size="sm" variant="solid" tone="warn" permission={permissionOf(w.permission)} disabled={Boolean(noChange) || Boolean(w.barred)} title={noChange || w.barred || undefined} onClick={() => setAction({ what: "changes", on: w })}>
                    Request changes
                  </Button>
                </div>
                {w.barred && <span className="text-[11.5px] text-faint">{w.barred}.</span>}
                {typeof read !== "string" &&
                  read.map((c) => (
                    <span key={`${c.at}:${c.by}`} className="text-[11.5px] text-warn">
                      Changes asked by {c.by || "someone"}
                      {c.at ? ` at ${utc(c.at)}` : ""}: {c.note}
                    </span>
                  ))}
                {noChange && <span className="text-[11.5px] text-faint">Request changes: {noChange}.</span>}
              </div>
            );
          })}
        </section>
      )}
      {action && (
        <DrillModal title={action.what === "changes" ? `Request changes: ${action.on.title}` : `Approve: ${action.on.title}`} size="md" onClose={() => !busy && setAction(null)}>
          <div className="flex flex-col gap-3 p-4">
            {action.what === "changes" ? (
              <Field label="What should change" htmlFor="ob-note" hint="Sent to the proposer; the item is not edited, so you can approve the next version.">
                <Textarea id="ob-note" value={note} onChange={setNote} rows={4} />
              </Field>
            ) : (
              <p className="text-[12.5px] text-dim">{action.on.approveLine}</p>
            )}
            {actionError && (
              <p className="text-[12px] text-err" role="alert">
                {actionError}
              </p>
            )}
            <span className="flex justify-end gap-2">
              <Button size="sm" variant="solid" tone={action.what === "changes" ? "warn" : "ok"} loading={busy} disabled={action.what === "changes" && !note.trim()} onClick={() => void act()}>
                {action.what === "changes" ? "Send back" : "Approve"}
              </Button>
            </span>
          </div>
        </DrillModal>
      )}
    </div>
  );
}
