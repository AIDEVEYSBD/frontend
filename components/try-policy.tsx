"use client";

import { useState } from "react";
import { simulatePolicy, type SimulationResult } from "@/lib/api/l9";
import { SIM_WINDOWS } from "@/lib/policy";
import { SimulationView } from "./policy";
import { Pick } from "./select";
import { Button } from "./ui";

/**
 * An attached agent's changed policy tried on the tool calls it already made (`POST /api/policy/simulate`), before it is
 * saved. Nothing runs or is written. The service decides tool calls only: models and limits are not tried.
 */
export function TryPolicy({ id, proposed }: { id: string; proposed: Record<string, unknown> }) {
  const [span, setSpan] = useState("7d");
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify([proposed, span]);
  const [found, setFound] = useState<{ key: string; result?: SimulationResult; error?: string } | null>(null);
  const none = Object.keys(proposed).length === 0;
  const run = async () => {
    setBusy(true);
    try {
      setFound({ key, result: await simulatePolicy({ target: { kind: "attached", id }, proposed, window: span }) });
    } catch (e) {
      setFound({ key, error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  // What was found belongs to the change it was found for.
  const shown = found?.key === key ? found : null;
  return (
    <section aria-label="Try it" className="flex flex-col gap-3 rounded-sm border border-line px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[12.5px] font-semibold text-fg">Try it</span>
        <span className="min-w-0 grow text-[11.5px] text-dim">On the tool calls it already made. Models and limits are not tried.</span>
        <span className="block w-[170px]">
          <Pick value={span} onChange={setSpan} options={SIM_WINDOWS.filter((w) => w.value !== "period")} aria-label="Over" />
        </span>
        <Button size="sm" variant="solid" tone="neutral" disabled={none} title={none ? "Change the gate or the tools first" : undefined} loading={busy} onClick={run}>
          Try it
        </Button>
      </div>
      {shown?.error && <p role="alert" className="m-0 text-[11.5px] text-err">{shown.error}</p>}
      {shown?.result && <SimulationView result={shown.result} />}
    </section>
  );
}
