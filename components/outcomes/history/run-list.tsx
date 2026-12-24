"use client";

import "./history.css";
import { stamp } from "@/lib/when";
import { TableHead, TableRow } from "@/components/kit/primitives";
import { Tag } from "@/components/kit/meta";
import { PathText } from "@/components/kit/PathText";
import { useViewport } from "@/components/kit/hooks";
import { aboutText, firstOnly, startedText, tookText } from "../page-words";
import { wordText } from "../layout/words";
import { StateChip } from "../run-picker";
import type { ChangeKind, PastRun } from "./contract";
import { BySeverity } from "./parts";
import { changeSaid, changeText, changeWords, foundText, num } from "./words";

/** Past runs, newest first: the row opens the run, and a count in it opens exactly the findings it counts. */
export function RunList({ runs, filtered, hidden, open, onOpen }: { runs: readonly PastRun[]; filtered: boolean; hidden: boolean; open: string | null; onOpen: (run: string, change?: ChangeKind) => void }) {
  const { narrow, mid } = useViewport();
  const template = narrow ? "minmax(0,1fr)" : mid ? "176px 112px minmax(0,1fr) minmax(0,1.4fr)" : "212px 112px minmax(0,1fr) minmax(0,1.5fr) minmax(0,1.75fr)";
  const cols = [{ label: "Run" }, { label: "Ended" }, ...(mid ? [] : [{ label: "Started by" }]), { label: "Found" }, { label: "Changed" }];
  return (
    <>
      {!narrow && <TableHead template={template} cols={cols} />}
      {runs.map((r, i) => {
        const said = changeWords(r, { filtered, hidden });
        const first = firstOnly(r);
        const took = tookText(r);
        const by = <span style={{ minWidth: 0, fontSize: 12.5, color: "var(--ar-text2)", overflowWrap: "anywhere" }}>{startedText(r)}</span>;
        // Said only where it isn't the row right below: a run that failed, or one on another target, stands between.
        const skips = said.against !== null && runs[i + 1]?.id !== said.against.id;
        return (
          <div key={r.id} className="orh-run" data-past-run={r.id}>
            <TableRow template={template} gap={narrow ? "8px" : undefined} current={open === r.id} style={{ alignItems: "start", padding: "11px 16px" }}>
              <span style={{ minWidth: 0 }}>
                <button type="button" className="orh-open" aria-haspopup="dialog" onClick={() => onOpen(r.id)}>
                  {stamp(r.at) || r.id}
                </button>
                {r.about && <span title={r.about.label} style={{ display: "block", marginTop: 2, fontFamily: "var(--ar-mono)", fontSize: 11, color: "var(--ar-text3)", overflowWrap: "anywhere" }}><PathText text={aboutText(r)} /></span>}
              </span>
              <span style={{ display: "flex", flexWrap: "wrap", gap: "3px 8px", alignItems: "center" }}>
                <StateChip r={r} />
                {r.labels?.kind && <Tag>{wordText(r.labels.kind)}</Tag>}
                {took && <span style={{ flexBasis: narrow ? undefined : "100%", fontSize: 11.5, color: "var(--ar-text3)" }}>{took}</span>}
                {narrow && by}
              </span>
              {!mid && by}
              <span style={{ minWidth: 0, fontSize: 12.5, color: r.findings ? "var(--ar-text)" : "var(--ar-text3)" }}>
                {foundText(r, filtered)}
                <BySeverity by={r.by_severity} />
                {mid && !narrow && <span style={{ display: "block", marginTop: 3 }}>{by}</span>}
              </span>
              <span style={{ minWidth: 0, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                {said.pieces.map((p) => (
                  <button key={p.kind} type="button" className="orh-n" aria-haspopup="dialog" aria-label={`${changeText(p.kind, p.n, first)}, run of ${stamp(r.at)}`} onClick={() => onOpen(r.id, p.kind)}>
                    <b>{num(p.n)}</b> {changeSaid(p.kind, first)}
                  </button>
                ))}
                {(said.note || skips) && (
                  <span style={{ flexBasis: "100%", fontSize: 11.5, lineHeight: 1.45, color: "var(--ar-text3)" }}>
                    {[said.note, skips && said.against ? `Compared with ${stamp(said.against.at)}` : ""].filter(Boolean).join(". ")}
                  </span>
                )}
              </span>
            </TableRow>
          </div>
        );
      })}
    </>
  );
}
