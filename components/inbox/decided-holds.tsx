"use client";

import { useState, type ReactNode } from "react";
import { Mono, Status, TableScroll, Tag } from "../ui";
import { EmptyState } from "../overlays";
import { Section } from "../section";
import { DrillModal } from "../drill";
import { useResource } from "../shell/resource";
import { DataState } from "../shell/states";
import { stamp } from "@/lib/when";
import {
  HOLDS_CONTINUED_PATH,
  HOLDS_STOPPED_PATH,
  KIND_LABEL,
  bothReads,
  decidedHoldsOf,
  decidedHoldsShown,
  holdBudget,
  holdOutcome,
  holdSpent,
  joinDecided,
  type DecidedHold,
} from "./model";

/**
 * Runs' budget holds once decided, beside the answered items (the Answered view): continued under a new ceiling, or
 * stopped, by whom, when, and why. Read when the view is shown, from `GET /api/budget/holds?state=continued` and
 * `?state=stopped`; either read failing shows that failure, never an empty list. A row opens the hold in a modal.
 */
export function DecidedHolds({ from, kind, q }: { from: number; kind: string; q: string }) {
  const continued = useResource(HOLDS_CONTINUED_PATH, decidedHoldsOf);
  const stopped = useResource(HOLDS_STOPPED_PATH, decidedHoldsOf);
  const both = bothReads(continued, stopped, joinDecided);
  const shown = both.data ? decidedHoldsShown(both.data, from, kind, q) : null;
  return (
    <Section title="Budget holds decided" hue="approvals" meta={shown ? `${shown.length} in the window` : undefined}>
      <DataState resource={both} what="Decided budget holds" empty="No budget hold was decided yet" isEmpty={(d) => d.length === 0}>
        {() => (shown && shown.length > 0 ? <DecidedHoldsTable holds={shown} /> : <EmptyState title="No budget hold was decided in this window" />)}
      </DataState>
    </Section>
  );
}

export function DecidedHoldsTable({ holds }: { holds: readonly DecidedHold[] }) {
  const [open, setOpen] = useState<DecidedHold | null>(null);
  return (
    <>
      <TableScroll stack className="-mx-4 -mb-4 af-list max-w-none! border-t border-line max-sm:max-h-none!">
        <table className="w-full min-w-[900px] border-collapse text-[12px]">
          <thead>
            <tr className="border-b border-line text-left text-[10.5px] text-faint">
              <th className="py-2 pr-3 pl-4 font-medium">Decided</th>
              <th className="px-3 py-2 font-medium">Run</th>
              <th className="px-3 py-2 font-medium">Outcome</th>
              <th className="px-3 py-2 font-medium">By</th>
              <th className="py-2 pr-4 pl-3 font-medium">Reason</th>
            </tr>
          </thead>
          <tbody>
            {holds.map((h) => {
              const o = holdOutcome(h);
              return (
                <tr key={h.id} data-decided-hold={h.state} onClick={() => setOpen(h)} className="cursor-pointer border-b border-line align-top transition-colors last:border-b-0 hover:bg-raise/40">
                  <td className="tnum py-2.5 pr-3 pl-4 whitespace-nowrap text-dim">{h.at ? stamp(h.at) : "not recorded"}</td>
                  <td data-label="" className="max-w-[300px] px-3 py-2.5 max-sm:order-first max-sm:max-w-none">
                    <span className="flex flex-col gap-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Tag tone="warn">{KIND_LABEL.budget_hold}</Tag>
                        <span className="text-[11px] text-dim">{h.agent || "agent not recorded"}</span>
                      </span>
                      <span className="text-fg">{holdBudget(h)}</span>
                      <span className="font-mono text-[10.5px] break-all text-faint">{h.run || h.id}</span>
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="flex flex-col items-start gap-1">
                      <Status tone={o.tone}>{o.label}</Status>
                      {o.ceiling && <span className="tnum text-[11.5px] text-dim">{o.ceiling}</span>}
                    </span>
                  </td>
                  <td className="max-w-[200px] px-3 py-2.5 break-words text-fg max-sm:max-w-none">{h.by || "not recorded"}</td>
                  <td className="max-w-[320px] py-2.5 pr-4 pl-3 leading-[1.45] text-dim max-sm:max-w-none">{h.reason ? <span className="line-clamp-2">{h.reason}</span> : <span className="text-faint">not recorded</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
      {open && <DecidedHoldDialog hold={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Line({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-3 border-b border-line py-1.5 text-[12px] last:border-b-0 max-sm:grid-cols-1">
      <span className="text-faint">{k}</span>
      <span className="min-w-0 break-words text-fg">{children}</span>
    </div>
  );
}

export function DecidedHoldDialog({ hold: h, onClose }: { hold: DecidedHold; onClose: () => void }) {
  const o = holdOutcome(h);
  return (
    <DrillModal title={`${KIND_LABEL.budget_hold} of run ${h.run || "not recorded"}`} subtitle={h.agent || undefined} href={h.run ? `/runs?id=${encodeURIComponent(h.run)}` : undefined} size="md" onClose={onClose}>
      <div className="flex flex-col p-4">
        <Line k="Outcome">
          <span className="flex flex-wrap items-center gap-2">
            <Status tone={o.tone}>{o.label}</Status>
            {o.ceiling && <span className="tnum text-dim">{o.ceiling}</span>}
          </span>
        </Line>
        <Line k="Decided by">{h.by ? `${h.by}${h.byTeam ? ` · ${h.byTeam}` : ""}` : "not recorded"}</Line>
        <Line k="When">{h.at ? stamp(h.at) : "not recorded"}</Line>
        <Line k="Reason">{h.reason || "not recorded"}</Line>
        <Line k="Budget reached">{holdBudget(h)}</Line>
        <Line k="Spent">{holdSpent(h)}</Line>
        {h.paused_because && <Line k="Why it paused">{h.paused_because}</Line>}
        <Line k="Paused">{h.paused_at ? stamp(h.paused_at) : "not recorded"}</Line>
        <Line k="Hold">
          <Mono className="text-[11px] break-all">{h.id}</Mono>
        </Line>
      </div>
    </DrillModal>
  );
}
