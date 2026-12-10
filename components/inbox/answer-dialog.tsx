"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Button, Mono, Status, Tag } from "../ui";
import { Banner } from "../overlays";
import { DrillModal } from "../drill";
import { Field, Input, Textarea } from "../forms";
import { GateFields, VerdictTable } from "../gate-form";
import { gateOf } from "@/lib/api/l5";
import { emptyForm, validateForm, validateVerdicts, type FormState } from "@/lib/gates";
import { DecideDialog, usedLine } from "../budget-holds-parts";
import { answerBatch, answerItem, requestChanges, type BatchRow, type InboxRead, type Outcome } from "@/lib/api/approvals-ui";
import type { BudgetHold, BudgetHoldDecision } from "@/lib/api/pending";
import { stamp } from "@/lib/when";
import { batchRejectable, kindLabel, carries, digestOf, nobodyReason, pageHref, personLabel, pinnedToolsOf, toolApprovalBody, toolPrefill, type InboxItem, type ToolDecision } from "./model";
import { ToolRisks } from "./tool-risks";

/**
 * The inbox's answer dialogs, each a modal over the page: one governance item (approve, refuse where its surface
 * takes a refusal, ask for changes where the service takes that), an application gate that asks for a form or
 * verdicts, one budget hold of a run (continue under a higher ceiling, or stop) or of a workload (raise its limit for
 * a while, or keep it), and several items answered together. Run gates use the gate dialog every other page uses
 * (components/approve.tsx). Each dialog shows the service's refusal as it was sent.
 */

/** Who asked and when, as the subtitle line. */
function askedLine(i: InboxItem): string {
  const who = personLabel(i.asked_by);
  const when = i.asked_at ? stamp(i.asked_at) : "";
  return [kindLabel(i.kind), who && `asked by ${who}`, when].filter(Boolean).join(" · ");
}

/**
 * Whether you may answer, in one short line; first, when the service says so, that nobody can (the two-admin dead
 * end). Long reasons are clamped to two lines, whole on hover; the dialog shows why nobody can. Green only for the
 * service's own reading: the console's reading from the lists is not verified, so it stays neutral.
 */
export function Eligibility({ item: i }: { item: InboxItem }) {
  const clamp = "line-clamp-2 text-[11.5px] leading-[1.45]";
  if (i.nobody_can_answer === true) return <span className="text-[11.5px] leading-[1.45] font-medium text-err" title={nobodyReason(i.nobody_why) || undefined}>Nobody can answer this</span>;
  if (i.can_answer === true) return i.reading_by === "service" ? <Status tone="ok">Yours to answer</Status> : <Status tone="neutral">Yours to answer, by the console&rsquo;s reading</Status>;
  if (i.can_answer === false) return <span className={`${clamp} text-warn`} title={i.why_not ?? undefined}>{i.why_not || "Not yours to answer."}</span>;
  return <span className={`${clamp} text-dim`} title={i.why_not ?? undefined}>{i.why_not ? `Probably yours. ${i.why_not}` : "Not known until you answer."}</span>;
}

/** Why nobody can answer, in the dialog only (the row says just that nobody can). */
function NobodyWhy({ item: i }: { item: InboxItem }) {
  const why = nobodyReason(i.nobody_why);
  if (i.nobody_can_answer !== true || !why) return null;
  return (
    <Fact k="Why nobody can">
      <span className="line-clamp-3" title={why}>
        {why}
      </span>
    </Fact>
  );
}

/** The permission an answer needs, as a quiet line. */
export function Needs({ permission }: { permission: string }) {
  return <span className="text-[10.5px] text-faint">Needs {permission}</span>;
}

function Fact({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-3 border-b border-line py-1.5 text-[12px] last:border-b-0 max-sm:grid-cols-1 max-sm:gap-0.5">
      <span className="text-faint">{k}</span>
      <span className="min-w-0 break-words text-fg">{children}</span>
    </div>
  );
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : typeof x === "object" && x && "name" in x ? String((x as { name: unknown }).name) : JSON.stringify(x))) : []);
const text = (v: unknown): string => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));

