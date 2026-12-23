"use client";

import { useEffect, useState } from "react";
import { RunStrip } from "./run-limits";
import { Button, Mono, Tag } from "./ui";
import { Failure } from "./pending";
import { DetectionModal, readDetectionPage } from "./security/detections";
import { getJson } from "@/lib/api/http";
import { PLACE_LABEL, detectionFamily, detectionLook, onlyNoted, securityPath, type Detection, type DetectionPage } from "@/lib/api/security-ui";
import { stamp } from "@/lib/when";

/**
 * The calls of one run that a content or risk rule flagged and let through, because its app is on Monitor and alert
 * (GET /api/detections?run=&action=monitored). Never said as stopped: each call went on. Draws nothing for a run with none.
 */
export function RunLetThrough({ run, live }: { run: string; live: boolean }) {
  const [read, setRead] = useState<{ page: DetectionPage | null; error: string }>({ page: null, error: "" });
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let on = true;
    getJson(securityPath("detections", { query: { run, action: "monitored", limit: 50 } }), { read: readDetectionPage }).then(
      (page) => on && setRead({ page, error: "" }),
      (e: Error) => on && setRead({ page: null, error: e.message }),
    );
    return () => {
      on = false;
    };
    // Read again when a live run ends, and on Refresh.
  }, [run, live, tick]);
  return <LetThroughStrip page={read.page} error={read.error} open={open} onToggle={() => setOpen(!open)} onRefresh={live ? () => setTick((n) => n + 1) : undefined} />;
}

/** The strip as drawn, from an answer already read. */
export function LetThroughStrip({ page, error, open, onToggle, onRefresh }: { page: DetectionPage | null; error: string; open: boolean; onToggle: () => void; onRefresh?: () => void }) {
  const [one, setOne] = useState<Detection | null>(null);
  const rows = page?.detections ?? [];
  if (!error && !rows.length) return null;
  const unscreened = rows.filter((d) => d.family === "screener_unavailable").length;
  const more = page?.next ? "+" : "";
  const noted = rows.filter(onlyNoted).length;
  const flagged = rows.length - unscreened - noted;
  const summary = error ? "could not be read" : [flagged ? `${flagged}${more} went through; Enforce would have stopped, held or masked them` : "", noted ? `${noted}${more} only noted` : "", unscreened ? `${unscreened} went through without being screened` : ""].filter(Boolean).join(" · ");
  return (
    <RunStrip title="Flagged, not stopped" summary={summary} open={open} onToggle={onToggle}>
      <div className="flex flex-col xl:max-h-[30vh] xl:overflow-y-auto" data-let-through>
        {error && <Failure inline className="px-4 py-2" what="The flagged calls could not be read" message={error} />}
        <ul className="flex flex-col">
          {rows.map((d) => (
            <li key={d.id} className="border-t border-line">
              <button type="button" aria-haspopup="dialog" onClick={() => setOne(d)} className="focusable flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 bg-surface px-4 py-2 text-left text-[12px] hover:bg-raise/50">
                <span className="tnum text-faint">{stamp(d.at) || "—"}</span>
                <Tag tone={detectionLook(d).tone}>{detectionLook(d).label}</Tag>
                <span className="font-medium text-fg">{detectionFamily(d)}</span>
                <span className="text-dim">{PLACE_LABEL[d.place] ?? d.place}</span>
                <span className="min-w-0 grow basis-[240px] break-words text-dim">{d.reasons[0] ?? ""}</span>
                {d.completion && <Mono className="text-[10.5px] text-faint">{d.completion}</Mono>}
              </button>
            </li>
          ))}
        </ul>
        {(page?.next || onRefresh) && (
          <span className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2 text-[12px] text-dim">
            {page?.next && "The newest 50 are shown."}
            {onRefresh && (
              <Button size="sm" variant="solid" tone="neutral" onClick={onRefresh}>
                Refresh
              </Button>
            )}
          </span>
        )}
      </div>
      {one && <DetectionModal d={one} onClose={() => setOne(null)} />}
    </RunStrip>
  );
}
