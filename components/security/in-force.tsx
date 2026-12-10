"use client";

import { useState } from "react";
import { CONTROLS } from "@/lib/guardrails";
import { enforcementOf, inForceGroups, useControls, type ControlStatus, type ControlsRead, type InForceGroup } from "@/lib/controls-status";
import { Button, Mono, Status, Tag } from "../ui";
import { DrillModal } from "../drill";
import { AnswerFailure } from "../pending";
import { LIST_POLL_MS, SecurityHeader, SecurityPage, usePoll } from "./area";

/**
 * Which controls this deployment enforces now, read only from the service (GET /api/controls): a control is shown as
 * enforced only when the service says `enforced`, which it says only when its state proves it on every surface in use.
 * Partly, not enforced, unknown and not reported are each their own group, never folded into a green figure. A
 * control opens the facts the service judged it on. Read when the page opens (never from an earlier page's answer),
 * every 30 seconds while the tab is visible, and on Refresh.
 */

export function InForce() {
  const [tick, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);
  const read = useControls(tick);
  // A service that answers "not built" is not asked again on the clock; Refresh still asks.
  usePoll(read?.state === "pending" ? 0 : LIST_POLL_MS, refresh);
  const [open, setOpen] = useState<string | null>(null);
  const ok = read?.state === "ok" ? read : null;
  const groups = ok ? inForceGroups(ok.byId, CONTROLS.map((c) => c.id)) : null;
  const titleOf = (id: string) => (read?.state === "ok" ? read.byId.get(id)?.title : "") || CONTROLS.find((c) => c.id === id)?.title || "";

  return (
    <SecurityPage>
      <SecurityHeader
        page="enforcement"
        actions={
          <Button size="sm" variant="solid" tone="neutral" onClick={refresh}>
            Refresh
          </Button>
        }
      >
        Read from the service&apos;s own state on opening and every 30 seconds; never assumed.
      </SecurityHeader>
      {!read && <p className="text-[12px] text-faint">Reading the controls…</p>}
      {read && read.state !== "ok" && <AnswerFailure answer={read} compact={false} what="Whether each control is enforced could not be read" />}
      {ok && groups && (
        <>
          <section className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line elev-1 sm:grid-cols-5" aria-label="Summary">
            {groups.map((g) => (
              <div key={g.id} className="flex flex-col gap-0.5 bg-surface px-4 py-3">
                <span className="tnum text-[22px] leading-none font-semibold tracking-[-0.02em]">{g.ids.length}</span>
                <span className="text-[11px] text-faint">{g.label}</span>
              </div>
            ))}
          </section>
          {groups
            .filter((g) => g.ids.length > 0)
            .map((g) => (
              <Group key={g.id} g={g} read={ok} titleOf={titleOf} onOpen={setOpen} />
            ))}
        </>
      )}
      {open && read?.state === "ok" && <FactsModal id={open} title={titleOf(open)} st={read.byId.get(open) ?? null} read={read} onClose={() => setOpen(null)} />}
    </SecurityPage>
  );
}

function Group({ g, read, titleOf, onOpen }: { g: InForceGroup; read: ControlsRead; titleOf: (id: string) => string; onOpen: (id: string) => void }) {
  return (
    <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-label={g.label}>
      <div className="flex flex-wrap items-baseline gap-2 border-b border-line px-4 py-2.5">
        <Status tone={g.tone}>{g.label}</Status>
        <span className="tnum text-[11.5px] text-faint">{g.ids.length}</span>
      </div>
      <ul className="flex flex-col">
        {g.ids.map((id) => {
          const e = enforcementOf(read, id);
          return (
            <li key={id} className="border-b border-line last:border-0">
              <button type="button" onClick={() => onOpen(id)} aria-haspopup="dialog" className="focusable flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2 text-left hover:bg-raise/50">
                <Mono className="w-[86px] shrink-0 text-[11px] text-faint">{id}</Mono>
                <span className="min-w-0 grow basis-[240px] text-[12.5px] font-medium text-fg">{titleOf(id) || id}</span>
                <span className="min-w-0 basis-full truncate pl-[98px] text-[11px] text-faint max-sm:pl-0" title={e?.why}>{e?.why}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function FactsModal({ id, title, st, read, onClose }: { id: string; title: string; st: ControlStatus | null; read: ControlsRead; onClose: () => void }) {
  const e = enforcementOf(read, id);
  return (
    <DrillModal title={`${id} · ${title || id}`} subtitle={e?.why ? <span className="line-clamp-1" title={e.why}>{e.why}</span> : undefined} href={`/guardrails?control=${encodeURIComponent(id)}`} size="lg" onClose={onClose} actions={e && <Tag tone={e.tone}>{e.label}</Tag>}>
      {!st && <p className="px-4 py-4 text-[12px] text-dim">The service&apos;s answer does not list this control, so nothing is said about whether it is enforced.</p>}
      {st && st.facts.length === 0 && <p className="px-4 py-4 text-[12px] text-dim">The answer lists no facts for it.</p>}
      {st && st.facts.length > 0 && (
        <ul className="flex flex-col">
          {st.facts.map((f, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line px-4 py-2 last:border-0">
              {f.unused ? (
                <Status tone="neutral">not judged: no workload on this path</Status>
              ) : (
                <Status tone={f.holds === true ? "ok" : f.holds === false ? "err" : "warn"}>{f.holds === true ? "holds" : f.holds === false ? "does not hold" : "not known"}</Status>
              )}
              <span className="min-w-0 grow basis-[260px] text-[12px] text-fg">{f.fact}</span>
              {f.path && <Mono className="text-[10.5px] text-faint">{f.path}</Mono>}
              {f.said && <span className="basis-full text-[11px] text-dim">{f.said}</span>}
            </li>
          ))}
        </ul>
      )}
    </DrillModal>
  );
}