/**
 * One fact, only when the item carries it: a value the service did not send is left out, never shown as "none".
 * An empty list the service did send is a fact ("none").
 */
function F({ d, k, label, children }: { d: Record<string, unknown>; k: string; label: string; children?: ReactNode }) {
  const v = d[k];
  if (v === undefined || v === null || v === "") return null;
  return <Fact k={label}>{children ?? (Array.isArray(v) ? list(v).join(", ") || "none" : text(v))}</Fact>;
}

/** Evidence a workload sent with its request: its top-level keys and values, compact. */
function EvidenceFacts({ evidence }: { evidence: Record<string, unknown> }) {
  const keys = Object.keys(evidence);
  if (!keys.length) return null;
  return (
    <Fact k="Evidence">
      <span className="flex flex-col gap-0.5">
        {keys.slice(0, 12).map((k) => (
          <span key={k}>
            <span className="text-dim">{k}</span> <Mono className="text-[11px] break-all">{typeof evidence[k] === "string" ? String(evidence[k]) : JSON.stringify(evidence[k])}</Mono>
          </span>
        ))}
        {keys.length > 12 && <span className="text-faint">and {keys.length - 12} more in the request</span>}
      </span>
    </Fact>
  );
}

/**
 * An agent's or application's approval: the digest it binds to and what that policy lets it do (mode, tools, gates),
 * as the attached-agents row showed beside its Approve. Each line only when the item carries it.
 */
function WorkloadFacts({ d }: { d: Record<string, unknown> }) {
  const mono = (k: string) => <Mono className="text-[11px] break-all">{text(d[k])}</Mono>;
  return (
    <>
      <F d={d} k="workload_kind" label="Kind" />
      <F d={d} k="digest" label="Policy digest">
        {mono("digest")}
      </F>
      <F d={d} k="approved_digest" label="Approved before">
        {mono("approved_digest")}
      </F>
      <F d={d} k="mode" label="Mode" />
      <F d={d} k="grants" label="Tools granted" />
      <F d={d} k="gates" label="Gates">
        {Array.isArray(d.gates) && d.gates.length ? <span className="flex flex-col gap-0.5">{list(d.gates).map((g) => <span key={g}>{g}</span>)}</span> : "none"}
      </F>
      <F d={d} k="owner" label="Owner" />
      <F d={d} k="team" label="Team" />
      <F d={d} k="proposed_by" label="Proposed by" />
    </>
  );
}

