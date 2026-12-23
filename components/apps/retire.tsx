"use client";

import { useEffect, useState } from "react";
import { DrillModal } from "../drill";
import { Field, Textarea } from "../forms";
import { PickOne } from "../pick/pick";
import { Part } from "../pick/wizard";
import { Button } from "../ui";
import { readWorkloads } from "@/lib/api/onboarding";
import { retireWorkload } from "@/lib/api/workload-ceremony";
import { replacementChoices, retiredOutcome, retireReasonProblem, viewOf, type ReplacementChoice } from "@/lib/workload-ceremony";

/** The "no replacement" row of the pick: not a workload id (an id never starts with a space). */
const NONE = " none";

const WHAT: Record<string, string> = {
  agent: "Its key is revoked and its runs in flight are stopped. Its records stay. For a pause, disconnect it instead.",
  application: "Its key is revoked. Its records stay. For a pause, disconnect it instead.",
  declared: "It is marked retired. Its records stay.",
};

/**
 * Retire a workload through the register's retire door, with the reason (typed, required) and the replacement (picked from
 * the register's live workloads, optional). Runs it could not stop are said here as an error, after the retirement is done.
 */
export function RetireDialog({ id, name, kind, onClose, onDone }: { id: string; name: string; kind: string; onClose: () => void; onDone: (text: string) => void }) {
  const [choices, setChoices] = useState<{ list: ReplacementChoice[] | null; failed: string }>({ list: null, failed: "" });
  const [replacement, setReplacement] = useState(NONE);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  /** A retirement done with runs it could not stop: shown until the person closes the dialog. */
  const [partial, setPartial] = useState("");
  useEffect(() => {
    let live = true;
    readWorkloads().then(
      (rows) => live && setChoices({ list: replacementChoices(rows, id), failed: "" }),
      (e: Error) => live && setChoices({ list: null, failed: `The register could not be read, so no replacement can be picked: ${e.message}` }),
    );
    return () => {
      live = false;
    };
  }, [id]);
  const names = new Map((choices.list ?? []).map((c) => [c.key, c.title]));
  const go = async () => {
    const bad = retireReasonProblem(reason);
    if (bad) return setProblem(bad);
    setBusy(true);
    setProblem("");
    const view = viewOf(await retireWorkload(id, reason, replacement === NONE ? "" : replacement));
    setBusy(false);
    if (view.kind !== "ok") return setProblem(`Not retired: ${view.kind === "failed" ? view.text : ""}`);
    const out = retiredOutcome(view.data, (w) => names.get(w) ?? w);
    if (out.tone === "err") return setPartial(out.text);
    onDone(out.text);
  };
  if (partial)
    return (
      <DrillModal title={`${name} is retired`} subtitle="Some of its runs were not stopped." size="md" onClose={() => onDone(partial)}>
        <div className="flex flex-col gap-3 p-4">
          <p className="m-0 text-[12.5px] text-err" role="alert">
            {partial}
          </p>
          <span className="flex justify-end">
            <Button size="sm" variant="solid" tone="neutral" onClick={() => onDone(partial)}>
              Close
            </Button>
          </span>
        </div>
      </DrillModal>
    );
  return (
    <DrillModal title={`Retire ${name}?`} subtitle={WHAT[kind] ?? WHAT.declared} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <Field label="Reason" hint="Required. Kept on its record.">
          <Textarea value={reason} onChange={setReason} rows={3} placeholder="Why it is retired" />
        </Field>
        <Part label="Replaced by" hint="Optional. A live workload of the register.">
          <PickOne
            label="Replaced by"
            options={choices.list ? [{ key: NONE, title: "No replacement" }, ...choices.list] : choices.failed ? [{ key: NONE, title: "No replacement" }] : null}
            value={replacement}
            onChange={setReplacement}
            moreTitle="Choose its replacement"
          />
        </Part>
        {choices.failed && <p className="m-0 text-[12.5px] text-err">{choices.failed}</p>}
        {problem && (
          <p className="m-0 text-[12.5px] text-err" role="alert">
            {problem}
          </p>
        )}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="err" permission="configure" loading={busy} onClick={() => void go()}>
            Retire
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
