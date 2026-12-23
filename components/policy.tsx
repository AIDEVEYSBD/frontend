"use client";
import { useDoorOff } from "@/lib/use-doors";
import { Failure } from "./pending";

import { PolicyBaseline } from "./policy-baseline";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Button, Mono, Status, Tag } from "./ui";
import { Banner } from "./overlays";
import { Field, Input, Switch, Textarea } from "./forms";
import { Pick } from "./select";
import { ChipEditor } from "./gate-form";
import { ControlMark } from "./control-ref";
import { TextDialog } from "./text-dialog";
import { Figures, JsonDetails, Section } from "./section";
import { DrillLink, DrillModal } from "./drill";
import { GroupHeader } from "./page-tabs";
import { displayIn, useNames } from "@/lib/names";
import { soon } from "@/lib/soon";
import { useSession } from "@/lib/use-session";
import { useMayApprove } from "@/lib/may-answer";
import { agentDocument, listAgents, type AgentSummary } from "@/lib/api/l2";
import { DoorError, auditLine } from "@/lib/api/l5";
import {
  CHANGE_STATES,
  approvePolicyChange,
  getPolicyChange,
  getPolicyTarget,
  listPolicyChanges,
  proposePolicyChange,
  rejectPolicyChange,
  rollbackPolicyChange,
  simulatePolicy,
  type ChangeState,
  type PolicyChange,
  type PolicyChangeList,
  type PolicyDiff,
  type PolicyTarget,
  type SimulationResult,
  type TargetKind,
  type TargetKinds,
  targetKindsOf,
} from "@/lib/api/l9";
import { failureLine, readPolicyTargets, type NotBuiltTarget } from "@/lib/api/security-ui";
import { ApiError } from "@/lib/api/shell";
import {
  CHANGE_STATE_META,
  RULING_META,
  SIM_WINDOWS,
  TARGET_LABEL,
  changeLine,
  changeSummary,
  diffCells,
  diffOf,
  draftOf,
  effectiveAt,
  effectiveProblem,
  byIdLine,
  fieldsOf,
  movesOf,
  changedFields,
  parseProposal,
  patchOf,
  proposedField,
  proposedLine,
  rollbackWords,
  simWindowOf,
  simulationGaps,
  simulationLine,
  targetLabel,
  changeTitle,
  targetLine,
  targetQuery,
  type Draft,
  type ProposalField,
} from "@/lib/policy";
import { limitsReadOf, movedTo } from "@/lib/limits-page";
import { whenText } from "@/lib/lifecycle";
import { restartField } from "@/lib/waiting";
import { kindsOf, useTwoPeople } from "@/lib/use-two-people";
import { stamp } from "@/lib/when";
import { everyWhileVisible } from "@/components/security/visible-interval";

/**
 * Policy as reviewed change.
 *
 * A policy target is a set of rules that decides what runs may do: the
 * estate's rate limits on starting runs, the breakers' thresholds, the
 * guardian's limits, and the release threshold (the estate's, or one
 * agent's own). None is written directly: a person proposes a change (with
 * its diff in the target's own words, and when it should take effect),
 * someone other than the proposer approves it, and it applies at its time.
 * An applied change can be rolled back: a change back, which a second person
 * approves like any other while the control second_person is on. With it off
 * the rollback applies at once and is raised on the attention queue. A
 * loosened setting (a limit, a block) is undone at once by one
 * person, since undoing it only tightens. Targets later phases own (an attached agent's grants,
 * peers, retention) are listed as not built. A definition's own `policy`
 * block keeps its path through versions and reviews, and is what the
 * simulation decides again, with the run engine's own decision, over the
 * calls the journals recorded; nothing a simulation does executes.
 *
 * Proposing needs the configure permission, and approving, rejecting and
 * rolling back need approve; the auditor reads
 * all of it and may simulate. The doors are lib/api/l9.ts; the words and the
 * form are lib/policy.ts.
 *
 * Nothing here moves the reader off the page: a change, its target, and the
 * proposal form each open in a modal (components/drill.tsx). `?change=` from
 * another page opens that change over the page.
 */

