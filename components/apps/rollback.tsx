"use client";

import { useEffect, useState } from "react";
import { DrillModal } from "../drill";
import { Field, Textarea } from "../forms";
import { waits } from "../inbox/waiting";
import { Button } from "../ui";
import { listPolicyChanges, rollbackPolicyChange, type PolicyChange } from "@/lib/api/l9";
import { sentenceOf } from "@/lib/api/access-ui";
import { readLifecycle } from "@/lib/api/workload-ceremony";
import { rollbackWords } from "@/lib/policy";
import { useTwoPeople } from "@/lib/use-two-people";
import { valueWords } from "@/lib/waiting";
import { whenText } from "@/lib/workload-ceremony";

/** What a workload can be rolled back to, from its policy changes (newest first). */
export type RollbackChoice = { kind: "none" } | { kind: "retired" } | { kind: "waiting"; change: PolicyChange } | { kind: "ready"; change: PolicyChange };

/** The newest change in force is the one undone; one rollback waits at a time. */
export function rollbackChoice(changes: readonly PolicyChange[]): RollbackChoice {
  const waiting = changes.find((c) => c.rollback_of && (c.state === "pending" || c.state === "approved"));
  if (waiting) return { kind: "waiting", change: waiting };
  const applied = changes.filter((c) => c.state === "applied" && !c.rollback_of).sort((a, b) => (b.applied_at ?? "").localeCompare(a.applied_at ?? ""))[0];
  return applied ? { kind: "ready", change: applied } : { kind: "none" };
}

/** Return an agent or an application to the policy before its newest change, from its record. */
export function RollbackButton({ id, name, onDone }: { id: string; name: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="solid" tone="err" permission="approve" onClick={() => setOpen(true)}>
        Roll back
      </Button>
      {open && <RollbackDialog id={id} name={name} onClose={() => setOpen(false)} onDone={onDone} />}
    </>
  );
}

function RollbackDialog({ id, name, onClose, onDone }: { id: string; name: string; onClose: () => void; onDone: () => void }) {
  const twoPeople = useTwoPeople("policy", "loosen");
  const [read, setRead] = useState<{ choice: RollbackChoice | null; error: string }>({ choice: null, error: "" });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let live = true;
    // An id is one kind or the other: ids are unique across agents and applications.
    Promise.all([readLifecycle(id), listPolicyChanges({ target: `attached:${id}` }), listPolicyChanges({ target: `application:${id}` })]).then(
      ([life, ...both]) => {
        if (!live) return;
        if (life.state !== "ok") return setRead({ choice: null, error: sentenceOf(life) });
        setRead({ choice: life.data.retirement ? { kind: "retired" } : rollbackChoice(both.flatMap((l) => l.changes)), error: "" });
      },
      (e: Error) => live && setRead({ choice: null, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [id]);
  const choice = read.choice;
  const words = rollbackWords(twoPeople, choice?.kind === "ready" ? choice.change.target.kind : "");
  const go = async (change: PolicyChange) => {
    if (!reason.trim()) return setProblem("Say why it is rolled back.");
    setBusy(true);
    setProblem("");
    try {
      const back = await rollbackPolicyChange(change.id, reason.trim());
      waits({ change: back, waiting: ["policy"] });
      onDone();
      onClose();
    } catch (e) {
      setProblem(`Not rolled back: ${(e as Error).message}`);
      setBusy(false);
    }
  };
  return (
    <DrillModal title={`Roll back ${name}`} subtitle="Returns its policy to what it was before the newest change." size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4 text-[12.5px]">
        {read.error && <p className="m-0 text-err">Its changes could not be read: {read.error}</p>}
        {!read.error && !choice && <p className="m-0 text-faint">Reading its changes…</p>}
        {choice?.kind === "none" && <p className="m-0 text-dim">No change of its policy is in force, so there is nothing to roll back.</p>}
        {choice?.kind === "retired" && <p className="m-0 text-dim">It is retired: its key is refused for good and its policy changes no more.</p>}
        {choice?.kind === "waiting" && <p className="m-0 text-dim">A rollback already waits for a second person ({choice.change.id}). Its policy is unchanged until then.</p>}
        {choice?.kind === "ready" && (
          <>
            <RollbackFacts change={choice.change} />
            <p className="m-0 text-dim">{words.what}. It restores the policy, not the agent&apos;s own code.</p>
            <Field label="Reason" hint="Required. Whoever reviews it reads this.">
              <Textarea value={reason} onChange={setReason} rows={3} />
            </Field>
          </>
        )}
        {problem && (
          <p className="m-0 text-err" role="alert">
            {problem}
          </p>
        )}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            {choice?.kind === "ready" ? "Cancel" : "Close"}
          </Button>
          {choice?.kind === "ready" && (
            <Button size="sm" variant="solid" tone="err" permission="approve" loading={busy} onClick={() => void go(choice.change)}>
              {words.confirm}
            </Button>
          )}
        </span>
      </div>
    </DrillModal>
  );
}

/** What is undone: each field's value now, and the one it returns to. */
export function RollbackFacts({ change }: { change: PolicyChange }) {
  const diff = change.applied_diff ?? change.diff;
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-dim">
        Undoes the change applied {whenText(change.applied_at)}: {change.reason}
      </p>
      <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-[12px]">
        {diff.changes.map((c) => (
          <div key={c.field} className="contents">
            <dt className="text-faint">{c.label}</dt>
            <dd className="m-0 min-w-0 break-words text-fg">
              {valueWords(c.to)} → {valueWords(c.from)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
