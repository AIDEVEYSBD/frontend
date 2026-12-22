"use client";

import { useEffect, useRef, useState } from "react";
import { DrillModal } from "../drill";
import { Field, Textarea } from "../forms";
import { Button } from "../ui";
import { attestWorkload, readAttestations, type AttestationRecord } from "@/lib/api/workload-ceremony";
import type { Read } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { attestationLine, standingLine, statementProblem, viewOf } from "@/lib/workload-ceremony";

/**
 * The owner attestations of a workload: when the next is due (or overdue), the history, and Attest. Only the accountable
 * owner or a platform admin may attest; any other answers the service's sentence, shown in the modal. `attest`: the link that
 * opened the record asked for Attest (an overdue item), so it opens at once for who may, and the section is brought into view.
 */
export function Attestations({ id, name, retired, tick, onAttested, attest = false }: { id: string; name: string; retired: boolean; tick: number; onAttested: () => void; attest?: boolean }) {
  const [read, setRead] = useState<{ for: string; read: Read<AttestationRecord> } | null>(null);
  const { can } = useSession();
  const [open, setOpen] = useState(attest);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (attest) section.current?.scrollIntoView({ block: "center" });
  }, [attest]);
  const [said, setSaid] = useState("");
  const key = `${id}:${tick}`;
  useEffect(() => {
    let live = true;
    void readAttestations(id).then((r) => live && setRead({ for: key, read: r }));
    return () => {
      live = false;
    };
  }, [id, key]);
  const view = viewOf(read?.for === key ? read.read : null);
  const standing = view.kind === "ok" ? standingLine(view.data.standing) : null;
  return (
    <section ref={section} className="flex flex-col gap-2" data-section="attestations">
      <span className="flex flex-wrap items-center gap-2">
        <h3 className="m-0 grow text-[13px] font-semibold">Owner attestations</h3>
        {!retired && (
          <Button size="sm" variant="solid" tone="neutral" permission="deploy" onClick={() => setOpen(true)}>
            Attest
          </Button>
        )}
      </span>
      {view.kind === "reading" && <p className="m-0 text-[12.5px] text-faint">Reading its attestations…</p>}
      {view.kind === "failed" && <p className="m-0 text-[12.5px] text-err">Its attestations could not be read: {view.text}</p>}
      {standing && <p className={`m-0 text-[12.5px] ${standing.tone === "err" ? "text-err" : "text-dim"}`}>{standing.text}</p>}
      {said && <p className="m-0 text-[12.5px] text-dim">{said}</p>}
      {view.kind === "ok" && !view.data.attestations.length && <p className="m-0 text-[12.5px] text-faint">No attestations yet.</p>}
      {view.kind === "ok" &&
        view.data.attestations.map((a) => (
          <div key={a.id} className="rounded-lg border border-line px-3 py-2">
            <span className="block text-[12.5px] whitespace-pre-wrap text-fg">{a.statement}</span>
            <span className="block text-[11.5px] text-dim">{attestationLine(a)}</span>
          </div>
        ))}
      {open && !retired && can("deploy") && (
        <AttestDialog
          id={id}
          name={name}
          onClose={() => setOpen(false)}
          onDone={(text) => {
            setOpen(false);
            setSaid(text);
            onAttested();
          }}
        />
      )}
    </section>
  );
}

function AttestDialog({ id, name, onClose, onDone }: { id: string; name: string; onClose: () => void; onDone: (text: string) => void }) {
  const [statement, setStatement] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    const bad = statementProblem(statement);
    if (bad) return setProblem(bad);
    setBusy(true);
    setProblem("");
    const view = viewOf(await attestWorkload(id, statement));
    setBusy(false);
    if (view.kind === "failed") return setProblem(`Not attested: ${view.text}`);
    if (view.kind === "ok") onDone(`Attested at version ${view.data.version ?? "?"}.`);
  };
  return (
    <DrillModal title={`Attest ${name}`} subtitle="That its approved version still does what was approved." size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <Field label="Statement" hint="Required. Kept on its record.">
          <Textarea value={statement} onChange={setStatement} rows={4} placeholder="What you checked and attest to" />
        </Field>
        {problem && (
          <p className="m-0 text-[12.5px] text-err" role="alert">
            {problem}
          </p>
        )}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="deploy" loading={busy} onClick={() => void go()}>
            Attest
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
