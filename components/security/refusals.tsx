"use client";

import { useState } from "react";
import { useResource } from "@/components/shell/resource";
import { displayIn, useNames } from "@/lib/names";
import { stamp } from "@/lib/when";
import { DrillModal } from "../drill";
import { controlName } from "../observability-shared";
import { Button, Mono } from "../ui";
import { ReadState } from "./area";

/**
 * Every call a control refused inside a run over the last day (`GET /api/explore?kind=refusal`). The families on the
 * watch are detections: a refusal by a breaker or a budget is not one, and is found here (attached/broker.py `_deny`). A
 * hold or a lockdown refuses nothing: the call waits at a gate (`_hold`). A call that named no run is not here. Read only when
 * asked for, never on the clock: the service writes each read of these records to its access log.
 */

const DAY = "kind=refusal&window=24h";
const LIST = 50;

interface Refused {
  id: string;
  run: string | null;
  at: string;
  agent: string;
  control: string;
  title: string;
}
interface Refusals {
  total: number;
  controls: { value: string; count: number }[];
  entries: Refused[];
}

export function refusalsOf(body: unknown): Refusals {
  const b = body as { total?: unknown; entries?: unknown; facets?: { control?: unknown } } | null;
  if (!b || typeof b.total !== "number" || !Array.isArray(b.entries) || !Array.isArray(b.facets?.control)) throw new Error("GET /api/explore answered without its refused calls");
  return { total: b.total, entries: b.entries as Refused[], controls: b.facets.control as Refusals["controls"] };
}

export function RefusedCalls() {
  const [open, setOpen] = useState(false);
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-2.5 elev-1" aria-label="Calls refused inside runs">
      <span className="min-w-0 grow text-[12.5px] text-dim">Refusals by a breaker or a budget are not detections. Calls paused by a hold or a lockdown wait on Approvals.</span>
      <Button size="sm" variant="solid" tone="neutral" onClick={() => setOpen(true)}>
        Calls refused in runs
      </Button>
      {open && <RefusedModal onClose={() => setOpen(false)} />}
    </section>
  );
}

function RefusedModal({ onClose }: { onClose: () => void }) {
  const [control, setControl] = useState("");
  const q = control ? `${DAY}&control=${encodeURIComponent(control)}` : DAY;
  const read = useResource(`/api/explore?${q}&limit=${LIST}`, refusalsOf);
  const page = read.status === "ready" ? (read.data ?? null) : null;
  return (
    <DrillModal title="Calls refused inside runs" subtitle={`The last 24 hours, newest first${page && page.total > LIST ? `; the latest ${LIST} of ${page.total}` : ""}.`} href={`/explore?${q}`} size="lg" count={page?.total} onClose={onClose}>
      {page ? (
        <RefusedList read={page} control={control} onPick={setControl} />
      ) : (
        <div className="p-3">
          <ReadState resource={read} what="The refused calls" />
        </div>
      )}
    </DrillModal>
  );
}

const nameOf = (control: string) => controlName(control) || control || "No control named";

/** The controls that refused, each with its count (picking one lists its calls only), over the calls themselves. */
export function RefusedList({ read, control, onPick }: { read: Refusals; control: string; onPick: (control: string) => void }) {
  const names = useNames();
  if (!read.total && !control) return <p className="px-4 py-4 text-[12px] text-dim">No call was refused inside a run.</p>;
  return (
    <>
      <div className="flex flex-wrap gap-1.5 border-b border-line px-4 py-2.5" data-refused-total={read.total}>
        {read.controls.filter((c) => c.value).map((c) => (
          <Button key={c.value} size="sm" variant="solid" tone={c.value === control ? "ink" : "neutral"} aria-pressed={c.value === control} onClick={() => onPick(c.value === control ? "" : c.value)}>
            {nameOf(c.value)} {c.count}
          </Button>
        ))}
      </div>
      <ul className="flex flex-col">
        {read.entries.map((e) => (
          <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 border-b border-line px-4 py-2 text-[12px] last:border-0">
            <span className="tnum text-faint">{stamp(e.at) || "—"}</span>
            <span className="font-medium text-fg">{nameOf(e.control)}</span>
            <span className="min-w-0 grow text-dim">{e.title}</span>
            <span className="text-dim">{displayIn(names, e.agent)}</span>
            {e.run && (
              <a href={`/runs?id=${encodeURIComponent(e.run)}`} className="focusable rounded-sm underline">
                <Mono className="text-[11px]">{e.run}</Mono>
              </a>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
