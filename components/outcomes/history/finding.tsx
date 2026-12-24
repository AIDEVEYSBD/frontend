"use client";

import { useId, useState, type ReactNode } from "react";
import type { ResultRow, Shape, ShapeField } from "@/lib/api/results-view";
import { refusalOf } from "@/lib/api/results-view";
import { stamp } from "@/lib/when";
import { Dialog, DialogFoot, DialogHead } from "@/components/kit/Dialog";
import { KeyValue } from "@/components/kit/meta";
import { Pagination, pageOf } from "@/components/kit/Pagination";
import { Bone, Button, Chip, Chevron, CloseButton, Dot, Kicker, TableRow } from "@/components/kit/primitives";
import { SafeLink } from "@/components/safe-link";
import { readSightings, type Sightings } from "./contract";
import { DECIDED, labelOf } from "./filters";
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
        {row.status && <Chip>{DECIDED[row.status] ?? row.status}</Chip>}
        <Line>
          First seen {stamp(seen?.first ?? row.seen.first)}, last {stamp(seen?.last ?? row.seen.last)}, in {many(seen?.runs_seen ?? row.seen.runs, "run")}.
        </Line>
      </div>
      <Said row={row} shape={shape} />
      <section aria-label="Its runs">
        <Kicker as="h3" style={{ marginBottom: 6 }}>Its runs</Kicker>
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

/** What the tool said: short values side by side, long ones under them. A field it didn't send isn't there. */
function Said({ row, shape }: { row: ResultRow; shape: Shape | null }) {
  const order = new Map((shape?.fields ?? []).map((f, i) => [f.key, i]));
  const list = Object.entries(row.fields)
    .filter(([key, v]) => key !== "title" && key !== "severity" && !key.startsWith("saros.") && v !== null && v !== undefined && v !== "")
    .map(([key, value]) => ({ key, value, field: shape?.fields.find((f) => f.key === key) }))
    .sort((a, b) => (order.get(a.key) ?? 1e9) - (order.get(b.key) ?? 1e9));
  const label = (x: (typeof list)[number]) => x.field?.label ?? labelOf(x.key);
  const long = (x: (typeof list)[number]) => (typeof x.value === "string" ? x.value.length > 90 || x.value.includes("\n") || ["summary", "recommendation"].includes(x.key) : typeof x.value === "object" && !flat(x.value));
  if (!list.length) return null;
  const short = list.filter((x) => !long(x));
  return (
    <>
      {short.length > 0 && <KeyValue layout="rows" items={short.map((x) => ({ label: label(x), value: <Value value={x.value} field={x.field} /> }))} />}
      {list.filter(long).map((x) => (
        <section key={x.key} aria-label={label(x)}>
          <Kicker as="h3" style={{ marginBottom: 4 }}>{label(x)}</Kicker>
          <Value value={x.value} field={x.field} />
          {row.cut.includes(x.key) && <Line>Shortened here. The export has it whole.</Line>}
        </section>
      ))}
    </>
  );
}

const flat = (v: unknown): boolean => Array.isArray(v) && v.every((x) => typeof x !== "object" || x === null);
const PLAIN = { margin: 0, fontSize: 13, lineHeight: 1.55, whiteSpace: "pre-wrap", overflowWrap: "anywhere" } as const;

function Value({ value, field }: { value: unknown; field?: ShapeField }): ReactNode {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  if (flat(value)) return <span style={{ overflowWrap: "anywhere" }}>{(value as unknown[]).map(String).join(", ")}</span>;
  if (typeof value === "object") return <pre style={{ ...PLAIN, fontFamily: "var(--ar-mono)", fontSize: 12, padding: "10px 12px", background: "var(--ar-raised)", borderRadius: 6 }}>{JSON.stringify(value, null, 2)}</pre>;
  const text = String(value);
  if (field?.kind === "link") return <span style={{ overflowWrap: "anywhere", color: "var(--ar-blue)" }}><SafeLink href={text}>{text}</SafeLink></span>;
  if (field?.kind === "date") return stamp(text) || text;
  return <p style={{ ...PLAIN, ...(field?.kind === "place" ? { fontFamily: "var(--ar-mono)", fontSize: 12 } : {}) }}>{text}</p>;
}
