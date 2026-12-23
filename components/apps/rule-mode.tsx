"use client";

import type { ToolChanges } from "@/lib/tool-changes";
import { ToolChangeFacts } from "../tool-changes";
import { useEffect, useState } from "react";
import { DrillModal } from "../drill";
import { Field, Textarea } from "../forms";
import { RadioCards } from "../pick/wizard";
import { Button, Status } from "../ui";
import { getJson } from "@/lib/api/http";
import { proposePolicyChange } from "@/lib/api/l9";
import { APPROVALS_PAGE, MODE_LABEL, MODE_SAYS, familyLabel, securityPath, type ScreeningMode } from "@/lib/api/security-ui";
import { approveOff, modeName, modeOutcome, ruleModeOf, whoApproves, type ModeOutcome, type RuleMode } from "@/lib/rule-mode";
import { useTwoPeople } from "@/lib/use-two-people";
import { ScreenedWorkload } from "../screener-health";
import { AlwaysApplies, ChildSafetyMissing, ScreeningDown } from "../screening-state";

/**
 * "Monitor and alert" or "Enforce" for one agent or application: the choice an approver makes, the line at the top of its
 * page, and the dialog that changes it later. Every place that approves one draws `ModeChoice`, so none approves without it.
 */

/** The two choices, neither picked until a person does; what registration asked for is said, not picked. */
export function ModeChoice({ app, value, asked = null, label = "How Saros applies its content and risk rules", ...on }: { /** The agent or app it is for: child safety is said as it stands for that one. "" while it has no id. */ app: string; value: ScreeningMode | ""; asked?: ScreeningMode | null; label?: string } & ({ onChange: (m: ScreeningMode) => void } | { /** The older name of `onChange`; the onboarding page still passes it. */ onPick: (m: ScreeningMode) => void })) {
  const onChange = "onChange" in on ? on.onChange : on.onPick;
  return (
    <div className="flex flex-col gap-2" data-mode-choice>
      <span className="text-[12.5px] font-medium text-fg">{label}</span>
      {asked && <span className="text-[12px] text-dim">Asked for when it was registered: {MODE_LABEL[asked]}. You decide.</span>}
      <RadioCards<ScreeningMode> label={label} value={value} onPick={onChange} options={(["monitor", "enforce"] as const).map((m) => ({ id: m, name: MODE_LABEL[m], gloss: MODE_SAYS[m] }))} />
      <ScreenedWorkload.Provider value={app}>
        <span className="text-[12px] text-dim"><AlwaysApplies /></span>
        <ScreeningDown child={false} />
      </ScreenedWorkload.Provider>
    </div>
  );
}

