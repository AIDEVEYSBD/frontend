"use client";

import { useState, type ReactNode } from "react";
import { readOne, type ResultRow, type ShapeField } from "@/lib/api/results-view";
import type { EvidenceLink, Finding } from "@/lib/api/pending";
import { stamp } from "@/lib/when";
import { DrillModal, useDrill } from "../../drill";
import { RunLink, findingStatusMeta } from "../../finding-marks";
import { FindingView } from "../../findings";
import { LineageDrawer } from "../../lineage";
import { useDoor } from "../../pending";
import { Bone, Button, Chip, SevChip, TableRow } from "../../kit/primitives";
import { Word } from "./cell";
import { FindingFields, Heading } from "./fields";
import { fieldOf } from "./rules";
import { useKept } from "./use-kept";
import { count, plural, severityOf, toneOf } from "./words";

const FILINGS_SHOWN = 8;

/** The one row of `GET /api/results/finding`, whatever it is wrapped in; null for anything else. */
export function rowOf(answer: unknown): ResultRow | null {
  const o = answer as { fields?: unknown; finding?: unknown; row?: unknown } | null;
  if (!o || typeof o !== "object") return null;
  if (o.fields && typeof o.fields === "object") return o as ResultRow;
  return rowOf(o.finding ?? o.row ?? null);
}

/** Evidence the tool cited. Saros's own link to the call that filed the finding (`evidence_cited: false`) is not evidence. */
export const citedEvidence = (f: Pick<Finding, "evidence" | "evidence_cited"> | null): EvidenceLink[] => (f && f.evidence_cited !== false && Array.isArray(f.evidence) ? f.evidence : []);

/** One finding over the page: everything the tool sent for it, when it was seen and in which runs, its evidence, and where people stand on it. */
export function FindingModal({ tool, row, fields, tests, runs, onClose, onChanged, onRun }: { tool: string; row: ResultRow; fields: ShapeField[]; tests: boolean; /** In place of the list of runs. */ runs?: ReactNode; onClose: () => void; onChanged: () => void; /** Opens the run that proved it, in place of this window. */ onRun?: (run: string) => void }) {
  const whole = useKept(`${tool} ${row.id} ${tests}`, 0, (signal) => readOne(tool, row.id, tests, { signal }));
  const { answer, reload } = useDoor<Finding>("finding", { params: { id: row.id } });
  const record = answer?.state === "ok" && answer.data && typeof answer.data === "object" ? answer.data : null;
  const drill = useDrill();
  const read = rowOf(whole.data);
  const shown = read ? { ...read, proven_on: read.proven_on ?? row.proven_on } : row;
  const severity = shown.fields.severity;
  const status = record && record.history?.length ? record.status : shown.status;
  const sevField = fieldOf({ fields }, "severity");
  const decide = record && typeof record.severity === "string" ? record : null;
  return (
    <DrillModal
      title={typeof shown.fields.title === "string" ? shown.fields.title : shown.id}
      onClose={onClose}
      actions={
        (severity !== undefined || status) && (
          <>
            {severityOf(severity) ? <SevChip sev={severityOf(severity)} /> : severity !== undefined && sevField ? <Word value={String(severity)} field={sevField} /> : null}
            {status && <Chip tone={toneOf(status)}>{`Status in Saros: ${findingStatusMeta(status).label}`}</Chip>}
          </>
        )
      }
      foot={decide && <Button h={32} aria-haspopup="dialog" onClick={() => drill.open((close) => <FindingView finding={decide} onChanged={() => { reload(); onChanged(); close(); }} />, { title: "Status in Saros", size: "xl" })}>Change the status</Button>}
    >
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,300px),1fr))", gap: "22px 28px", padding: "18px 22px 22px" }}>
        <div style={{ minWidth: 0, gridColumn: "span 1" }}>
          {row.cut.length > 0 && !whole.data && !whole.error ? <Lines /> : <FindingFields row={shown} fields={fields} onRun={onRun} without={citedEvidence(record).length ? ["evidence"] : []} />}
          {whole.error && row.cut.length > 0 && <Note err>{`Long values are cut here: the whole finding could not be read. ${whole.error.text}`}</Note>}
        </div>
        <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 18, fontSize: 12.5 }}>
          <Part title="Seen">
            <Pairs items={[["First", stamp(shown.seen.first)], ["Last", stamp(shown.seen.last)], ["In", shown.seen.runs ? plural(shown.seen.runs, "run") : "no run: sent outside one"]]} />
            {shown.seen.again && <Note>Sent again after a person marked it remediated.</Note>}
          </Part>
          {runs ?? <Runs record={record} row={shown} failed={answer?.state === "error" ? answer.message : ""} waiting={answer === null} />}
          <Evidence record={record} />
          <History record={record} />
        </div>
      </div>
      {drill.element}
    </DrillModal>
  );
}

