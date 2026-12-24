"use client";

import { useId, useState } from "react";
import type { RunRecord } from "@/lib/api/results-view";
import { stamp } from "@/lib/when";
import { DeliverableModal } from "../deliverables";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { MetaItem, MetaRow, Tag } from "../kit/meta";
import { Button, Chevron, Chip, TableRow } from "../kit/primitives";
import { aboutText, extentText, findingsText, firstOnly, sentText, startedText, stateOf, tookText } from "./page-words";
import { wordText } from "./layout/words";
import { StateChip } from "./run-picker";

/** One run in a line: how it ended, when, who started it, how long it took, what it sent, its documents; and why it failed. */
export function RunLine({ record, when = true, onRun }: { record: RunRecord; /** Opens a run that belongs with this one; without it they are only named. */ onRun?: (id: string) => void; /** Say when it was started and what it looked at; off where the picker above says both. */ when?: boolean }) {
  const [files, setFiles] = useState(false);
  const r = record.run;
  const docs = record.documents;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }} data-run-line={r?.id ?? "none"}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 12px" }}>
        {r && <StateChip r={r} />}
        {r?.labels?.kind && <Tag title="What the tool calls this run">{wordText(r.labels.kind)}</Tag>}
        {r && (
          <MetaRow label="This run">
            {when && aboutText(r) && <MetaItem icon="folder" strong label={r.about!.label}>{aboutText(r)}</MetaItem>}
            {when && <MetaItem icon="calendar" label="Started">{stamp(r.at)}</MetaItem>}
            <MetaItem icon="person" label="Started by">{startedText(r)}</MetaItem>
            {tookText(r) && <MetaItem icon="clock" label="Took">{tookText(r)}</MetaItem>}
            {/* With `runs_hidden`, "none" would be said where some may only be hidden: the results below say it. */}
            {!(record.runs_hidden && r.findings === null) && <MetaItem icon="shield" label="Sent">{docs.length ? findingsText(r) : sentText(r)}</MetaItem>}
          </MetaRow>
        )}
        {r && extentText(r) && <Chip tone="warn" title={firstOnly(r) ? "The tool may have found more than it sent" : "What is missing here may still exist"}>{extentText(r)}</Chip>}
        {docs.length > 0 && (
          <Button h={28} aria-haspopup="dialog" onClick={() => setFiles(true)}>
            {docs.length === 1 ? "1 document" : `${docs.length} documents`}
          </Button>
        )}
      </div>
      {Boolean(record.together?.length) && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 8px", fontSize: 12.5, color: "var(--ar-text3)" }}>
          {record.together!.length === 1 ? "Related run" : "Related runs"}
          {record.together!.slice(0, 3).map((t) => {
            const text = [stamp(t.at), t.kind ? wordText(t.kind) : "", stateOf(t).word].filter(Boolean).join(", ");
            return onRun ? <Button key={t.id} h={28} onClick={() => onRun(t.id)}>{text}</Button> : <span key={t.id} style={{ color: "var(--ar-text2)" }}>{text}</span>;
          })}
          {record.together!.length > 3 && <span>and {record.together!.length - 3} more</span>}
        </div>
      )}
      {record.error.state === "sent" && record.error.text && (
        <p role="note" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-err)", overflowWrap: "anywhere" }}>{record.error.text}</p>
      )}
      {/* The service says "hidden" for every run of a reader without the right, also where there is no error to hide. */}
      {record.error.state === "hidden" && (r?.state === "failed" || r?.state === "stopped") && <p style={{ margin: 0, fontSize: 12.5, color: "var(--ar-text3)" }}>You can&rsquo;t see why it {r.state === "failed" ? "failed" : "stopped"}.</p>}
      {files && <Documents record={record} onClose={() => setFiles(false)} />}
    </div>
  );
}

function Documents({ record, onClose }: { record: RunRecord; onClose: () => void }) {
  const id = useId();
  const [open, setOpen] = useState<{ id: string; title: string } | null>(null);
  // One modal at a time: the document takes the list's place and closing it brings the list back.
  if (open) return <DeliverableModal id={open.id} title={open.title} onClose={() => setOpen(null)} />;
  return (
    <Dialog onClose={onClose} labelledBy={id} width={640} scroll>
      <DialogHead id={id} title={record.run ? "Documents of this run" : "Documents sent outside a run"} />
      <div style={{ margin: "14px 22px 0", border: "1px solid var(--ar-line)", borderRadius: 8, overflow: "hidden" }}>
        {record.documents.map((d) => (
          <TableRow key={d.id} template="minmax(0,1fr) auto" onClick={() => setOpen({ id: d.id, title: d.title })}>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 13, fontWeight: 500, overflowWrap: "anywhere" }}>{d.title}</span>
              <span style={{ display: "block", fontSize: 11.5, color: "var(--ar-text3)" }}>{[d.kind, d.state, stamp(d.at)].filter(Boolean).join(" · ")}</span>
            </span>
            <Chevron />
          </TableRow>
        ))}
      </div>
      <DialogFoot>
        <Button onClick={onClose}>Close</Button>
      </DialogFoot>
    </Dialog>
  );
}