/** What is being approved, per kind, from the item's detail. */
function Facts({ item: i }: { item: InboxItem }) {
  const d = i.detail;
  const mono = (k: string) => <Mono className="text-[11px] break-all">{text(d[k])}</Mono>;
  switch (i.kind) {
    case "workload":
    case "attachment":
      return <WorkloadFacts d={d} />;
    case "policy_change":
      return (
        <>
          <F d={d} k="summary" label="Changes">
            <span className="flex flex-col gap-0.5">{list(d.summary).length ? list(d.summary).map((s) => <span key={s}>{s}</span>) : "the service listed no difference"}</span>
          </F>
          <F d={d} k="reason" label="Reason" />
          <F d={d} k="effective_at" label="Takes effect">
            {stamp(text(d.effective_at))}
          </F>
        </>
      );
    case "use_case":
      return (
        <>
          <F d={d} k="workload" label="Workload" />
          <F d={d} k="autonomy" label="Autonomy" />
          <F d={d} k="data_classes" label="Data classes" />
          <F d={d} k="gates" label="Gates" />
          <F d={d} k="owner" label="Accountable" />
        </>
      );
    case "tool_server":
      return (
        <>
          <F d={d} k="url" label="Address">
            {mono("url")}
          </F>
          <F d={d} k="credentials" label="Credentials" />
          {d.credentials_waiting === true && <Fact k="Tool list">Read after approval: its credentials are sent only then.</Fact>}
        </>
      );
    case "peer":
      return (
        <>
          <F d={d} k="url" label="Address">
            {mono("url")}
          </F>
          {"digest" in d && <Fact k="Agent card">{text(d.digest) ? mono("digest") : "none pinned"}</Fact>}
          <F d={d} k="fetch_error" label="Last fetch" />
        </>
      );
    case "model_connection":
      return (
        <>
          <F d={d} k="kind" label="Kind" />
          <F d={d} k="base_url" label="Address">
            {mono("base_url")}
          </F>
          <F d={d} k="project" label="Project" />
          <F d={d} k="models" label="Models" />
        </>
      );
    case "approval_request":
    case "workload_budget_hold": {
      const h = d.hold && typeof d.hold === "object" ? (d.hold as Record<string, unknown>) : null;
      return (
        <>
          <Fact k="Workload">
            {i.subject.name} <span className="text-dim">{text(d.workload_kind)}</span>
          </Fact>
          <F d={d} k="correlation_id" label="Its reference">
            {mono("correlation_id")}
          </F>
          {h && (
            <Fact k="Limit">
              {text(h.metric).replace(/_/g, " ")}: {text(h.used) || "unknown"} used of {text(h.limit)} per {text(h.window) || "window"}
              {h.raised_to !== undefined && h.raised_to !== null ? `, raised to ${text(h.raised_to)}` : ""}
            </Fact>
          )}
          {i.kind === "approval_request" && (
            <>
              <F d={d} k="approvers" label="Approvers" />
              <F d={d} k="on_timeout" label="At the deadline" />
            </>
          )}
          {d.evidence && typeof d.evidence === "object" && <EvidenceFacts evidence={d.evidence as Record<string, unknown>} />}
        </>
      );
    }
    default:
      return <Fact k="Item">{i.id}</Fact>;
  }
}

/** The outcome of an answer: done, or the service's refusal with its status. */
function OutcomeLine({ outcome, done }: { outcome: Outcome; done: string }) {
  if (outcome.ok) return <Banner tone="ok" title={done} />;
  return (
    <Banner tone="err" title={outcome.notServed ? "Not available on this service yet" : `Refused${outcome.status ? ` (${outcome.status})` : ""}`}>
      {outcome.message}
    </Banner>
  );
}

/** What a successful answer did, from what the service answered: a tool server whose credentials were cleared waits again, for its tool list. */
function doneLine(i: InboxItem, decision: "approve" | "reject", o: Outcome): string {
  if (decision === "reject") return "Refusal recorded";
  const server = o.ok && o.body && typeof o.body === "object" ? (o.body as { server?: { status?: unknown } }).server : undefined;
  if (i.kind === "tool_server" && i.detail.credentials_waiting === true && server?.status === "pending") return "Credentials cleared; its tool list was read and now waits for its own approval";
  return "Approved";
}

/** The kinds a person may send back to their proposer with a change request. */
const CHANGE_KINDS: ReadonlySet<string> = new Set(["attachment", "workload", "policy_change", "use_case", "tool_server", "peer", "model_connection"]);