const Note = ({ children, err }: { children: ReactNode; err?: boolean }) => <p role={err ? "alert" : undefined} style={{ margin: "6px 0 0", fontSize: 12, lineHeight: 1.5, color: err ? "var(--ar-err)" : "var(--ar-text3)", overflowWrap: "anywhere" }}>{children}</p>;
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section style={{ display: "flex", flexDirection: "column", gap: 8 }}><Heading>{title}</Heading>{children}</section>;
const Lines = () => <div role="status" aria-label="Reading the finding" style={{ display: "flex", flexDirection: "column", gap: 10 }}>{[90, 70, 80].map((w, i) => <Bone key={i} h={14} width={`${w}%`} delay={i} />)}</div>;
const BOX = { border: "1px solid var(--ar-line)", borderRadius: 8, overflow: "hidden" } as const;

function Pairs({ items }: { items: [string, string][] }) {
  return (
    <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "max-content minmax(0,1fr)", gap: "5px 14px" }}>
      {items.filter(([, v]) => v).map(([k, v]) => (
        <div key={k} style={{ display: "contents" }}>
          <dt style={{ color: "var(--ar-text3)" }}>{k}</dt>
          <dd style={{ margin: 0, fontVariantNumeric: "tabular-nums" }}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Runs({ record, row, failed, waiting }: { record: Finding | null; row: ResultRow; failed: string; waiting: boolean }) {
  const [all, setAll] = useState(false);
  const filings = record?.filings?.filter((f) => f.run) ?? [];
  if (!filings.length) return row.run || failed ? <Part title="Runs">{row.run && <RunLink run={row.run} />}{waiting && <Bone h={14} />}{failed && <Note err>{`Its other runs could not be read. ${failed}`}</Note>}</Part> : null;
  const list = all ? filings : filings.slice(0, FILINGS_SHOWN);
  const varies = new Set(filings.map((f) => f.severity)).size > 1;
  return (
    <Part title="Runs">
      <div style={{ ...BOX, maxHeight: 260, overflowY: "auto" }}>
        {list.map((f) => (
          <TableRow key={f.id} template={varies ? "minmax(0,1fr) auto" : "minmax(0,1fr)"} style={{ padding: "7px 12px" }}>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "block", fontVariantNumeric: "tabular-nums" }}>{stamp(f.at)}</span>
              <span style={{ display: "block", overflowWrap: "anywhere" }}><RunLink run={f.run} /></span>
            </span>
            {varies && <SevChip sev={f.severity} />}
          </TableRow>
        ))}
      </div>
      {filings.length > list.length && <span><Button h={28} onClick={() => setAll(true)}>{`All ${count(filings.length)}`}</Button></span>}
      {(record?.seen?.filings ?? 0) > (record?.filings?.length ?? 0) && <Note>{`The newest ${count(record?.filings?.length ?? 0)} of ${count(record?.seen?.filings ?? 0)}.`}</Note>}
    </Part>
  );
}

function Evidence({ record }: { record: Finding | null }) {
  const [open, setOpen] = useState<EvidenceLink | null>(null);
  const list = citedEvidence(record);
  if (!list.length) return null;
  return (
    <Part title="Evidence">
      <div style={BOX}>
        {list.map((e, i) => {
          const name = e.label || e.ref || (e.entry ? `Entry ${e.entry}` : "Evidence without a name");
          return (
            <TableRow key={`${e.run}-${e.entry}-${i}`} template="minmax(0,1fr) auto" style={{ padding: "7px 12px" }} onClick={e.entry ? () => setOpen(e) : undefined}>
              <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{name}</span>
              {e.kind ? <Chip>{e.kind}</Chip> : <span />}
            </TableRow>
          );
        })}
      </div>
      {open?.entry && <LineageDrawer runId={open.run} entryId={open.entry} onClose={() => setOpen(null)} />}
    </Part>
  );
}

function History({ record }: { record: Finding | null }) {
  const list = (record?.history ?? []).filter((h) => h.from);
  if (!list.length) return null;
  return (
    <Part title="Decisions in Saros">
      <div style={BOX}>
        {list.map((h, i) => (
          <TableRow key={i} template="minmax(0,1fr)" style={{ padding: "8px 12px" }}>
            <span style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
              <span><Chip tone={toneOf(h.to)}>{findingStatusMeta(h.to).label}</Chip></span>
              <span style={{ fontSize: 11.5, color: "var(--ar-text3)" }}>{[h.by, stamp(h.at)].filter(Boolean).join(" · ")}</span>
              {h.note && <span style={{ overflowWrap: "anywhere" }}>{h.note}</span>}
            </span>
          </TableRow>
        ))}
      </div>
    </Part>
  );
}
