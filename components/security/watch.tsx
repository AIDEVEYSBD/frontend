"use client";

import { useState } from "react";
import { ACTIONS, MODE_LABEL, detectionLook, detectionWhom, detectionCountsOf, emptyLine, readOr, securityPath, type DetectionCounts, type FamilyCount } from "@/lib/api/security-ui";
import { useResource, type Resource } from "@/components/shell/resource";
import { watchEventShown, type WatchEvent } from "@/lib/guardrails-watch";
import { stamp } from "@/lib/when";
import { Mono } from "../ui";
import { DrillModal } from "../drill";
import { GuardrailsWatch } from "../guardrails-watch";
import { ScreenerHealthLine } from "../screener-health";
import { useScreeningState } from "../screening-state";
import { NOT_LOOKED_AT, notLookedAt } from "@/lib/screening-state";
import { DetectionModal, readDetectionPage } from "./detections";
import { RefusedCalls } from "./refusals";
import { LIST_POLL_MS, ReadState, SecurityHeader, SecurityPage } from "./area";
import type { Detection } from "@/lib/api/security-ui";

/**
 * The guardrail watch: the screener's health now, every alert family's detections over the last 24 hours by what was
 * done about them (GET /api/detections/counts; every family is listed, zeros included, and "—" for one only a screener could
 * find where none is set up), and the injection and
 * exfiltration watch from the run journals (GET /api/guardrails). A family opens its latest detections in a modal.
 * All three are read again every 30 seconds while the tab is visible.
 */

const readCounts = readOr(detectionCountsOf, "GET /api/detections/counts", "a list of families");

/** The detection counts the watch and the screening page read, again every `pollMs` while the tab is visible. */
export function useDetectionCounts(pollMs = LIST_POLL_MS): Resource<DetectionCounts> {
  return useResource(securityPath("detectionCounts"), readCounts, { pollMs });
}

export function Watch() {
  const counts = useDetectionCounts();
  const journal = useResource<{ events?: WatchEvent[] }>(securityPath("guardrails"), undefined, { pollMs: LIST_POLL_MS });
  const [family, setFamily] = useState<FamilyCount | null>(null);
  const screening = useScreeningState();
  const read = counts.status === "ready" ? (counts.data ?? null) : null;

  return (
    <SecurityPage>
      <SecurityHeader page="watch">What the screener and the tool broker caught, now and over the last day.</SecurityHeader>
      <ScreenerHealthLine pollMs={LIST_POLL_MS} />

      <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-label="Detections by family">
        <div className="flex flex-wrap items-baseline gap-2 border-b border-line px-4 py-2.5">
          <span className="text-[15px] font-semibold">Detections by family</span>
          {read && <span className="text-[11.5px] text-faint">{read.since && read.until ? `${stamp(read.since)} to ${stamp(read.until)}` : "the last 24 hours"}</span>}
        </div>
        {counts.status !== "ready" && (
          <div className="p-3">
            <ReadState resource={counts} what="Detection counts" />
          </div>
        )}
        {read && read.families.length === 0 && <p className="px-4 py-4 text-[12px] text-dim">{emptyLine(read.scoped, "The service lists no detection family.")}</p>}
        {read && read.families.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-[12px]">
              <thead className="border-b border-line bg-canvas text-[11px] text-dim">
                <tr>
                  <th className="px-4 py-2 font-medium">Family</th>
                  {ACTIONS.map((a) => (
                    <th key={a} className="px-3 py-2 text-right font-medium">{a[0].toUpperCase() + a.slice(1)}</th>
                  ))}
                  <th className="px-4 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {read.families.map((f) => {
                  const blind = notLookedAt(screening, f);
                  return (
                  <tr key={f.family} onClick={() => setFamily(f)} className="cursor-pointer border-b border-line last:border-0 hover:bg-raise/50">
                    <td className="px-4 py-2">
                      <button type="button" aria-haspopup="dialog" onClick={(e) => (e.stopPropagation(), setFamily(f))} className="focusable rounded-sm text-left font-medium text-fg">
                        {f.label}
                      </button>
                    </td>
                    {ACTIONS.map((a) => (
                      <td key={a} className={`tnum px-3 py-2 text-right ${f[a] ? "text-fg" : "text-ghost"}`}>{blind || f[a] === null ? "—" : f[a]}</td>
                    ))}
                    <td className={`tnum px-4 py-2 text-right font-medium ${f.total ? "text-fg" : "text-ghost"}`}>{blind || f.total === null ? "—" : f.total}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {read?.families.some((f) => notLookedAt(screening, f)) && <p className="m-0 border-t border-line px-4 py-2 text-[11.5px] text-dim">{NOT_LOOKED_AT}</p>}
      </section>

      <RefusedCalls />

      <section className="flex flex-col gap-3" aria-label="Injection and exfiltration watch">
        <span className="px-1 pt-1 text-[15px] font-semibold">Injection and exfiltration inside runs</span>
        {journal.status !== "ready" ? <ReadState resource={journal} what="The injection and exfiltration watch" /> : <GuardrailsWatch events={Array.isArray(journal.data?.events) ? journal.data.events.map(watchEventShown) : []} />}
      </section>

      {family && <FamilyModal family={family} onClose={() => setFamily(null)} />}
    </SecurityPage>
  );
}

/** One family's latest detections (GET /api/detections?family=). */
function FamilyModal({ family, onClose }: { family: FamilyCount; onClose: () => void }) {
  const latest = useResource(securityPath("detections", { query: { family: family.family, limit: 50 } }), readDetectionPage);
  const [open, setOpen] = useState<Detection | null>(null);
  const page = latest.status === "ready" ? (latest.data ?? null) : null;
  return (
    <DrillModal title={family.label} subtitle="Latest detections of this family, newest first." href={`/guardrails/detections?family=${encodeURIComponent(family.family)}`} size="lg" count={page?.detections.length} onClose={onClose}>
      {latest.status !== "ready" && (
        <div className="p-3">
          <ReadState resource={latest} what="Detections" />
        </div>
      )}
      {page && page.detections.length === 0 && <p className="px-4 py-5 text-[12px] text-dim">{emptyLine(page.scoped, "No detection of this family is on record.")}</p>}
      {page && page.detections.length > 0 && (
        <ul className="flex flex-col">
          {page.detections.map((d) => (
            <li key={d.id} className="border-b border-line last:border-0">
              <button type="button" onClick={() => setOpen(d)} aria-haspopup="dialog" className="focusable flex w-full flex-wrap items-baseline gap-x-3 bg-surface px-4 py-2 text-left text-[12px] hover:bg-raise/50">
                <span className="tnum text-faint">{stamp(d.at) || "—"}</span>
                <Mono className="text-[11px] text-fg">{d.control}</Mono>
                <span className="text-dim">{detectionLook(d).label}</span>
                <span className="text-faint">{detectionWhom(d.workload)}</span>
                <span className="text-faint">{d.mode ? MODE_LABEL[d.mode] : "mode not recorded"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && <DetectionModal d={open} onClose={() => setOpen(null)} />}
    </DrillModal>
  );
}
