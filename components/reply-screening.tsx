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

type Choice = "whole" | "pieces";

const CHOICES: { value: Choice; label: string }[] = [
  { value: "whole", label: "Screen whole answer" },
  { value: "pieces", label: "Screen piece by piece" },
];

/** What each choice costs, shown beside the picker so whoever changes it sees the tradeoff. */
const TRADEOFFS: Record<Choice, string[]> = {
  whole: ["Sent after the full answer is screened; the first piece waits for it."],
  pieces: [
    "Partial answers: a refusal cuts the stream after some text was sent.",
    "Weaker check: screened in windows, so a secret split across two can slip through.",
    "More Model Armor calls: one per window, plus the whole answer.",
  ],
};

/**
 * An attached agent's `reply_screening`: how an enforce-mode reply it asks to stream is screened. The
 * default is the whole answer. Model Armor's child-safety screen and structured answers are always
 * screened whole whatever this says. A reviewed policy change after approval; before approval it saves at once.
 */
export function ReplyScreening({ agent, awaiting, onSaved }: { agent: AttachedRow; /** Not yet approved: saves at once. */ awaiting: boolean; onSaved: () => void | Promise<void> }) {
  const stored: Choice = (agent as AttachedRow & { reply_screening?: string | null }).reply_screening === "pieces" ? "pieces" : "whole";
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
        await setAttachedPolicy({ id: agent.id, reply_screening: choice } as AttachedPatch);
        await onSaved();
        setSaved(true);
      } else {
        if (!reason.trim()) throw new Error("A change to reply screening goes to review: say why.");
        setProposed(await proposePolicyChange({ target: { kind: "attached", id: agent.id }, proposed: { reply_screening: choice }, effective_at: effectiveAt(effective), reason: reason.trim() }));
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
    <section aria-label="Reply screening" className="flex flex-col gap-2 rounded-sm border border-line">
      <div className="flex flex-col gap-1.5 px-3 py-2">
        <label className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-dim">
          <span>Streamed replies (enforce mode)</span>
          <Pick value={choice} onChange={(v) => (setSaved(false), setChoice(v))} options={CHOICES} disabled={busy} aria-label="Reply screening" />
        </label>
        <ul className="flex list-disc flex-col gap-0.5 pl-4 text-[11px] leading-[1.5] text-faint" data-tradeoffs={choice}>
          {TRADEOFFS[choice].map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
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