function DiffTable({ diff }: { diff: PolicyDiff }) {
  if (!diff.changes.length) return <p className="text-[11.5px] text-faint">Nothing moves.</p>;
  return (
    <div className="af-list overflow-x-auto rounded-md border border-line">
      <table className="af-stack w-full min-w-[420px] border-collapse text-[11.5px]">
        <thead>
          <tr className="border-b border-line bg-raise/40 text-left text-[10.5px] text-faint">
            <th className="px-3 py-1.5 font-medium">Rule</th>
            <th className="px-3 py-1.5 font-medium">Now</th>
            <th className="px-3 py-1.5 font-medium">Proposed</th>
          </tr>
        </thead>
        <tbody>
          {diff.changes.map((c) => {
            const cells = diffCells(c, diff.target.kind);
            return (
              <tr key={c.field} className="border-b border-line align-top last:border-0">
                <td data-label="" className="px-3 py-1.5 text-fg max-sm:font-medium">{restartField(diff.target.kind, c.field)?.label ?? c.label}</td>
                <td data-label="Now" className="max-w-[320px] px-3 py-1.5 font-mono text-[10.5px] break-words text-dim max-sm:max-w-none">{cells.from}</td>
                <td data-label="Proposed" className="max-w-[320px] px-3 py-1.5 font-mono text-[10.5px] break-words text-fg max-sm:max-w-none">{cells.to}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ChangeStatus({ state }: { state: ChangeState }) {
  const m = CHANGE_STATE_META[state];
  return <Status tone={m.tone}>{m.label}</Status>;
}

/** One change: its diff, why, who has had it, and the moves it still allows. Each move goes to its door and the answer replaces the change. */
export function ChangeDetail({ change, onMoved }: { change: PolicyChange; onMoved?: (c: PolicyChange, extra?: string) => void }) {
  const c = change;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [ask, setAsk] = useState<"reject" | "rollback" | null>(null);
  const moves = movesOf(c, useMayApprove("policy_change", c.state === "pending", c)(c.id));
  const back = rollbackWords(useTwoPeople(...kindsOf(c.target.kind)), c.target.kind);
  const moved = async (what: string, run: () => Promise<PolicyChange>) => {
    setBusy(what);
    setError("");
    try {
      const next = await run();
      setAsk(null);
      onMoved?.(next);
    } catch (e) {
      setAsk(null);
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };
  const asked = diffOf(c) !== c.diff && c.diff.summary.join("|") !== c.applied_diff?.summary.join("|");
  return (
    <div className="flex flex-col gap-3">
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-semibold text-fg">{changeTitle(c)}</span>
        <ChangeStatus state={c.state} />
        {c.emergency && <Tag tone="err">emergency</Tag>}
        <span className="grow" />
        <Mono className="text-[10.5px] break-all text-faint">
          {c.id}
          {auditLine(c.audit_id)}
        </Mono>
      </span>
      <p className="text-[11.5px] leading-[1.55] text-dim">{changeLine(c)}</p>
      <div className="flex flex-col gap-1">
        <span className="text-[11px] font-semibold text-dim">Why</span>
        <p className="text-[12px] leading-[1.55] text-fg">{c.reason}</p>
      </div>
      <DiffTable diff={diffOf(c)} />
      {asked && <p className="text-[11px] text-warn">Applied diff differs; as proposed: {c.diff.summary.join("; ")}.</p>}
      {c.effective_at && <p className="text-[11px] text-faint">Effective {whenText(c.effective_at)}.</p>}
      {c.rollback_of && (
        <p className="text-[11px] text-faint">
          Rolls back{" "}
          <ChangeLink id={c.rollback_of} className="focusable rounded-sm font-mono hover:underline">
            {c.rollback_of}
          </ChangeLink>
          .
        </p>
      )}
      {c.rolled_back_by && (
        <p className="text-[11px] text-faint">
          Rolled back by{" "}
          <ChangeLink id={c.rolled_back_by} className="focusable rounded-sm font-mono hover:underline">
            {c.rolled_back_by}
          </ChangeLink>
          .
        </p>
      )}

      <div className="flex flex-col gap-1">
        <span className="text-[11px] font-semibold text-dim">History</span>
        <ol className="flex flex-col gap-0.5">
          {c.history.map((h, i) => (
            <li key={`${h.state}-${i}`} className="text-[11px] leading-[1.5] text-faint">
              <span className="font-medium text-dim">{CHANGE_STATE_META[h.state as ChangeState]?.label ?? h.state}</span> {h.by ? `by ${h.by}` : ""} {whenText(h.at)}
              {h.note ? `: ${h.note}` : ""}
            </li>
          ))}
        </ol>
      </div>
      {(c.before || c.after) && <JsonDetails label="The rules before and after" value={{ before: c.before, after: c.after }} />}

      {(c.state === "pending" || c.state === "approved" || c.state === "applied") && (
        <div className="flex flex-col gap-2 border-t border-line pt-3">
          {c.state === "pending" && (
            <Field label="Approval note" hint="optional; kept on the change">
              <Input value={note} onChange={setNote} />
            </Field>
          )}
          <span className="flex flex-wrap items-center gap-2">
            {c.state === "pending" && (
              <Button size="sm" variant="solid" tone="ink" permission="approve" disabled={!moves.approve.open} loading={busy === "approve"} onClick={() => moved("approve", () => approvePolicyChange(c.id, note.trim()))}>
                Approve
              </Button>
            )}
            {moves.reject.open && (
              <Button size="sm" variant="solid" tone="err" permission="approve" onClick={() => setAsk("reject")}>
                Reject…
              </Button>
            )}
            {moves.rollback.open && (
              <Button size="sm" variant="solid" tone="err" permission="approve" onClick={() => setAsk("rollback")}>
                Roll back…
              </Button>
            )}
            {c.state === "pending" && !moves.approve.open && <span className="text-[11px] text-faint">{moves.approve.why}</span>}
          </span>
        </div>
      )}
      {error && (<p className="text-[11.5px] text-err">{error}</p>)}
      {ask === "reject" && (
        <TextDialog
          title={`Reject ${c.id}?`}
          what={`Closes it for good: ${changeSummary(c)}.`}
          label="Why"
          hint="Kept on the change, for whoever proposed it"
          missing="A rejection needs a reason."
          confirm="Reject"
          tone="err"
          permission="approve"
          busy={busy === "reject"}
          onConfirm={(reason) => moved("reject", () => rejectPolicyChange(c.id, reason))}
          onClose={() => setAsk(null)}
        />
      )}
      {ask === "rollback" && (
        <TextDialog
          title={`Roll back ${c.id}?`}
          what={`${back.what}: ${changeSummary(c)}.`}
          label="Why"
          hint="Who reviews this reads it first"
          missing="A rollback needs a reason."
          confirm={back.confirm}
          tone="err"
          permission="approve"
          busy={busy === "rollback"}
          onConfirm={(reason) => moved("rollback", () => rollbackPolicyChange(c.id, reason))}
          onClose={() => setAsk(null)}
        />
      )}
    </div>
  );
}

/**
 * One change read by its id, with its moves: the body of a change's modal
 * wherever a change is opened. A move answers with the change as it now
 * stands; a rollback answers with the change that undoes it, shown instead.
 */
export function ChangeView({ id, onMoved }: { id: string; onMoved?: () => void }) {
  const [shown, setShown] = useState(id);
  const [change, setChange] = useState<PolicyChange | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stop = false;
    getPolicyChange(shown)
      .then((c) => {
        if (stop) return;
        setChange(c);
        setError("");
      })
      .catch((e) => {
        if (stop) return;
        setChange(null);
        setError((e as Error).message);
      });
    return () => {
      stop = true;
    };
  }, [shown]);
  return (
    <div className="p-4">
      {error && <Failure inline what="The change could not be read" message={error} />}
      {!error && change?.id !== shown && <p className="text-[12px] text-faint">Reading the change…</p>}
      {change?.id === shown && (
        <ChangeDetail
          key={`${change.id}:${change.state}`}
          change={change}
          onMoved={(c) => {
            setChange(c);
            setShown(c.id);
            onMoved?.();
          }}
        />
      )}
    </div>
  );
}

/** A change named by its id, opened in a modal on a plain click; its "Go to page" is the Policy page with the change open, except on that page. */
/** A change's own page, the "Go to page" of the modal a changes row opens (W3-security-ui-21): the row never navigates. */
export const changePageHref = (id: string): string => `/policy?change=${encodeURIComponent(id)}`;

export function ChangeLink({ id, className, children }: { id: string; className?: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const href = `/policy?change=${encodeURIComponent(id)}`;
  return (
    <DrillLink href={href} title="Policy change" subtitle={id} size="lg" goTo={pathname === "/policy" ? null : href} modal={() => <ChangeView id={id} />} className={className}>
      {children}
    </DrillLink>
  );
}

/** The changes, newest first. A row opens its change; its target, the rules that target holds now. Presentational. */
export function ChangesListView({ list, selected, onSelect, onTarget, filtered = false }: { list: PolicyChangeList; /** The change open now, marked in the list. */ selected?: string | null; onSelect?: (c: PolicyChange) => void; onTarget?: (c: PolicyChange) => void; filtered?: boolean }) {
  if (!list.changes.length) {
    return <p className="text-[12px] text-faint">{filtered ? "No change matches." : "No policy change is on record."}</p>;
  }
  return (
    <ul className="flex flex-col overflow-hidden rounded-md border border-line">
      {list.changes.map((c) => (
        <li key={c.id} className={`border-b border-line last:border-b-0 ${selected === c.id ? "bg-raise/50" : ""}`}>
          <div
            role="button"
            tabIndex={0}
            aria-haspopup="dialog"
            onClick={() => onSelect?.(c)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
              e.preventDefault();
              onSelect?.(c);
            }}
            className="focusable flex w-full cursor-pointer flex-col gap-0.5 px-3 py-2 text-left hover:bg-raise/40"
          >
            <span className="flex flex-wrap items-center gap-2">
              {onTarget ? (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  title={`The rules ${changeTitle(c)} holds now`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onTarget(c);
                  }}
                  className="focusable relative cursor-pointer rounded-sm text-[12.5px] font-semibold text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg max-sm:before:absolute max-sm:before:inset-x-0 max-sm:before:-inset-y-[7px] max-sm:before:content-['']"
                >
                  {capital(changeTitle(c))}
                </button>
              ) : (
                <span className="text-[12.5px] font-semibold text-fg">{capital(changeTitle(c))}</span>
              )}
              <ChangeStatus state={c.state} />
              {c.emergency && <Tag tone="err">emergency</Tag>}
              <span className="grow" />
              <span className="tnum text-[10.5px] whitespace-nowrap text-faint">{stamp(c.proposed_at) || whenText(c.proposed_at)}</span>
            </span>
            <span className="truncate text-[11px] text-dim" title={changeSummary(c)}>{changeSummary(c)}</span>
            <span className="flex flex-wrap gap-x-1 text-[10.5px] text-faint">
              <span className="min-w-0 truncate">{c.proposed_by} ·</span>
              <Mono className="text-[10px] whitespace-nowrap">{c.id}</Mono>
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * The changes open on one target, for a page that proposes from its own form
 * (the guardian, an attached agent): what is already waiting, and where to
 * review it. Renders nothing when none is.
 */
export function OpenChanges({ target, tick = 0 }: { target: PolicyTarget; tick?: number }) {
  const [open, setOpen] = useState<PolicyChange[]>([]);
  /** Bumped when a change opened from here moves: the list is read again. */
  const [moved, setMoved] = useState(0);
  /** Why the changes waiting on review were not read: said, never taken as "none waiting". */
  const [failed, setFailed] = useState("");
  const query = targetQuery(target);
  useEffect(() => {
    let stop = false;
    listPolicyChanges({ target: query })
      .then((l) => {
        if (stop) return;
        setOpen(l.changes.filter((c) => c.state === "pending" || c.state === "approved"));
        setFailed("");
      })
      .catch((e) => {
        if (stop) return;
        setOpen([]);
        setFailed((e as Error).message);
      });
    return () => {
      stop = true;
    };
  }, [query, tick, moved]);
  if (failed) return <Failure inline message={`Pending changes could not be read: ${failed}`} />;
  if (!open.length) return null;
  return (
    <div className="flex flex-col gap-1 rounded-md border border-line bg-raise/30 px-3 py-2">
      <span className="text-[11px] font-semibold text-dim">Waiting on review</span>
      {open.map((c) => (
        <OpenChangeLink key={c.id} change={c} onMoved={() => setMoved((n) => n + 1)} />
      ))}
    </div>
  );
}

/** One change waiting on review, opened in a modal on a plain click (its moves are there). */
function OpenChangeLink({ change: c, onMoved }: { change: PolicyChange; onMoved: () => void }) {
  const pathname = usePathname();
  const href = `/policy?change=${encodeURIComponent(c.id)}`;
  return (
    <DrillLink
      href={href}
      title={changeTitle(c)}
      subtitle={`${c.id} · proposed by ${c.proposed_by || "—"}, ${whenText(c.proposed_at)}`}
      size="lg"
      goTo={pathname === "/policy" ? null : href}
      modal={() => <ChangeView id={c.id} onMoved={onMoved} />}
      className="focusable flex flex-wrap items-center gap-2 rounded-sm text-[11px] text-dim hover:underline"
    >
      <ChangeStatus state={c.state} />
      <span>{changeSummary(c)}</span>
      <span className="text-faint">by {c.proposed_by}</span>
    </DrillLink>
  );
}

/** Why a change, and when it takes effect: what every proposal carries besides its fields. */
export function ProposalNote({ reason, onReason, effective, onEffective, disabled }: { reason: string; onReason: (v: string) => void; effective: string; onEffective: (v: string) => void; disabled?: boolean }) {
  const late = effectiveProblem(effective);
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_240px]">
      <Field label="Why" hint="It stays on the change.">
        <Textarea rows={2} value={reason} onChange={onReason} disabled={disabled} placeholder="What changed, and why now" />
      </Field>
      <Field label="Effective" error={late || undefined} hint="your local time; empty applies it on approval">
        <Input type="datetime-local" value={effective} onChange={onEffective} disabled={disabled} />
      </Field>
    </div>
  );
}

function FieldEditor({ field, value, onChange, error, disabled }: { field: ProposalField; value: Draft[string]; onChange: (v: Draft[string]) => void; error?: string; disabled?: boolean }) {
  if (field.kind === "bool") {
    return (
      <div className="flex flex-col gap-1">
        <Switch label={field.label} checked={value === true} onChange={onChange} disabled={disabled} />
        {error && <span className="text-[11px] text-err">{error}</span>}
      </div>
    );
  }
  if (field.kind === "list") {
    return (
      <Field label={field.label} hint={field.hint} error={error}>
        <ChipEditor values={Array.isArray(value) ? value : []} onChange={onChange} disabled={disabled} invalid={Boolean(error)} />
      </Field>
    );
  }
  if (field.kind === "choice") {
    return (
      <Field label={field.label} hint={field.hint} error={error}>
        <Pick value={String(value)} onChange={onChange} options={field.choices ?? []} disabled={disabled} />
      </Field>
    );
  }
  if (field.kind === "json" || field.kind === "longtext") {
    return (
      <Field label={field.label} hint={field.hint} error={error}>
        <Textarea rows={3} mono={field.kind === "json"} value={String(value)} onChange={onChange} disabled={disabled} />
      </Field>
    );
  }
  return (
    <Field label={field.label} hint={field.hint} error={error}>
      <Input type={field.kind === "number" ? "number" : "text"} value={String(value)} onChange={onChange} disabled={disabled} />
    </Field>
  );
}

const ACT_CHOICES = [
  { value: "hold", label: "hold its next call at or above write" },
  { value: "stop", label: "stop the run" },
  { value: "raise", label: "only raise it for a person" },
];

/** The fields of this backend's targets the lib's reading of a value gets wrong: the guardian's acts are a choice, and an empty limit is off. */
function fieldsFor(target: TargetKind, current: Record<string, unknown> | null, inherits: Record<string, unknown> | null): ProposalField[] {
  return fieldsOf(target, current, inherits).map((f) => {
    if (target.kind !== "guardian") return f;
    if (f.name.startsWith("on_")) return { ...f, kind: "choice", choices: ACT_CHOICES, hint: undefined };
    if (f.kind === "number") return { ...f, hint: "empty switches this limit off" };
    return f;
  });
}

/** The rules a target holds now, for one of its ids, and what a null in them inherits. */
async function currentOf(target: TargetKind, id: string): Promise<{ rules: Record<string, unknown> | null; inherits: Record<string, unknown> | null }> {
  if (target.ids === "estate" || id === "estate") return { rules: target.current, inherits: null };
  const read = await getPolicyTarget(target.kind, id);
  return { rules: read.current, inherits: read.inherits };
}

/** The proposal form for one target: its fields read from the door, with what it refused marked on them. */
function ProposalFields({ target, id, current, inherits, onProposed, onMoved }: { target: TargetKind; id: string; current: Record<string, unknown> | null; inherits: Record<string, unknown> | null; onProposed: (c: PolicyChange) => void; /** Somebody else changed it since it was read: read it again. */ onMoved: () => void }) {
  const { can, loaded } = useSession();
  const editable = !loaded || can("configure");
  const fields = useMemo(() => fieldsFor(target, current, inherits), [target, current, inherits]);
  const [draft, setDraft] = useState<Draft>(() => draftOf(fields, current));
  const [reason, setReason] = useState("");
  const [effective, setEffective] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refused, setRefused] = useState<{ field: string; error: string } | null>(null);
  const [sim, setSim] = useState<SimulationResult | null>(null);
  const proposeDoor = useDoorOff("POST", "/api/policy/changes");
  const { patch, problems } = patchOf(fields, draft, current);
  const changed = Object.keys(patch);
  const blocked = !changed.length || Object.keys(problems).length > 0 || !reason.trim() || Boolean(effectiveProblem(effective));
  const propose = async () => {
    setBusy(true);
    setError("");
    setRefused(null);
    try {
      const c = await proposePolicyChange({ target: { kind: target.kind, id }, proposed: patch, effective_at: effectiveAt(effective), reason: reason.trim(), read: limitsReadOf(target.kind, patch, current) });
      setReason("");
      setEffective("");
      setSim(null);
      onProposed(c);
    } catch (e) {
      const field = proposedField(e);
      if (movedTo(e)) {
        setError("Someone changed this since you opened it. Your numbers are kept: save again to replace what stands now.");
        onMoved();
      } else if (field) setRefused({ field, error: (e as Error).message });
      else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-3">
      {!editable && <p className="text-[11.5px] text-warn">Proposing needs the configure permission.</p>}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {fields.map((f) => (
          <FieldEditor
            key={f.name}
            field={f}
            value={draft[f.name]}
            onChange={(v) => {
              setDraft((d) => ({ ...d, [f.name]: v }));
              setRefused(null);
            }}
            error={problems[f.name] ?? (refused?.field === f.name ? refused.error : undefined)}
            disabled={!editable}
          />
        ))}
      </div>
      <ProposalNote reason={reason} onReason={setReason} effective={effective} onEffective={setEffective} disabled={!editable} />
      <span className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="solid" tone="ink" permission="configure" disabled={blocked || proposeDoor.off} title={proposeDoor.why} loading={busy} onClick={propose}>
          {changed.length ? `Propose ${changed.length} change${changed.length === 1 ? "" : "s"}` : "No changes"}
        </Button>
        {changed.length > 0 && !reason.trim() && <span className="text-[11px] text-faint">A change needs a reason.</span>}
        {changed.length > 0 && reason.trim() && <span className="text-[11px] text-faint">Sends only {changed.join(", ")}; the rest keep their value.</span>}
      </span>
      {error && (<p className="text-[11.5px] text-err">{error}</p>)}
      {sim && <SimulationView result={sim} />}
    </div>
  );
}

function ProposeForm({ targets, agents, agentsError = "", kind, onKind, initialId = "estate", onProposed }: { targets: TargetKind[]; agents: AgentSummary[] | null; agentsError?: string; kind: string; onKind: (k: string) => void; initialId?: string; onProposed: (c: PolicyChange) => void }) {
  const target = targets.find((t) => t.kind === kind) ?? targets[0];
  const [id, setId] = useState(initialId);
  const [current, setCurrent] = useState<{ key: string; rules: Record<string, unknown> | null; inherits: Record<string, unknown> | null } | null>(null);
  const [error, setError] = useState("");
  const [again, setAgain] = useState(0);
  // A target is the estate's, the estate's or one saved agent's, or one approved attached agent's (listed in the target's by_id).
  const needs = target?.ids ?? "estate";
  const options =
    needs === "agent"
      ? (agents ?? []).map((a) => ({ value: a.id, label: a.name }))
      : needs === "estate_or_agent"
        ? [{ value: "estate", label: "The estate" }, ...(agents ?? []).map((a) => ({ value: a.id, label: a.name }))]
        : needs === "attached"
          ? Object.keys(target?.by_id ?? {}).map((a) => ({ value: a, label: a }))
          : [];
  const picked = needs === "estate" ? "estate" : options.some((o) => o.value === id) ? id : (options[0]?.value ?? "");
  const key = `${kind}:${picked}`;
  useEffect(() => {
    if (!target || !picked) return;
    let stop = false;
    currentOf(target, picked)
      .then((read) => {
        if (stop) return;
        setCurrent({ key, ...read });
        setError("");
      })
      .catch((e) => {
        if (!stop) setError((e as Error).message);
      });
    return () => {
      stop = true;
    };
  }, [target, picked, key, again]);
  if (!target) return null;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Field label="Target">
          <Pick value={kind} onChange={onKind} options={targets.map((t) => ({ value: t.kind, label: targetLabel(t.kind) }))} />
        </Field>
        {needs !== "estate" && (
          <Field label={needs === "estate_or_agent" ? "The estate, or one agent" : "Agent"} hint={options.length ? undefined : agentsError ? `the agents could not be read: ${agentsError}` : agents === null ? "the agents are being read" : "none on record"}>
            <Pick value={picked} onChange={setId} options={options} disabled={!options.length} />
          </Field>
        )}
      </div>
      {error && (<p className="text-[11.5px] text-err">{error}</p>)}
      {current?.key === key && <ProposalFields key={key} target={target} id={picked} current={current.rules} inherits={current.inherits} onProposed={onProposed} onMoved={() => setAgain((n) => n + 1)} />}
    </div>
  );
}

/** What a simulation found. Presentational. */
export function SimulationView({ result }: { result: SimulationResult }) {
  const r = result;
  const gaps = simulationGaps(r);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[12px] text-fg">{simulationLine(r)}</p>
      <Figures
        items={[
          { k: "runs ruled", v: r.runs },
          { k: "calls ruled", v: r.calls },
          { k: "newly refused", v: r.summary.newly_refused },
          { k: "newly gated", v: r.summary.newly_gated },
          { k: "newly allowed", v: r.summary.newly_allowed },
        ]}
      />
      <p className="text-[10.5px] text-faint">
        {r.target.kind === "spec" ? `${r.target.id}'s policy` : targetLine(r.target)} · {whenText(r.window.from)} to {whenText(r.window.to)} · nothing was executed
      </p>
      {r.changed.length > 0 && (
        <div className="af-list af-sticky-first overflow-x-auto rounded-md border border-line">
          <table className="af-stack w-full min-w-[860px] border-collapse text-[11.5px]">
            <thead>
              <tr className="border-b border-line bg-raise/40 text-left text-[10.5px] text-faint">
                <th className="px-3 py-1.5 font-medium">Run</th>
                <th className="px-3 py-1.5 font-medium">Tool</th>
                <th className="px-3 py-1.5 font-medium">Was</th>
                <th className="px-3 py-1.5 font-medium">Would be</th>
                <th className="px-3 py-1.5 font-medium">Control</th>
                <th className="px-3 py-1.5 font-medium">Why</th>
              </tr>
            </thead>
            <tbody>
              {r.changed.map((c) => (
                <tr key={`${c.run}:${c.entry}`} className="border-b border-line align-top last:border-0">
                  <td data-label="Run" className="px-3 py-1.5 max-sm:!bg-transparent">
                    <DrillLink href={`/runs?id=${encodeURIComponent(c.run)}`} className="focusable rounded-sm font-mono text-[10.5px] whitespace-nowrap text-dim hover:underline">
                      {c.run}
                    </DrillLink>
                    <span className="block font-mono text-[10px] text-ghost">
                      {c.node} · {c.entry}
                    </span>
                  </td>
                  <td data-label="Tool" className="px-3 py-1.5 font-mono text-[10.5px] text-mist">{c.tool}</td>
                  <td data-label="Was" className="px-3 py-1.5">
                    <Status tone={RULING_META[c.was].tone}>{RULING_META[c.was].label}</Status>
                  </td>
                  <td data-label="Would be" className="px-3 py-1.5">
                    <Status tone={RULING_META[c.would_be].tone}>{RULING_META[c.would_be].label}</Status>
                  </td>
                  <td data-label="Control" className="px-3 py-1.5">
                    <ControlMark control={c.control} />
                  </td>
                  <td data-label="Why" className="max-w-[360px] px-3 py-1.5 leading-[1.5] text-dim max-sm:max-w-none">
                    {c.reason}
                    {c.redacted_args && <span className="block text-[10.5px] text-faint">Ruled on the redacted record: {c.redacted_args.join(", ")}.</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {gaps.map((g) => (
        <p key={g} className="text-[11px] text-warn">
          {g}.
        </p>
      ))}
    </div>
  );
}

/** Rule the recorded calls again under a proposal. It writes nothing, so a viewer may run it. */
export function SimulatePanel({ agents, agentsError = "", attached, preset, quiet = false }: { agents: AgentSummary[] | null; agentsError?: string; /** Each approved external agent's rules by id; null while the targets are read. */ attached: Record<string, Record<string, unknown>> | null; preset: string | null; quiet?: boolean }) {
  const simDoor = useDoorOff("POST", "/api/policy/simulate");
  const outside = Object.keys(attached ?? {});
  const names = useNames();
  // An external agent first: the saved agent's policy is only where the address names one, none is attached, or it is picked.
  const [asked, setAsked] = useState<"attached" | "agent" | null>(preset ? "agent" : null);
  const subject = asked ?? (attached !== null && !outside.length ? "agent" : "attached");
  const [id, setId] = useState(preset ?? "");
  const [span, setSpan] = useState("7d");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  /** Each of these belongs to one subject: picking another leaves them behind. */
  const [policy, setPolicy] = useState<{ key: string; text?: string; error?: string } | null>(null);
  const [edited, setEdited] = useState<{ key: string; text: string } | null>(null);
  const [outcome, setOutcome] = useState<{ key: string; result?: SimulationResult; error?: string; door?: boolean } | null>(null);
  const options = subject === "attached" ? outside.map((a) => ({ value: a, label: displayIn(names, a) })).sort((a, b) => a.label.localeCompare(b.label)) : (agents ?? []).map((a) => ({ value: a.id, label: a.name }));
  const picked = options.some((o) => o.value === id) ? id : (options[0]?.value ?? "");
  const key = `${subject}:${picked}`;
  useEffect(() => {
    if (!picked || subject !== "agent") return;
    let stop = false;
    agentDocument(picked)
      .then((doc) => {
        if (!stop) setPolicy({ key: `agent:${picked}`, text: JSON.stringify((doc as { spec?: { policy?: unknown } }).spec?.policy ?? {}, null, 2) });
      })
      .catch((e) => {
        if (!stop) setPolicy({ key: `agent:${picked}`, error: (e as Error).message });
      });
    return () => {
      stop = true;
    };
  }, [picked, subject]);
  // The proposal starts from the rules as they stand: a person edits what they mean to change.
  const rules = subject === "attached" ? (attached?.[picked] ?? null) : null;
  const seed = rules ? JSON.stringify(rules, null, 2) : policy?.key === key ? (policy.text ?? "") : "";
  const text = edited?.key === key ? edited.text : seed;
  const run = async () => {
    const parsed = parseProposal(text);
    if ("problem" in parsed) {
      setOutcome({ key, error: parsed.problem });
      return;
    }
    // An external agent's proposal is the fields that change, as its policy change sends them.
    const moved = rules ? changedFields(rules, parsed.proposed) : parsed.proposed;
    if (rules && !Object.keys(moved).length) {
      setOutcome({ key, error: "Nothing is changed: edit a rule first." });
      return;
    }
    setBusy(true);
    setOutcome(null);
    try {
      const w = simWindowOf(span, from, to);
      setOutcome({ key, result: await simulatePolicy({ ...(rules ? { target: { kind: "attached", id: picked } } : { agent: picked }), proposed: moved, window: w }) });
    } catch (e) {
      const at = e instanceof DoorError && typeof e.body.path === "string" ? ` (${e.body.path})` : "";
      setOutcome({ key, error: `${(e as Error).message}${at}`, door: true });
    } finally {
      setBusy(false);
    }
  };
  const shown = outcome?.key === key ? outcome : null;
  const error = shown?.error || (policy?.key === key ? policy.error : "");
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Field label="What is proposed for">
          <Pick value={subject} onChange={setAsked} options={[{ value: "attached", label: "An external agent's policy" }, { value: "agent", label: "A saved agent's policy" }]} />
        </Field>
        <Field label="Agent" hint={options.length || quiet || (subject === "attached" ? attached : agents) === null ? undefined : subject === "agent" && agentsError ? `the agents could not be read: ${agentsError}` : "none on record"}>
          <Pick value={picked} onChange={setId} options={options} disabled={!options.length} loading={!quiet && (subject === "attached" ? attached : agents) === null} />
        </Field>
        <Field label="Over" hint="runs that started in it">
          <Pick value={span} onChange={setSpan} options={SIM_WINDOWS} />
        </Field>
      </div>
      {span === "period" && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Field label="From">
            <Input type="datetime-local" value={from} onChange={setFrom} />
          </Field>
          <Field label="To">
            <Input type="datetime-local" value={to} onChange={setTo} />
          </Field>
        </div>
      )}
      <Field label="Proposed" hint={subject === "attached" ? "edit its rules; only what you change is tried, on its tool calls" : "edit the policy block, or paste a whole definition"}>
        <Textarea rows={8} mono value={text} onChange={(v) => setEdited({ key, text: v })} />
      </Field>
      <span className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="solid" tone="ink" disabled={!picked || !text.trim() || simDoor.off} title={simDoor.why} loading={busy} onClick={run}>
          Simulate
        </Button>
        {!simDoor.off && <span className="text-[11px] text-faint">Nothing is executed or written.</span>}
      </span>
      {error && <Failure inline message={error} />}
      {shown?.result && <SimulationView result={shown.result} />}
    </div>
  );
}

/**
 * An agent's own rules in a few words: each list it holds as its count (`tools granted 1 · gate rules 1`), then how many
 * other settings it has of its own (`5 more set`). The rules in full are the line's title.
 */
function rulesSummary(t: Pick<TargetKind, "labels">, rules: Record<string, unknown>): string {
  const set = Object.entries(rules).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && v.length === 0));
  if (!set.length) return "nothing of its own";
  const lists = set.filter(([, v]) => Array.isArray(v)).map(([k, v]) => `${t.labels[k] ?? k.replace(/_/g, " ")} ${(v as unknown[]).length}`);
  const rest = set.length - lists.length;
  return [...lists, rest ? `${rest} ${lists.length ? "more " : ""}set` : ""].filter(Boolean).join(" · ");
}

const capital = (text: string) => (text ? `${text[0].toUpperCase()}${text.slice(1)}` : text);

/** The setting words a rule value may be, written in sentence case; any other string (an id, a host) is shown as stored. */
const SETTING_WORDS = new Set(["raise", "hold", "stop", "refuse", "allow", "enforce", "monitor", "on", "off", "record", "block", "required", "none"]);

/** A rule's value as a reader sees it: "—" when unset, "Every agent" for `*`, a list as its items; the raw value stays on hover. */
function ruleValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (v === "*") return "All";
  if (typeof v === "boolean") return v ? "On" : "Off";
  if (typeof v === "string") return SETTING_WORDS.has(v) ? capital(v) : v;
  if (typeof v === "number") return v.toLocaleString("en-GB");
  if (Array.isArray(v)) return v.length === 0 ? "None" : v.every((x) => typeof x === "string" || typeof x === "number") ? v.join(", ") : `${v.length} set`;
  return JSON.stringify(v);
}

/** One estate target's rules as they stand. Presentational. */
export function TargetRules({ target, onPropose }: { target: TargetKind; onPropose?: (kind: string) => void }) {
  const rows = Object.entries(target.current ?? {}).filter(([k]) => target.fields.includes(k));
  return (
    <div className="flex h-full flex-col gap-1.5 rounded-md border border-line px-3 py-2">
      <span className="flex items-start gap-2">
        <span className="flex min-w-0 grow flex-col gap-0.5">
          {/* Which API it stands in for is the title, not a line on the card. */}
          <span className="text-[12px] font-semibold text-fg" title={target.replaces ? `Replaces ${target.replaces}` : undefined}>
            {capital(targetLabel(target.kind))}
          </span>
        </span>
        {onPropose && (
          <span className="shrink-0">
            <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => onPropose(target.kind)}>
              Propose
            </Button>
          </span>
        )}
      </span>
      {Object.keys(target.by_id).length > 0 && (
        <div className="flex max-h-52 flex-col gap-1 overflow-y-auto overscroll-contain">
          {/* Each agent's own rules in one short line (how many of each); the rules in full are on hover. The list scrolls in its card, so the card beside it does not stretch. */}
          {Object.entries(target.by_id).map(([id, rules]) => (
            <p key={id} className="line-clamp-2 shrink-0 text-[11px] leading-[1.5] break-words text-dim" title={`${id}: ${byIdLine(target, rules)}`}>
              <Mono className="text-[10.5px] text-fg">{id}</Mono> · {rulesSummary(target, rules)}
            </p>
          ))}
        </div>
      )}
      {target.current ? (
        <dl className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[11px]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="break-words text-dim" title={target.labels[k] ?? k}>
                {target.labels[k] ?? k}
              </dt>
              <dd className={`tnum truncate text-right text-[11px] ${v === null || v === "" ? "text-faint" : "text-fg"}`} title={v === null ? "Not set" : JSON.stringify(v)}>
                {ruleValue(v)}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        !Object.keys(target.by_id).length && <p className="text-[11px] text-ghost">{target.ids === "peer" ? "Set per peer: pick one to propose." : "Set per agent: pick one to propose."}</p>
      )}
    </div>
  );
}

const STATE_OPTIONS = [{ value: "", label: "Every state" }, ...CHANGE_STATES.map((s) => ({ value: s, label: CHANGE_STATE_META[s].label }))];

/**
 * One target's rules now, for the modal a change's target opens: the estate's
 * as the targets door lists them, or one agent's as its own door reads them
 * (a field it leaves unset inherits). Below them, the changes still waiting on
 * that target.
 */
function TargetView({ target, targets, onPropose }: { target: PolicyTarget; targets: TargetKinds | null; onPropose: (kind: string) => void }) {
  const kind = targets?.targets.find((t) => t.kind === target.kind) ?? null;
  const estate = !target.id || target.id === "estate";
  const [own, setOwn] = useState<{ rules: Record<string, unknown>; inherits: Record<string, unknown> | null } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (estate) return;
    let stop = false;
    getPolicyTarget(target.kind, target.id)
      .then((r) => {
        if (!stop) setOwn({ rules: r.current, inherits: r.inherits });
      })
      .catch((e) => {
        if (!stop) setError((e as Error).message);
      });
    return () => {
      stop = true;
    };
  }, [estate, target.kind, target.id]);
  const value = ruleValue;
  return (
    <div className="flex flex-col gap-3 p-4">
      {!targets ? (
        <p className="text-[12px] text-faint">Reading the targets…</p>
      ) : !kind ? (
        <p className="text-[12px] text-faint">{capital(targetLabel(target.kind))} cannot be changed through policy on this service.</p>
      ) : estate ? (
        <TargetRules target={kind} onPropose={onPropose} />
      ) : (
        <div className="flex flex-col gap-1.5 rounded-md border border-line px-3 py-2">
          <span className="flex items-start gap-2">
            <span className="min-w-0 grow text-[12px] font-semibold break-words text-fg">{targetLine(target)}</span>
            <span className="shrink-0">
              <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => onPropose(kind.kind)}>
                Propose
              </Button>
            </span>
          </span>
          {error && <Failure inline what="Its rules could not be read" message={error} />}
          {!error && !own && <p className="text-[11px] text-faint">Reading its rules…</p>}
          {own && (
            <dl className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[11px]">
              {kind.fields.map((k) => (
                <div key={k} className="contents">
                  <dt className="break-words text-dim" title={kind.labels[k] ?? k}>
                    {kind.labels[k] ?? k}
                  </dt>
                  <dd className="tnum truncate text-right text-[11px] text-fg" title={JSON.stringify(own.rules[k] ?? null)}>
                    {own.rules[k] === null || own.rules[k] === undefined ? (own.inherits && k in own.inherits ? `Inherits ${value(own.inherits[k])}` : "—") : value(own.rules[k])}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
      <OpenChanges target={target} />
    </div>
  );
}

/** A change's modal title and its one quiet line. */
const changeHead = (c: PolicyChange) => ({ id: c.id, title: changeTitle(c), subtitle: `${c.id} · proposed by ${c.proposed_by || "—"}, ${whenText(c.proposed_at)}` });

/** Whether the policy page reads the agents: only for the simulator's or the proposal dialog's pickers. */
export function agentsWanted(simulatorOpen: boolean, proposing: boolean): boolean {
  return simulatorOpen || proposing;
}

function PolicyPage() {
  const params = useSearchParams();
  const selected = params.get("change");
  const preset = params.get("simulate");
  const [targets, setTargets] = useState<TargetKinds | null>(null);
  const [targetsError, setTargetsError] = useState("");
  /** Why the agents were not read: the pickers say so instead of "none on record". */
  const [agentsError, setAgentsError] = useState("");
  /** Targets later phases own, as the targets door names them (the typed read leaves them out). */
  const [notBuilt, setNotBuilt] = useState<NotBuiltTarget[]>([]);
  const [list, setList] = useState<PolicyChangeList | null>(null);
  const [agents, setAgents] = useState<AgentSummary[] | null>(null);
  const [state, setState] = useState("");
  const [target, setTarget] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  /** The change open in a modal: a row's, a proposal just made, or `?change=` from another page. */
  const [opened, setOpened] = useState<{ id: string; title: string; subtitle: string } | null>(null);
  /** The target open in a modal, from a change's target. */
  const [targetOpen, setTargetOpen] = useState<PolicyTarget | null>(null);
  /** The proposal dialog, on the target it starts from. */
  const [proposing, setProposing] = useState<{ kind: string; id: string } | null>(null);
  /** Whether the simulator is open: arriving with ?simulate= opens it; otherwise it (and the agents it picks from) is read on request. */
  const [simOpen, setSimOpen] = useState(Boolean(preset));

  const load = useCallback(() => {
    // Arriving with ?change=, the change opens over the page: the list behind it is read once that change is closed
    // (closing takes ?change= off the address), so a link to one change asks for that change, not every change.
    if (!selected)
      listPolicyChanges({ state: (state || undefined) as ChangeState | undefined, target: target || undefined })
        .then((l) => {
          setList(l);
          setError("");
        })
        .catch((e) => setError((e as Error).message));
    // One read of the targets door gives both what may be proposed and what is not built; a failure is shown, never read as "none".
    readPolicyTargets(targetKindsOf)
      .then(({ targets: t, notBuilt: nb }) => {
        setTargets(t);
        setNotBuilt(nb ?? []);
        setTargetsError("");
      })
      .catch((e) => {
        const why = e instanceof ApiError ? failureLine(e) : (e as Error).message;
        setError(why);
        setTargetsError(why);
      });
  }, [state, target, selected]);
  useEffect(() => {
    const cancel = soon(load);
    const stop = everyWhileVisible(load, 10000);
    return () => {
      cancel();
      stop();
    };
  }, [load]);
  // The agents are for the simulator's and the proposal dialog's pickers: read once either opens, not on the page's first load.
  const agentsAsked = useRef(false);
  useEffect(() => {
    if (agentsAsked.current || !agentsWanted(simOpen, Boolean(proposing))) return;
    agentsAsked.current = true;
    listAgents()
      .then((a) => {
        setAgents(a);
        setAgentsError("");
      })
      .catch((e) => {
        setAgents([]);
        setAgentsError((e as Error).message);
      });
  }, [simOpen, proposing]);
  // Arriving with ?change= (a link from another page, or the attention queue): that change opens over the page.
  useEffect(() => {
    if (!selected) return;
    return soon(() => setOpened({ id: selected, title: "Policy change", subtitle: selected }));
  }, [selected]);

  const closeChange = () => {
    setOpened(null);
    // A change the address opened leaves the address with it: a reload shows the page, not the change again.
    const q = new URLSearchParams(window.location.search);
    if (!q.has("change")) return;
    q.delete("change");
    const rest = q.toString();
    // null state: Next takes a native replaceState into its own router state (its own calls carry its tree).
    window.history.replaceState(null, "",`${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
  };
  const startProposal = (kind: string, id = "estate") => setProposing({ kind, id });
  const pending = list ? (list.states.pending ?? 0) : null;
  const waiting = list ? (list.states.approved ?? 0) : null;
  // A policy door that did not answer: its failure is shown first, and every section says it was not read.
  const quietDown = Boolean(error) && !list && !targets;
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <GroupHeader group="controls" tab="policy">
        Propose, review, apply and roll back the rules runs follow.
      </GroupHeader>

      {/* The policy door's failure comes first, above the catalogue, so the first screenful shows it. */}
      {error && (
        <Banner tone="err" title="Policy changes could not be read">
          {error}
        </Banner>
      )}

      {notice && (
        <Banner tone="ok" title="Proposed">
          {notice}
        </Banner>
      )}

      <Section
        title="Changes"
        hue="approvals"
        meta={list ? `${list.count} shown · ${pending} awaiting review · ${waiting} approved, not yet effective` : error ? "not read" : selected ? "read when the open change is closed" : "reading…"}
        action={
          <Button size="sm" variant="solid" tone="ink" permission="configure" disabled={!targets?.targets.length} title={targets ? undefined : quietDown ? "The targets were not read" : "Reading the targets"} onClick={() => targets?.targets[0] && startProposal(targets.targets[0].kind)}>
            Propose a change
          </Button>
        }
      >
        <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
          <div className="min-w-0 sm:w-56">
            <Field label="State">
              <Pick value={state} onChange={setState} options={STATE_OPTIONS} />
            </Field>
          </div>
          <div className="min-w-0 sm:w-56">
            <Field label="Target">
              <Pick value={target} onChange={setTarget} options={[{ value: "", label: "Every target" }, ...Object.entries(TARGET_LABEL).map(([value, label]) => ({ value, label }))]} />
            </Field>
          </div>
        </div>
        {list ? (
          <ChangesListView list={list} selected={opened?.id ?? null} onSelect={(c) => setOpened(changeHead(c))} onTarget={(c) => setTargetOpen(c.target)} filtered={Boolean(state || target)} />
        ) : error ? (
          <p className="text-[12px] text-faint">Not read.</p>
        ) : selected ? (
          <p className="text-[12px] text-faint">The history is read when the change open above is closed.</p>
        ) : (
          <p className="text-[12px] text-faint">Reading the history…</p>
        )}
      </Section>

      <Section
        id="simulate"
        title="Simulate"
        hue="run"
        meta="rule what already happened under what is proposed"
        action={
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setSimOpen((o) => !o)} aria-expanded={simOpen}>
            {simOpen ? "Close the simulator" : "Open the simulator"}
          </Button>
        }
      >
        {simOpen ? <SimulatePanel key={preset ?? ""} agents={agents} agentsError={agentsError} attached={targets ? (targets.targets.find((t) => t.kind === "attached")?.by_id ?? {}) : null} preset={preset} quiet={quietDown} /> : <p className="text-[12px] text-faint">Opens on request; it reads the agents and the one you pick.</p>}
      </Section>

      <Section title="The rules now" hue="guardrail">
        {targets ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {/* An odd last card spans both columns rather than standing alone. */}
            {targets.targets.map((t) => (
              <div key={t.kind} className="min-w-0 md:max-xl:last:odd:col-span-2">
                <TargetRules target={t} onPropose={(k) => startProposal(k)} />
              </div>
            ))}
          </div>
        ) : error ? (
          <p className="text-[12px] text-faint">Not read.</p>
        ) : (
          <p className="text-[12px] text-faint">Reading…</p>
        )}
        {notBuilt.length > 0 && (
          <p className="mt-1 text-[11px] leading-[1.5] text-faint">
            Not built yet: {notBuilt.map((t) => capital(targetLabel(t.kind))).join(" · ")}
          </p>
        )}
      </Section>

      {/* The catalogue a deployment starts with, below the changes this page is for: shown whether or not the policy service answers, and said to be a catalogue while it does not. */}
      <PolicyBaseline rules={targets ? targets.targets.map((t) => ({ kind: t.kind, current: t.current })) : null} rulesError={targetsError} />

      {/* ── the modals: a change, a change's target, the proposal form ── */}
      {targetOpen && (
        <DrillModal title={targetLine(targetOpen)} subtitle="The rules it holds now" size="lg" onClose={() => setTargetOpen(null)}>
          <TargetView target={targetOpen} targets={targets} onPropose={(k) => startProposal(k, targetOpen.id || "estate")} />
        </DrillModal>
      )}
      {opened && (
        <DrillModal title={opened.title} subtitle={opened.subtitle} href={changePageHref(opened.id)} size="lg" onClose={closeChange}>
          <ChangeView key={opened.id} id={opened.id} onMoved={load} />
        </DrillModal>
      )}
      {proposing && targets && (
        <DrillModal title="Propose a change" subtitle="It waits for someone other than you." size="xl" onClose={() => setProposing(null)}>
          <div className="p-4">
            <ProposeForm
              targets={targets.targets}
              agents={agents}
              agentsError={agentsError}
              kind={proposing.kind}
              onKind={(k) => setProposing((p) => (p ? { ...p, kind: k } : p))}
              initialId={proposing.id}
              onProposed={(c) => {
                setProposing(null);
                setNotice(proposedLine(c));
                load();
                setOpened(changeHead(c));
              }}
            />
          </div>
        </DrillModal>
      )}
    </div>
  );
}

export function PolicyView() {
  return (
    <Suspense>
      <PolicyPage />
    </Suspense>
  );
}
