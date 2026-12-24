"use client";

import { useState } from "react";
import type { ResultRow, Shape } from "@/lib/api/results-view";
import { refusalOf } from "@/lib/api/results-view";
import { stamp } from "@/lib/when";
import { Pagination, pageOf } from "@/components/kit/Pagination";
import { Bone, Button, Chevron, Dot, TableRow } from "@/components/kit/primitives";
import { FindingModal } from "../layout/finding";
import { Heading } from "../layout/fields";
import { readSightings, type Sightings } from "./contract";
import { Line, Severity } from "./parts";
import { useRead } from "./use-read";
import { many, sightedText, sightings } from "./words";

/** The finding as the results show it, with every run that did or didn't see it in place of the plain list of runs. */
export function PastFinding({ tool, tests, row, shape, onClose, onChanged, onOpenRun }: { tool: string; tests: boolean; row: ResultRow; shape: Shape | null; onClose: () => void; onChanged: () => void; onOpenRun: (run: string) => void }) {
  const read = useRead(`${tool} ${row.id} ${tests}`, 0, (o) => readSightings(tool, row.id, tests, o));
  const failed = read.error ? (refusalOf(read.error) === "gone" ? "This finding doesn't exist any more, or it isn't yours to see." : `Its runs could not be read. ${read.error.text}`) : "";
  return <FindingModal tool={tool} row={row} fields={shape?.fields ?? []} tests={tests} onClose={onClose} onChanged={onChanged} onRun={onOpenRun} runs={<FindingRuns seen={read.data} failed={failed} onRetry={read.again} onOpenRun={onOpenRun} />} />;
}

const PER = 8;

export function FindingRuns({ seen, failed, onRetry, onOpenRun }: { seen: Sightings | null; failed: string; onRetry: () => void; onOpenRun: (run: string) => void }) {
  const [page, setPage] = useState(1);
  const all = seen ? sightings(seen) : [];
  const paged = pageOf(all, page, PER);
  const more = (seen?.not_seen_more ?? 0) + (seen?.not_checked_more ?? 0);
  // One severity in every run says nothing more than the one above it.
  const varies = new Set(all.flatMap((s) => (s.severity ? [s.severity] : []))).size > 1;
  return (
    <section aria-label="Its runs" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <Heading>Runs</Heading>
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
              <TableRow key={`${s.id} ${s.how}`} template="8px minmax(0,1fr) auto 12px" style={{ padding: "8px 12px" }} onClick={() => onOpenRun(s.id)}>
                <Dot tone="neutral" hollow={s.how !== "seen"} />
                <span style={{ minWidth: 0, fontSize: 12.5 }}>
                  <span style={{ fontWeight: 500 }}>{stamp(s.at)}</span> <span style={{ color: "var(--ar-text3)" }}>{sightedText(s)}</span>
                </span>
                <span>{varies && <Severity value={s.severity} />}</span>
                <Chevron />
              </TableRow>
            ))}
            {!all.length && <div style={{ padding: "14px 16px" }}><Line>Sent outside a run.</Line></div>}
          </div>
          {all.length > PER && <Pagination paged={paged} onPage={setPage} noun="runs" label="Pages of its runs" />}
          {more > 0 && <Line>{many(more, "older run")} without it not listed.</Line>}
          {seen.outside_runs > 0 && all.length > 0 && <Line>Also sent {many(seen.outside_runs, "time")} outside a run.</Line>}
        </>
      )}
    </section>
  );
}