/** Approve an agent or application: the choice, the service's refusal if it refuses, and Approve once a mode is chosen. */
export function ApproveDialog({ app, name, asked, changes = null, line, onApprove, onClose }: { app: string; name: string; asked: ScreeningMode | null; /** What changed in its tools since the last approval. */ changes?: ToolChanges | null; /** What approving does, in one line. */ line: string; onApprove: (m: ScreeningMode) => Promise<unknown>; onClose: () => void }) {
  const [mode, setMode] = useState<ScreeningMode | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const off = approveOff(mode);
  const go = async () => {
    if (!mode) return;
    setBusy(true);
    setError("");
    try {
      await onApprove(mode);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <DrillModal title={`Approve ${name}`} subtitle={line} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <div>
          <ToolChangeFacts changes={changes} />
        </div>
        <ModeChoice app={app} value={mode} onChange={setMode} asked={asked} />
        {error && (
          <p className="m-0 text-[12.5px] text-err" role="alert">
            Not approved: {error}
          </p>
        )}
        <span className="flex flex-wrap items-center justify-end gap-2">
          {off && <span className="text-[12px] text-dim">{off}</span>}
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ok" permission="configure" loading={busy} disabled={Boolean(off)} title={off || undefined} onClick={() => void go()}>
            Approve
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}

/** Where its mode stands, as drawn: the name, the service's sentence, and Change once it is approved. */
export function ModeBarView({ rule, approved, onChange }: { rule: RuleMode; approved: boolean; onChange: () => void }) {
  // The mode's name stands beside it, so a sentence that opens with "Not chosen yet:" does not say it twice.
  const said = rule.line.replace(/^not chosen yet[:.]?\s*/i, "");
  const meanwhile = approved && !rule.mode && rule.meanwhile ? ` Until someone chooses, ${MODE_LABEL[rule.meanwhile]} applies.` : "";
  const standing = said ? `${said[0].toUpperCase()}${said.slice(1)}${meanwhile}` : rule.mode ? MODE_SAYS[rule.mode] : meanwhile.trim();
  const tone = rule.mode === null ? "warn" : rule.mode === "monitor" ? "queue" : "ok";
  return (
    <section className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-line bg-surface px-4 py-2.5" data-rule-mode={rule.mode ?? "none"} aria-label="How its rules apply">
      <Status tone={tone}>{!approved && rule.mode ? `Asked for: ${modeName(rule.mode)}` : modeName(rule.mode)}</Status>
      <span className="flex min-w-0 grow basis-[260px] flex-col text-[12.5px] text-dim">
        <span>{!approved && rule.mode ? "The person who approves it chooses." : standing}</span>
        {rule.exceptions.length > 0 && <span className="text-warn">Still stopped: {rule.exceptions.map((f) => familyLabel(f)).join(", ")}.</span>}
      </span>
      {approved && (
        <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={onChange}>
          Change
        </Button>
      )}
    </section>
  );
}

export interface ModeSubject {
  id: string;
  name: string;
  kind: "agent" | "application";
  approved: boolean;
}

/** The mode near the top of its page. Read afresh when `tick` moves (an approval or a change made on the page). */
export function ModeBar({ subject, initial, tick, onChanged }: { subject: ModeSubject; initial: RuleMode | null; tick: number; onChanged: () => void }) {
  const [read, setRead] = useState<{ rule: RuleMode | null; approved: boolean; error: string }>({ rule: initial, approved: subject.approved, error: "" });
  const [own, setOwn] = useState(0);
  const [asking, setAsking] = useState(false);
  const [sent, setSent] = useState("");
  const { id, approved } = subject;
  useEffect(() => {
    let live = true;
    getJson<Record<string, unknown>>(securityPath("registerOne", { params: { id } })).then(
      (w) => {
        const state = (w.approval as { state?: unknown } | null | undefined)?.state;
        if (live) setRead({ rule: ruleModeOf(w), approved: typeof state === "string" ? state === "approved" : approved, error: "" });
      },
      (e: Error) => live && setRead((r) => ({ ...r, error: e.message })),
    );
    return () => {
      live = false;
    };
  }, [id, approved, tick, own]);
  if (!read.rule) return read.error ? <p className="m-0 text-[12.5px] text-err">How its rules apply could not be read: {read.error}</p> : null;
  return (
    <div className="flex flex-col gap-1.5">
      <ModeBarView rule={read.rule} approved={read.approved} onChange={() => setAsking(true)} />
      <ScreeningDown mode={read.rule.mode ?? read.rule.meanwhile} />
      <ChildSafetyMissing />
      {read.error && <p className="m-0 text-[12px] text-err">It could not be read again: {read.error}</p>}
      {sent && (
        <p className="m-0 text-[12.5px] text-warn" role="status">
          {sent}
        </p>
      )}
      {asking && (
        <ModeChangeDialog
          subject={subject}
          now={read.rule.mode}
          onClose={() => setAsking(false)}
          onOutcome={(o) => {
            setSent(o.kind === "sent" ? o.text : "");
            if (o.kind === "done") {
              setOwn((n) => n + 1);
              onChanged();
            }
          }}
        />
      )}
    </div>
  );
}

/** Change the mode of an approved agent or application: which, why, and who must approve it. */
export function ModeChangeDialog({ subject, now, onClose, onOutcome }: { subject: Pick<ModeSubject, "id" | "name" | "kind">; now: ScreeningMode | null; onClose: () => void; onOutcome: (o: ModeOutcome) => void }) {
  const twoPeople = useTwoPeople("policy", "loosen");
  const [to, setTo] = useState<ScreeningMode | "">("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ModeOutcome | null>(null);
  const off = !to ? "Choose a mode first." : to === now ? `It is already on ${MODE_LABEL[to]}.` : !reason.trim() ? "Say why first." : "";
  const go = async () => {
    if (!to) return;
    setBusy(true);
    let o: ModeOutcome;
    try {
      const made = await proposePolicyChange({ target: { kind: subject.kind === "agent" ? "attached" : "application", id: subject.id }, proposed: { screening_mode: to }, effective_at: null, reason: reason.trim() } as Parameters<typeof proposePolicyChange>[0]);
      o = modeOutcome(made, to);
    } catch (e) {
      o = { kind: "failed", text: `Not changed: ${(e as Error).message}` };
    }
    setBusy(false);
    setOutcome(o);
    onOutcome(o);
  };
  const finished = outcome !== null && outcome.kind !== "failed";
  return (
    <DrillModal title={`Change how rules apply: ${subject.name}`} subtitle={`Now: ${modeName(now)}`} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        {!finished && (
          <>
            <ModeChoice app={subject.id} value={to} onChange={(m) => (setTo(m), setOutcome(null))} />
            <Field label="Why">
              <Textarea value={reason} onChange={setReason} rows={2} aria-label="Why" disabled={busy} />
            </Field>
            {to && to !== now && (
              <p className="m-0 text-[12.5px] text-fg" data-who-approves>
                {whoApproves(to, twoPeople)}
              </p>
            )}
          </>
        )}
        {outcome && (
          <p className={`m-0 text-[12.5px] ${outcome.kind === "failed" ? "text-err" : outcome.kind === "sent" ? "text-warn" : "text-ok"}`} role={outcome.kind === "failed" ? "alert" : "status"}>
            {outcome.text}
          </p>
        )}
        <span className="flex flex-wrap items-center justify-end gap-2">
          {finished ? (
            <>
              {outcome.kind === "sent" && (
                <Button size="sm" variant="solid" tone="neutral" href={APPROVALS_PAGE}>
                  Open Approvals
                </Button>
              )}
              <Button size="sm" variant="solid" tone="ink" onClick={onClose}>
                Close
              </Button>
            </>
          ) : (
            <>
              {off && <span className="text-[12px] text-dim">{off}</span>}
              <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
                Cancel
              </Button>
              <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={Boolean(off)} title={off || undefined} onClick={() => void go()}>
                {to === "monitor" && twoPeople !== false ? "Send for approval" : "Change"}
              </Button>
            </>
          )}
        </span>
      </div>
    </DrillModal>
  );
}
