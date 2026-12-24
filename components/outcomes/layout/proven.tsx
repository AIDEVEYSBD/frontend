"use client";

import "../history/history.css";
import type { ReactNode } from "react";
import type { ResultRow } from "@/lib/api/results-view";
import { stamp } from "@/lib/when";
import { TableRow } from "../../kit/primitives";

/** Where a tool says what a try at runtime showed. "Proven on" stands beside it. */
export const RUNTIME = "detail.runtime_result";

const day = (at: string): string => stamp(at).replace(/,.*$/, "");

/** An earlier run proved the finding, the newest one says something else. Pressing it opens the run that proved it. */
export function ProvenOn({ row, onRun }: { row: Pick<ResultRow, "proven_on">; onRun?: (run: string) => void }) {
  const p = row.proven_on;
  if (!p) return null;
  const text = `Proven on ${day(p.at)}`;
  return onRun ? (
    <button type="button" className="orh-n" style={{ width: "fit-content" }} aria-haspopup="dialog" title={`Open the run of ${stamp(p.at)}`} onClick={() => onRun(p.run)}>{text}</button>
  ) : (
    <span title={stamp(p.at)} style={{ fontSize: 12, color: "var(--ar-text2)" }}>{text}</span>
  );
}

/** A finding's row: pressed anywhere it opens the finding, but on "Proven on", which is a button of its own. */
export function FindingRow({ row, onOpen, onRun, head, children, ...rest }: { row: ResultRow; onOpen: () => void; onRun?: (run: string) => void; head: ReactNode; children: ReactNode } & Pick<Parameters<typeof TableRow>[0], "template" | "gap" | "current" | "style">) {
  if (!row.proven_on || !onRun) return <TableRow {...rest} onClick={onOpen}>{head}{children}</TableRow>;
  return (
    <div className="orh-run">
      <TableRow {...rest}>
        <button type="button" className="orh-open" style={{ display: "block", width: "100%", minWidth: 0, textAlign: "left", font: "inherit" }} aria-haspopup="dialog" onClick={onOpen}>{head}</button>
        {children}
      </TableRow>
    </div>
  );
}