/** One governance item: what it is, whether you may answer, and the answers its surface takes. */
export function GovernanceDialog({ item: i, servedBy, changeRequests, onClose, onAnswered }: { item: InboxItem; servedBy: InboxRead["servedBy"]; changeRequests: boolean; onClose: () => void; onAnswered: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [outcome, setOutcome] = useState<{ o: Outcome; done: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const rejects = i.decisions.includes("reject");
  const takes = carries(i.kind);
  const blocked = i.can_answer === false;
  const finished = outcome?.o.ok === true;
  const typed = takes.note || takes.reason !== "none" || (changeRequests && asking);
  const label = asking ? "What should change" : takes.note && takes.reason !== "none" ? "Note, or the reason for a refusal" : takes.note ? "Note" : "Reason, sent with a refusal";
  // A pinned tool list is approved with each tool's risk set, as on its own page; without the list nothing is offered.
  const tools = pinnedToolsOf(i);
  const pinnedServer = i.kind === "tool_server" && i.detail.credentials_waiting !== true;
  const [decided, setDecided] = useState<ToolDecision>(() => toolPrefill(i));
  const unset = tools ? tools.filter((t) => !decided.risks[t.name]).length : 0;
  const cannotApprove =
    (i.kind === "attachment" || i.kind === "workload") && !digestOf(i)
      ? "The policy digest was not read; open its page."
      : pinnedServer && !tools
        ? "Its tool list could not be read here; approve it on its page."
        : "";

  const go = async (decision: "approve" | "reject") => {
    setBusy(decision);
    const extras = decision === "reject" ? { reason: note.trim(), note: note.trim() } : { note: note.trim(), ...(pinnedServer && tools ? { tool: toolApprovalBody(decided) } : {}) };
    const o = await answerItem(i, decision, extras, servedBy);
    setBusy("");
    setOutcome({ o, done: doneLine(i, decision, o) });
    if (o.ok) onAnswered();
  };
  const ask = async () => {
    setBusy("changes");
    const o = await requestChanges(i, note.trim());
    setBusy("");
    setOutcome({ o, done: "Change request sent to the proposer" });
    if (o.ok) onAnswered();
  };

  return (
    <DrillModal title={i.title} subtitle={askedLine(i)} href={pageHref(i)} size="md" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-col">
          <Facts item={i} />
          <NobodyWhy item={i} />
          {i.changes_requested[0] && (
            <Fact k="Changes asked">
              {i.changes_requested[0].note} <span className="text-dim">({[personLabel(i.changes_requested[0].by), i.changes_requested[0].at && stamp(i.changes_requested[0].at)].filter(Boolean).join(", ")})</span>
            </Fact>
          )}
        </div>
        {!finished && (
          <div className="flex flex-wrap items-center gap-2">
            <Eligibility item={i} />
            <Needs permission={i.permission} />
          </div>
        )}
        {!finished && !asking && tools && tools.length > 0 && <ToolRisks tools={tools} value={decided} onChange={setDecided} disabled={blocked || Boolean(busy)} />}
        {!finished && typed && !blocked && (
          <Field label={label}>
            <Textarea value={note} onChange={setNote} rows={2} placeholder={asking ? "What should change" : "Why"} disabled={Boolean(busy)} />
          </Field>
        )}
        {outcome && <OutcomeLine outcome={outcome.o} done={outcome.done} />}
        {!finished && (
          <span className="flex flex-wrap items-center justify-end gap-2">
            {!CHANGE_KINDS.has(i.kind) ? null : changeRequests ? (
              <Button size="sm" variant="solid" tone="neutral" permission={i.permission} disabled={blocked || (asking && !note.trim()) || Boolean(busy)} loading={busy === "changes"} onClick={() => (asking ? ask() : setAsking(true))}>
                {asking ? "Send change request" : "Request changes"}
              </Button>
            ) : (
              <span className="mr-auto text-[11px] text-faint">Request changes: not available on this service yet.</span>
            )}
            {rejects && !asking && (
              <Button size="sm" variant="solid" tone="err" permission={i.permission} disabled={blocked || (takes.reason === "required" && !note.trim()) || Boolean(busy)} loading={busy === "reject"} onClick={() => go("reject")}>
                Refuse
              </Button>
            )}
            {!asking && cannotApprove && <span className="text-[11px] text-warn">{cannotApprove}</span>}
            {!asking && (
              <Button size="sm" variant="solid" tone="ok" permission={i.permission} disabled={blocked || Boolean(busy) || Boolean(cannotApprove)} loading={busy === "approve"} onClick={() => go("approve")}>
                {unset ? `Approve, ${unset} left destructive` : "Approve"}
              </Button>
            )}
          </span>
        )}
      </div>
    </DrillModal>
  );
}

/** A budget hold: continue under a higher ceiling, or stop, through the hold's own decide dialog. */
export function HoldDialog({ item: i, hold, servedBy, onClose, onAnswered }: { item: InboxItem; hold: BudgetHold | undefined; servedBy: InboxRead["servedBy"]; onClose: () => void; onAnswered: () => void }) {
  const [decision, setDecision] = useState<BudgetHoldDecision["decision"] | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  if (hold && decision)
    return (
      <DecideDialog
        hold={hold}
        decision={decision}
        busy={busy}
        onClose={() => setDecision(null)}
        onConfirm={async (body) => {
          setBusy(true);
          const o = await answerItem(i, body.decision, { raise_to: body.raise_to, reason: body.reason }, servedBy);
          setBusy(false);
          setDecision(null);
          setOutcome(o);
          if (o.ok) onAnswered();
        }}
      />
    );
  return (
    <DrillModal title={i.title} subtitle={askedLine(i)} href={pageHref(i)} size="md" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        {hold ? <Fact k="Used">{usedLine(hold)}</Fact> : <Banner tone="err" title="The hold was not in the last read; read the inbox again." />}
        <div className="flex flex-wrap items-center gap-2">
          <Eligibility item={i} />
          <Needs permission="approve" />
        </div>
        {outcome && <OutcomeLine outcome={outcome} done="Decided" />}
        {!outcome?.ok && hold && (
          <span className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="solid" tone="err" permission="approve" disabled={i.can_answer === false} onClick={() => setDecision("stop")}>
              Stop the run
            </Button>
            <Button size="sm" variant="solid" tone="ok" permission="approve" disabled={i.can_answer === false} onClick={() => setDecision("continue")}>
              Continue with a higher ceiling
            </Button>
          </span>
        )}
      </div>
    </DrillModal>
  );
}

/** Several items answered with one yes or no; each row then shows its own outcome. */
export function BatchDialog({ items, servedBy, onClose, onAnswered }: { items: InboxItem[]; servedBy: InboxRead["servedBy"]; onClose: () => void; onAnswered: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [rows, setRows] = useState<BatchRow[] | null>(null);
  const rejectable = batchRejectable(items);
  const reasonNeeded = items.some((i) => carries(i.kind).reason === "required");
  // An approval keeps the note only on the paths that record one; a refusal keeps it on every kind that can be refused.
  const keepers = items.filter((i) => carries(i.kind).note).length;
  const typed = rejectable || keepers > 0;
  const noteLabel =
    keepers === items.length
      ? rejectable
        ? "Note, or the reason for a refusal"
        : "Note"
      : rejectable
        ? keepers
          ? `Note, or the reason for a refusal; an approval keeps it for ${keepers} of ${items.length}`
          : "Reason, sent with a refusal"
        : `Note, kept for ${keepers} of ${items.length}`;
  const go = async (decision: "approve" | "reject") => {
    setBusy(decision);
    const r = await answerBatch(items, decision, decision === "reject" ? { reason: note.trim(), note: note.trim() } : { note: note.trim() }, servedBy);
    setBusy(null);
    setRows(r);
    if (r.some((x) => x.outcome.ok)) onAnswered();
  };
  const answered = rows?.filter((r) => r.outcome.ok).length ?? 0;
  return (
    <DrillModal title={`Answer ${items.length} together`} subtitle="Each item is checked on its own; one refused does not stop the others." size="lg" count={items.length} onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        <ul className="flex flex-col">
          {items.map((i) => {
            const r = rows?.find((x) => x.item === i);
            return (
              <li key={`${i.kind}:${i.id}`} className="flex flex-wrap items-start gap-2 border-b border-line py-2 text-[12px] last:border-b-0">
                <Tag>{kindLabel(i.kind)}</Tag>
                <span className="min-w-0 grow break-words text-fg">{i.title}</span>
                {!r && typed && !carries(i.kind).note && <span className="text-[11px] text-faint">{rejectable ? "Note kept on refusal only" : "Takes no note"}</span>}
                {r && (r.outcome.ok ? <Status tone="ok">Answered</Status> : <span className="max-w-[48ch] text-[11.5px] leading-[1.45] text-err">{r.outcome.message}</span>)}
              </li>
            );
          })}
        </ul>
        {rows ? (
          <Banner tone={answered === items.length ? "ok" : "err"} title={`${answered} of ${items.length} answered`} />
        ) : (
          <>
            {typed && (
              <Field label={noteLabel}>
                <Textarea value={note} onChange={setNote} rows={2} placeholder="Why" disabled={Boolean(busy)} />
              </Field>
            )}
            <span className="flex flex-wrap justify-end gap-2">
              {rejectable && (
                <Button size="sm" variant="solid" tone="err" disabled={(reasonNeeded && !note.trim()) || Boolean(busy)} loading={busy === "reject"} onClick={() => go("reject")}>
                  Refuse {items.length}
                </Button>
              )}
              <Button size="sm" variant="solid" tone="ok" disabled={Boolean(busy)} loading={busy === "approve"} onClick={() => go("approve")}>
                Approve {items.length}
              </Button>
            </span>
          </>
        )}
      </div>
    </DrillModal>
  );
}

/** An application gate that asks for a form or a verdict per item: the answer in its shape, with a note. */
export function RequestFormDialog({ item: i, servedBy, onClose, onAnswered }: { item: InboxItem; servedBy: InboxRead["servedBy"]; onClose: () => void; onAnswered: () => void }) {
  const gate = useMemo(() => gateOf({ run: i.id, shape: i.detail.shape, fields: i.detail.fields, items: i.detail.items, verdicts: i.detail.verdicts, transitions: i.detail.transitions }), [i]);
  const [form, setForm] = useState<FormState>(() => emptyForm(gate.fields));
  const [chosen, setChosen] = useState<Record<string, string | undefined>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const blocked = i.can_answer === false;
  const [refused, setRefused] = useState(false);
  // Refusing a form or verdicts gate aborts it: the workload hears `aborted` with the reason, as from the deadline.
  const refuse = async () => {
    setBusy(true);
    const o = await answerItem(i, "answer", { answer: { aborted: true, reason: note.trim() }, note: note.trim() }, servedBy);
    setBusy(false);
    setRefused(true);
    setOutcome(o);
    if (o.ok) onAnswered();
  };
  const send = async () => {
    setRefused(false);
    const check = gate.shape === "verdicts" ? validateVerdicts(gate.items, gate.verdicts, gate.transitions, chosen) : validateForm(gate.fields, form);
    setErrors(check.errors);
    if (!check.ok) return;
    setBusy(true);
    const o = await answerItem(i, "answer", { answer: check.answer as Record<string, unknown>, note: note.trim() }, servedBy);
    setBusy(false);
    setOutcome(o);
    if (o.ok) onAnswered();
  };
  const done = outcome?.ok === true;
  return (
    <DrillModal title={i.title} subtitle={askedLine(i)} href={pageHref(i)} size="lg" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-col">
          <Facts item={i} />
        </div>
        {!done && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Eligibility item={i} />
              <Needs permission={i.permission} />
            </div>
            {gate.shape === "verdicts" ? (
              <VerdictTable items={gate.items} verdicts={gate.verdicts} transitions={gate.transitions} chosen={chosen} errors={errors} onChange={setChosen} disabled={busy || blocked} />
            ) : (
              <GateFields fields={gate.fields} state={form} errors={errors} onChange={(name, v) => setForm((f) => ({ ...f, [name]: v }))} disabled={busy || blocked} />
            )}
            <Field label="Note, or the reason for a refusal">
              <Textarea value={note} onChange={setNote} rows={2} placeholder="Why" disabled={busy || blocked} />
            </Field>
          </>
        )}
        {outcome && <OutcomeLine outcome={outcome} done={refused ? "Refused: the request is aborted" : gate.shape === "verdicts" ? "Verdicts recorded" : "Submitted"} />}
        {!done && (
          <span className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="solid" tone="err" permission={i.permission} disabled={blocked || busy || !note.trim()} onClick={refuse}>
              Refuse
            </Button>
            <Button size="sm" variant="solid" tone="ok" permission={i.permission} disabled={blocked || busy} loading={busy} onClick={send}>
              {gate.shape === "verdicts" ? "Record verdicts" : "Submit"}
            </Button>
          </span>
        )}
      </div>
    </DrillModal>
  );
}

/** A workload's own limit refused a call: raise the limit for a while, or keep it. */
export function WorkloadHoldDialog({ item: i, servedBy, onClose, onAnswered }: { item: InboxItem; servedBy: InboxRead["servedBy"]; onClose: () => void; onAnswered: () => void }) {
  const hold = (i.detail.hold && typeof i.detail.hold === "object" ? i.detail.hold : {}) as { limit?: unknown; used?: unknown };
  const limit = typeof hold.limit === "number" ? hold.limit : null;
  const [to, setTo] = useState("");
  const [hours, setHours] = useState("24");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"raise" | "keep" | null>(null);
  const [outcome, setOutcome] = useState<{ o: Outcome; done: string } | null>(null);
  const blocked = i.can_answer === false;
  const raiseTo = Number(to);
  const forHours = Number(hours);
  const toOk = to.trim() !== "" && Number.isFinite(raiseTo) && (limit === null || raiseTo > limit);
  const hoursOk = Number.isInteger(forHours) && forHours >= 1 && forHours <= 720;
  const go = async (decision: "raise" | "keep") => {
    setBusy(decision);
    const o = await answerItem(i, decision, decision === "raise" ? { raise_to: raiseTo, for_hours: forHours, note: note.trim() } : { note: note.trim() }, servedBy);
    setBusy(null);
    setOutcome({ o, done: decision === "raise" ? `Raised to ${raiseTo} for ${forHours} h` : "Limit kept" });
    if (o.ok) onAnswered();
  };
  const done = outcome?.o.ok === true;
  return (
    <DrillModal title={i.title} subtitle={askedLine(i)} href={pageHref(i)} size="md" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-col">
          <Facts item={i} />
        </div>
        {!done && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Eligibility item={i} />
              <Needs permission="approve" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Raise the limit to" error={to.trim() && !toOk ? (limit === null ? "Enter a number." : `Above ${limit}.`) : undefined}>
                <Input value={to} onChange={setTo} disabled={Boolean(busy) || blocked} autoComplete="off" />
              </Field>
              <Field label="For hours" error={hoursOk ? undefined : "1 to 720."}>
                <Input value={hours} onChange={setHours} disabled={Boolean(busy) || blocked} autoComplete="off" />
              </Field>
            </div>
            <Field label="Note">
              <Textarea value={note} onChange={setNote} rows={2} placeholder="Why" disabled={Boolean(busy) || blocked} />
            </Field>
          </>
        )}
        {outcome && <OutcomeLine outcome={outcome.o} done={outcome.done} />}
        {!done && (
          <span className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="solid" tone="err" permission="approve" disabled={blocked || Boolean(busy)} loading={busy === "keep"} onClick={() => go("keep")}>
              Keep the limit
            </Button>
            <Button size="sm" variant="solid" tone="ok" permission="approve" disabled={blocked || Boolean(busy) || !toOk || !hoursOk} loading={busy === "raise"} onClick={() => go("raise")}>
              Raise
            </Button>
          </span>
        )}
      </div>
    </DrillModal>
  );
}

/** A run gate or budget hold the service lists, whose own record could not be read: say why, instead of a click that opens nothing. */
export function MissingDialog({ item: i, why, onClose }: { item: InboxItem; why: string; onClose: () => void }) {
  return (
    <DrillModal title={i.title} subtitle={askedLine(i)} href={pageHref(i)} size="md" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        <Banner tone="err" title="Its details could not be read, so it cannot be answered here yet">
          {why}
        </Banner>
        <div className="flex flex-wrap items-center gap-2">
          <Eligibility item={i} />
          <Needs permission={i.permission} />
        </div>
      </div>
    </DrillModal>
  );
}
