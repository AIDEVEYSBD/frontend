"use client";

import { useState } from "react";
import { request } from "@/lib/api/shell";
import { errorText } from "@/lib/api/client";
import { Field, Input, Textarea } from "./forms";
import { WizardModal } from "./pick/wizard";
import { useResource } from "./shell/resource";
import { Button, Tag } from "./ui";

/**
 * How deep the sub-runs of one use case are expected to go, and the change of it (`GET` and `PUT /api/runs/depth`). A run
 * that goes deeper opens and is marked: nothing is refused or stopped for it, and the screen says so.
 */
export interface Depth {
  workload: string;
  most: number;
  source: string;
  default: number;
  setBy: string;
  setAt: string;
  reason: string;
  deepest: number;
  over: number;
}

export function depthOf(body: unknown): Depth {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const n = (k: string) => (typeof b[k] === "number" ? (b[k] as number) : 0);
  const s = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : "");
  if (typeof b.most !== "number") throw new Error("the sub-run depth was answered without its number");
  return { workload: s("workload"), most: b.most, source: s("source"), default: n("default"), setBy: s("set_by"), setAt: s("set_at"), reason: s("reason"), deepest: n("deepest"), over: n("over") };
}

const levels = (n: number) => `${n} level${n === 1 ? "" : "s"}`;

/** What is expected, whose word it is, and what the runs did. */
export function depthWords(d: Depth): { expected: string; seen: string } {
  return {
    expected: `${levels(d.most)}${d.source === "workload" ? `, set by ${d.setBy || "an administrator"}` : ", the default"}`,
    seen: d.deepest ? `Deepest so far: ${d.deepest}.${d.over ? ` ${d.over} run${d.over === 1 ? " was" : "s were"} deeper than expected.` : ""}` : "No sub-run so far.",
  };
}

/** What stops the change, or "". */
export function depthProblem(text: string, reason: string): string {
  const n = Number(text);
  if (!/^\d+$/.test(text.trim()) || n < 1 || n > 32) return "The depth is a whole number from 1 to 32.";
  return reason.trim() ? "" : "Give a reason. It is kept with the change.";
}

export function RunDepth({ workload }: { workload: string }) {
  const got = useResource<Depth>(`/api/runs/depth?workload=${encodeURIComponent(workload)}`, depthOf);
  const [open, setOpen] = useState(false);
  if (got.error && !got.data) return <p className="border-b border-line px-4 py-2 text-[11.5px] text-err" role="alert">The sub-run depth could not be read: {got.error.text}</p>;
  if (!got.data) return <p className="border-b border-line px-4 py-2 text-[11.5px] text-faint">Reading the sub-run depth…</p>;
  const d = got.data;
  const said = depthWords(d);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 text-[11.5px]" data-run-depth={d.most}>
      <span className="text-dim" title={d.reason || undefined}>
        Expected sub-run depth: <span className="font-medium text-fg">{said.expected}</span>
      </span>
      <span className="text-faint">{said.seen} Deeper runs go on, marked.</span>
      {d.over > 0 && <Tag tone="warn">Deeper than expected</Tag>}
      <span className="grow" />
      <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => setOpen(true)}>
        Change
      </Button>
      {open && <DepthDialog d={d} onClose={() => setOpen(false)} onDone={() => { setOpen(false); got.reload(); }} />}
    </div>
  );
}

export function DepthDialog({ d, onClose, onDone }: { d: Depth; onClose: () => void; onDone: () => void }) {
  const [most, setMost] = useState(String(d.most));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const send = async (value: number | null) => {
    const bad = value === null ? (reason.trim() ? "" : "Give a reason. It is kept with the change.") : depthProblem(most, reason);
    if (bad) return setProblem(bad);
    setBusy(true);
    setProblem("");
    try {
      const r = await request("/api/runs/depth", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ workload: d.workload, most: value, reason: reason.trim() }) });
      if (r.ok) return onDone();
      setProblem(errorText(await r.json().catch(() => null), r, "PUT", "/api/runs/depth"));
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <WizardModal
      title="Expected sub-run depth"
      steps={["Depth"]}
      at={0}
      size="md"
      busy={busy}
      problems={problem ? [problem] : []}
      onClose={onClose}
      primary={{ label: "Save", onClick: () => void send(Number(most)) }}
      extra={d.source === "workload" ? { label: `Use the default (${d.default})`, onClick: () => void send(null) } : undefined}
    >
      <div className="flex flex-col gap-3 p-4">
        <p className="text-[12px] text-dim">A run deeper than this goes on and is marked. Nothing is stopped.</p>
        <Field label="Levels below a root run">
          <Input type="number" value={most} onChange={setMost} />
        </Field>
        <Field label="Reason" hint="Required. Kept with the change.">
          <Textarea value={reason} onChange={setReason} rows={2} placeholder="Why" />
        </Field>
      </div>
    </WizardModal>
  );
}

/** The mark on a run deeper than its use case expects. */
export function DepthMark({ value }: { value: unknown }) {
  const v = (value && typeof value === "object" ? value : {}) as { depth?: unknown; most?: unknown; over?: unknown };
  if (v.over !== true) return null;
  return (
    <span title={`${String(v.depth)} levels below its root run; ${String(v.most)} expected. It goes on.`} className="inline-flex" data-depth-over>
      <Tag tone="warn">Deeper than expected</Tag>
    </span>
  );
}
