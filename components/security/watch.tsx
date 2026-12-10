"use client";

import { useState } from "react";
import { ACTIONS, detectionWhom, detectionCountsOf, detectionPageOf, type FamilyCount } from "@/lib/api/security-ui";
import type { WatchEvent } from "@/lib/guardrails-watch";
import { stamp } from "@/lib/when";
import { Mono } from "../ui";
import { DrillModal } from "../drill";
import { GuardrailsWatch } from "../guardrails-watch";
import { ScreenerHealthLine } from "../screener-health";
import { DetectionModal } from "./detections";
import { LIST_POLL_MS, SecurityHeader, SecurityPage, ServedFailure, usePoll, useServed } from "./area";
import type { Detection } from "@/lib/api/security-ui";

/**
 * The guardrail watch: the screener's health now, every alert family's detections over the last 24 hours by what was
 * done about them (GET /api/detections/counts; every family is listed, zeros included), and the injection and
 * exfiltration watch from the run journals (GET /api/guardrails). A family opens its latest detections in a modal.
 * All three are read again every 30 seconds while the tab is visible.
 */

export function Watch() {
  const counts = useServed<unknown>("detectionCounts", {}, {}, LIST_POLL_MS);
  const journal = useServed<{ events?: WatchEvent[] }>("guardrails", {}, {}, LIST_POLL_MS).served;
  const [healthTick, setHealthTick] = useState(0);
  usePoll(LIST_POLL_MS, () => setHealthTick((t) => t + 1));
  const [family, setFamily] = useState<FamilyCount | null>(null);
  const read = counts.served?.state === "ok" ? detectionCountsOf(counts.served.data) : null;

  return (
    <SecurityPage>
      <SecurityHeader page="watch">What the screener and the tool broker caught, now and over the last day.</SecurityHeader>
      <ScreenerHealthLine tick={healthTick} />

      <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-label="Detections by family">
        <div className="flex flex-wrap items-baseline gap-2 border-b border-line px-4 py-2.5">
          <span className="text-[13px] font-semibold">Detections by family</span>
          {read && <span className="text-[11.5px] text-faint">{read.since && read.until ? `${stamp(read.since)} to ${stamp(read.until)}` : "the last 24 hours"}</span>}
        </div>
        {!counts.served && <p className="px-4 py-4 text-[12px] text-faint">Reading the counts…</p>}
        {counts.served && counts.served.state !== "ok" && (
          <div className="p-3">
            <ServedFailure served={counts.served} what="Detection counts" />
          </div>
        )}
        {counts.served?.state === "ok" && !read && <p className="px-4 py-3 text-[12px] text-err">GET /api/detections/counts answered without a list of families.</p>}
        {read && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-[12px]">
              <thead className="border-b border-line bg-canvas text-[10.5px] tracking-[0.04em] text-faint uppercase">
                <tr>
                  <th className="px-4 py-2 font-medium">Family</th>
                  {ACTIONS.map((a) => (
                    <th key={a} className="px-3 py-2 text-right font-medium">{a}</th>
                  ))}
                  <th className="px-4 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {read.families.map((f) => (
                  <tr key={f.family} onClick={() => setFamily(f)} className="cursor-pointer border-b border-line last:border-0 hover:bg-raise/50">
                    <td className="px-4 py-2">
                      <button type="button" aria-haspopup="dialog" onClick={(e) => (e.stopPropagation(), setFamily(f))} className="focusable rounded-sm text-left font-medium text-fg">
                        {f.label}
                      </button>
                    </td>
                    {ACTIONS.map((a) => (
                      <td key={a} className={`tnum px-3 py-2 text-right ${f[a] ? "text-fg" : "text-ghost"}`}>{f[a] === null ? "—" : f[a]}</td>
                    ))}
                    <td className={`tnum px-4 py-2 text-right font-medium ${f.total ? "text-fg" : "text-ghost"}`}>{f.total === null ? "—" : f.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3" aria-label="Injection and exfiltration watch">
        <span className="px-1 text-[13px] font-semibold">Inside runs: injection and exfiltration, with lineage</span>
        {!journal ? <p className="text-[12px] text-faint">Reading the journals…</p> : journal.state !== "ok" ? <ServedFailure served={journal} compact={false} what="The injection and exfiltration watch" /> : <GuardrailsWatch events={Array.isArray(journal.data?.events) ? journal.data.events : []} />}
      </section>

      {family && <FamilyModal family={family} onClose={() => setFamily(null)} />}
    </SecurityPage>
  );
}

/** One family's latest detections (GET /api/detections?family=). */
function FamilyModal({ family, onClose }: { family: FamilyCount; onClose: () => void }) {
  const { served } = useServed<unknown>("detections", { family: family.family, limit: 50 });
  const [open, setOpen] = useState<Detection | null>(null);
  const page = served?.state === "ok" ? detectionPageOf(served.data) : null;
  return (
    <DrillModal title={family.label} subtitle="Latest detections of this family, newest first." href={`/guardrails/detections?family=${encodeURIComponent(family.family)}`} size="lg" count={page?.detections.length} onClose={onClose}>
      {!served && <p className="px-4 py-4 text-[12px] text-faint">Reading…</p>}
      {served && served.state !== "ok" && (
        <div className="p-3">
          <ServedFailure served={served} what="Detections" />
        </div>
      )}
      {page && page.detections.length === 0 && <p className="px-4 py-5 text-[12px] text-dim">No detection of this family is on record.</p>}
      {page && page.detections.length > 0 && (
        <ul className="flex flex-col">
          {page.detections.map((d) => (
            <li key={d.id} className="border-b border-line last:border-0">
              <button type="button" onClick={() => setOpen(d)} aria-haspopup="dialog" className="focusable flex w-full flex-wrap items-baseline gap-x-3 px-4 py-2 text-left text-[12px] hover:bg-raise/50">
                <span className="tnum text-faint">{stamp(d.at) || "—"}</span>
                <Mono className="text-[11px] text-fg">{d.control}</Mono>
                <span className="text-dim">{d.action}</span>
                <span className="text-faint">{detectionWhom(d.workload)}</span>
                <span className="text-faint">{d.mode ?? "mode not recorded"}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && <DetectionModal d={open} onClose={() => setOpen(null)} />}
    </DrillModal>
  );
}
