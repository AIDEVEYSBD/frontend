"use client";

import type { ResultRow, Shape } from "@/lib/api/results-view";
import { stamp } from "@/lib/when";
import { TableHead } from "@/components/kit/primitives";
import { PathText } from "@/components/kit/PathText";
import { useViewport } from "@/components/kit/hooks";
import { FindingRow, ProvenOn } from "../layout/proven";
import { Severity } from "./parts";
import { num } from "./words";

export const titleOf = (row: ResultRow): string => {
  const t = row.fields.title;
  return typeof t === "string" && t.trim() ? t : "No title sent";
};

/** Where a finding is, when the tool says: "app/search.py:88". */
export function placeOf(row: ResultRow, shape: Shape | null): string {
  const f = shape?.fields.find((x) => x.kind === "place" && typeof row.fields[x.key] === "string");
  if (!f) return "";
  const line = f.line ? row.fields[f.line] : undefined;
  return `${row.fields[f.key]}${typeof line === "number" || typeof line === "string" ? `:${line}` : ""}`;
}

const SMALL = { fontSize: 12, color: "var(--ar-text2)", fontVariantNumeric: "tabular-nums" } as const;

/** Findings, each once, with when it was first and last seen. A row opens the finding. */
export function FindingList({ rows, shape, onOpen, onRun }: { rows: readonly ResultRow[]; shape: Shape | null; onOpen: (row: ResultRow) => void; onRun?: (run: string) => void }) {
  const { narrow } = useViewport();
  const graded = rows.some((r) => r.fields.severity !== undefined && r.fields.severity !== null);
  const template = narrow ? "minmax(0,1fr)" : `minmax(0,1fr) ${graded ? "84px " : ""}164px 164px 52px`;
  return (
    <>
      {!narrow && <TableHead template={template} cols={[{ label: "Finding" }, ...(graded ? [{ label: "Severity" }] : []), { label: "First seen" }, { label: "Last seen" }, { label: "Runs", align: "right" as const }]} />}
      {rows.map((r) => {
        // A title that names the place already has the summary under it instead.
        const at = placeOf(r, shape);
        const place = at && titleOf(r).includes(at) ? "" : at;
        const summary = !place && typeof r.fields.summary === "string" ? r.fields.summary : "";
        return (
          <FindingRow key={r.id} row={r} template={template} gap={narrow ? "6px" : undefined} onOpen={() => onOpen(r)} onRun={onRun} head={
            <span style={{ display: "block", minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 13, fontWeight: 500, overflowWrap: "anywhere" }}>{titleOf(r)}</span>
              {summary && <span title={summary.slice(0, 600)} style={{ display: "block", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 11.5, color: "var(--ar-text3)" }}>{summary.slice(0, 240)}</span>}
              {place && (
                <span style={{ display: "block", marginTop: 2, fontFamily: "var(--ar-mono)", fontSize: 11.5, color: "var(--ar-text3)", overflowWrap: "anywhere" }}>
                  <PathText text={place} />
                </span>
              )}
            </span>
          }>
            {r.proven_on && !narrow ? (
              <span style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 5 }}>{graded && <Severity value={r.fields.severity} />}<ProvenOn row={r} onRun={onRun} /></span>
            ) : graded && (narrow && r.fields.severity == null ? null : <span><Severity value={r.fields.severity} /></span>)}
            {narrow && <ProvenOn row={r} onRun={onRun} />}
            {narrow ? (
              <span style={SMALL}>
                First {stamp(r.seen.first)}, last {stamp(r.seen.last)}, in {num(r.seen.runs)} {r.seen.runs === 1 ? "run" : "runs"}
              </span>
            ) : (
              <>
                <span style={SMALL}>{stamp(r.seen.first)}</span>
                <span style={SMALL}>{stamp(r.seen.last)}</span>
                <span style={{ ...SMALL, textAlign: "right" }}>{num(r.seen.runs)}</span>
              </>
            )}
          </FindingRow>
        );
      })}
    </>
  );
}
