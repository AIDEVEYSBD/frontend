"use client";

import { sendWord, useWaits } from "@/lib/use-waits";
import { useEffect, useState } from "react";
import { setAttachedPolicy, type AttachedPatch } from "@/lib/api/l2";
import { proposePolicyChange, type PolicyChange } from "@/lib/api/l9";
import { effectiveAt, effectiveProblem, proposedLine } from "@/lib/policy";
import type { AttachedRow } from "@/lib/attached";
import { Button } from "./ui";
import { Pick } from "./select";
import { Failure } from "./pending";
import { ChangeLink, ProposalNote } from "./policy";

type Choice = "anyone" | "someone_else" | "not_behind";

const CHOICES: { value: Choice; label: string }[] = [
  { value: "anyone", label: "Anyone who may approve" },
  { value: "someone_else", label: "Not the run's operator" },
  { value: "not_behind", label: "Nobody behind the agent" },
];

/** What each choice means for a gate of the agent's runs. */
const MEANS: Record<Choice, string> = {
  anyone: "The person who started the run may answer its gate (the default).",
  someone_else: "For a risky agent: a second person answers; never the one who started the run.",
  not_behind: "A second person who neither started the run nor owns, attached or changed the agent.",
};

function storedChoice(agent: AttachedRow): Choice {
  const a = agent as AttachedRow & { gate_approver?: string | null; gate_excludes_workload_people?: boolean | null };
  if (a.gate_excludes_workload_people === true) return "not_behind";
  return a.gate_approver === "someone_else" ? "someone_else" : "anyone";
}

function asPolicy(choice: Choice): Record<string, unknown> {
  return { gate_approver: choice === "anyone" ? null : "someone_else", gate_excludes_workload_people: choice === "not_behind" ? true : null };
}

/**
 * Who may answer a gate of an attached agent's runs (`gate_approver`, `gate_excludes_workload_people`; the
 * service's rule is approvals/eligibility.py). By default the run's operator may answer their own run's gate.
 * A reviewed policy change after approval; before approval it saves at once.
 */
export function GateApprovers({ agent, awaiting, onSaved }: { agent: AttachedRow; /** Not yet approved: saves at once. */ awaiting: boolean; onSaved: () => void | Promise<void> }) {
  const stored: Choice = storedChoice(agent);
  const waits = useWaits("policy", "loosen");
  const [choice, setChoice] = useState<Choice>(stored);
  const [reason, setReason] = useState("");
  const [effective, setEffective] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [proposed, setProposed] = useState<PolicyChange | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => { setChoice(stored); }, [stored]);
  const dirty = choice !== stored;

  const save = async () => {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      if (awaiting) {
        await setAttachedPolicy({ id: agent.id, ...asPolicy(choice) } as AttachedPatch);
        await onSaved();
        setSaved(true);
      } else {
        if (!reason.trim()) throw new Error("A change to who answers gates goes to review: say why.");
        setProposed(await proposePolicyChange({ target: { kind: "attached", id: agent.id }, proposed: asPolicy(choice), effective_at: effectiveAt(effective), reason: reason.trim() }));
        setChoice(stored);
        setReason("");
        setEffective("");
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Gate approvers" className="flex flex-col gap-2 rounded-sm border border-line">
      <div className="flex flex-col gap-1.5 px-3 py-2">
        <label className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-dim">
          <span>Who answers its gates</span>
          <Pick value={choice} onChange={(v) => (setSaved(false), setChoice(v))} options={CHOICES} disabled={busy} aria-label="Gate approvers" />
        </label>
        <span className="text-[11px] leading-[1.5] text-faint">{MEANS[choice]}</span>
      </div>
      {!awaiting && dirty && (
        <div className="px-3">
          <ProposalNote reason={reason} onReason={setReason} effective={effective} onEffective={setEffective} />
        </div>
      )}
      {error && (
        <div className="px-3">
          <Failure inline message={error} />
        </div>
      )}
      {proposed && (
        <ChangeLink id={proposed.id} className="focusable mx-3 w-fit rounded-sm text-[11px] text-ok hover:underline">
          {proposedLine(proposed)}
        </ChangeLink>
      )}
      {(dirty || saved) && (
        <div className="flex flex-wrap items-center justify-end gap-2 px-3 pb-2.5">
          {saved && <span className="text-[11px] text-ok">Saved.</span>}
          {dirty && (
            <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={() => setChoice(stored)}>
              Undo
            </Button>
          )}
          {dirty && (
            <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={Boolean(effectiveProblem(effective))} onClick={save}>
              {awaiting ? "Save" : sendWord(waits)}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
