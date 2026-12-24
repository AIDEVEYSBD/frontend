"use client";

import { useId, useState } from "react";
import type { ResultRow, Shape } from "@/lib/api/results-view";
import { refusalOf } from "@/lib/api/results-view";
import { stamp } from "@/lib/when";
import { Dialog, DialogFoot, DialogHead } from "@/components/kit/Dialog";
import { Pagination, pageOf } from "@/components/kit/Pagination";
import { Bone, Button, Chip, Chevron, CloseButton, Dot, TableRow } from "@/components/kit/primitives";
import { findingStatusMeta } from "@/components/finding-marks";
import { FindingFields, Heading } from "../layout/fields";
import { readSightings, type Sightings } from "./contract";
import { titleOf } from "./finding-list";
import { Line, Severity } from "./parts";
import { useRead } from "./use-read";
import { SIGHTED, many, sightings } from "./words";

/** One finding over all its runs: when it was first and last seen, in which runs, and everything the tool said about it. */
export function FindingModal({ tool, tests, row, shape, onClose, onOpenRun }: { tool: string; tests: boolean; row: ResultRow; shape: Shape | null; onClose: () => void; onOpenRun: (run: string) => void }) {
  const id = useId();
  const read = useRead(`${tool} ${row.id} ${tests}`, 0, (o) => readSightings(tool, row.id, tests, o));
  return (
    <Dialog onClose={onClose} labelledBy={`${id}-t`} width={760} fill={760}>
      <DialogHead id={`${id}-t`} title={titleOf(row)} right={<CloseButton onClick={onClose} label="Close the finding" />} />
      <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: "14px 22px 4px", display: "flex", flexDirection: "column", gap: 20 }}>
        <FindingBody row={read.data?.finding ?? row} seen={read.data} shape={shape} failed={read.error ? (refusalOf(read.error) === "gone" ? "This finding doesn't exist any more, or it isn't yours to see." : `Its runs could not be read. ${read.error.text}`) : ""} onRetry={read.again} onOpenRun={onOpenRun} />
      </div>
      <DialogFoot>
        <Button onClick={onClose}>Close</Button>
      </DialogFoot>
    </Dialog>
  );
}

const PER = 8;

export function FindingBody({ row, seen, shape, failed, onRetry, onOpenRun }: { row: ResultRow; seen: Sightings | null; shape: Shape | null; failed: string; onRetry: () => void; onOpenRun: (run: string) => void }) {
  const [page, setPage] = useState(1);
  const all = seen ? sightings(seen) : [];
  const paged = pageOf(all, page, PER);
  const more = (seen?.not_seen_more ?? 0) + (seen?.not_checked_more ?? 0);
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Severity value={row.fields.severity} />
        {row.status && <Chip>Status in Saros: {findingStatusMeta(row.status).label}</Chip>}
        <Line>
          First seen {stamp(seen?.first ?? row.seen.first)}, last {stamp(seen?.last ?? row.seen.last)}, in {many(seen?.runs_seen ?? row.seen.runs, "run")}.
        </Line>
      </div>
      <FindingFields row={row} fields={shape?.fields ?? []} />
      <section aria-label="Its runs">
        <div style={{ marginBottom: 8 }}><Heading>Runs</Heading></div>
        {failed && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <Line tone="err">{failed}</Line>
            <Button h={28} onClick={onRetry}>Try again</Button>
          </div>
        )}
        {!seen && !failed && <div role="status" aria-label="Reading its runs">{[0, 1, 2].map((i) => <Bone key={i} size={13} lineHeight={2.6} width="70%" delay={i} />)}</div>}
        {seen && (
          <>
            <div style={{ border: "1px solid var(--ar-line)", borderRadius: 8, overflow: "hidden" }}>
              {paged.rows.map((s) => (
                <TableRow key={`${s.id} ${s.how}`} template="8px minmax(0,1fr) auto 12px" onClick={() => onOpenRun(s.id)}>
                  <Dot tone="neutral" hollow={s.how !== "seen"} />
                  <span style={{ minWidth: 0, fontSize: 12.5 }}>
                    <span style={{ fontWeight: 500 }}>{stamp(s.at)}</span> <span style={{ color: "var(--ar-text3)" }}>{SIGHTED[s.how]}</span>
                  </span>
                  <span><Severity value={s.severity} /></span>
                  <Chevron />
                </TableRow>
              ))}
              {!all.length && <div style={{ padding: "14px 16px" }}><Line>Sent outside a run.</Line></div>}
            </div>
            {all.length > PER && <Pagination paged={paged} onPage={setPage} noun="runs" label="Pages of its runs" style={{ marginTop: 8 }} />}
            {more > 0 && <Line>{many(more, "older run")} without it not listed.</Line>}
            {seen.outside_runs > 0 && all.length > 0 && <Line>Also sent {many(seen.outside_runs, "time")} outside a run.</Line>}
          </>
        )}
      </section>
    </>
  );
}
