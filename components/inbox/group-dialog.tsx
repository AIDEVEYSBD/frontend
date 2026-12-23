"use client";

import { useEffect, useState } from "react";
import { DrillModal } from "../drill";
import { Button, Chip } from "../kit/primitives";
import { answerItem, isWorkload } from "@/lib/api/approvals-ui";
import type { ScreeningMode } from "@/lib/api/security-ui";
import { approveOff, askedMode } from "@/lib/rule-mode";
import { ModeChoice } from "../apps/rule-mode";
import { dailyLimitOf, dailyLimitProblem, dailyLimitSent } from "@/lib/daily-limit";
import { DailyLimitField } from "./daily-limit";
import { getJson } from "@/lib/api/http";
import { BUNDLE_PATH, bundleOf } from "@/lib/api/onboarding";
import type { BundleRead } from "../onboarding/logic";
import { approveInTurn, inTurn, turnLine, whoMust, type Group, type PartState } from "./groups";
import { kindLabel, type InboxItem } from "./model";
import { Facts } from "./answer-dialog";

/** The workload's latest onboarding bundle (GET /api/onboarding?workload=), or null when it has none or it cannot be read. */
export async function readBundleOf(workload: string): Promise<BundleRead | null> {
  try {
    return bundleOf(await getJson(`${BUNDLE_PATH}?workload=${encodeURIComponent(workload)}`));
  } catch {
    return null;
  }
}

const PART_NAME: Record<string, string> = { workload: "The agent or application", attachment: "The agent", use_case: "Its use case", grant: "The app and its access" };

/**
 * One onboarding's approvals as one: the parts listed in the order they are taken, one Approve that sends each in turn,
 * and where it stopped. A part can still be opened alone (to reject it or ask for changes).
 */
export function GroupApproveDialog({ group, onClose, onAnswered, onOpenPart }: { group: Group; onClose: () => void; onAnswered: () => void; onOpenPart: (i: InboxItem) => void }) {
  const [bundle, setBundle] = useState<BundleRead | null>(null);
  const [states, setStates] = useState<Record<string, PartState>>({});
  const [busy, setBusy] = useState(false);
  const [ran, setRan] = useState(false);
  useEffect(() => {
    if (!group.workload) return;
    let live = true;
    void readBundleOf(group.workload).then((b) => live && setBundle(b));
    return () => {
      live = false;
    };
  }, [group.workload]);
  const [mode, setMode] = useState<ScreeningMode | "">("");
  const parts = inTurn(group.items, bundle);
  // The agent's or application's own part carries the choice of how its rules apply, while this person may still take it.
  const own = parts.find((p) => isWorkload(p) && p.can_answer !== false && states[p.id]?.state !== "approved") ?? null;
  const daily = own ? dailyLimitOf(own.detail.daily_limit) : null;
  const [dailyTyped, setDailyTyped] = useState<string | null>(null);
  const off = own ? approveOff(mode) || (daily?.editable && dailyTyped !== null && dailyLimitProblem(dailyTyped) ? "The daily limit is a number above 0." : "") : "";
  const approve = async () => {
    setBusy(true);
    const next = await approveInTurn(parts, states, bundle, async (i) => {
      const r = await answerItem(i, "approve", isWorkload(i) ? { ...(mode ? { mode } : {}), ...dailyLimitSent(dailyLimitOf(i.detail.daily_limit), dailyTyped) } : {});
      return r.ok ? { ok: true } : { ok: false, message: r.message };
    }, (id, s) => setStates((x) => ({ ...x, [id]: s })));
    setStates(next);
    setBusy(false);
    setRan(true);
    if (parts.some((p) => next[p.id]?.state === "approved")) onAnswered();
  };
  const allDone = parts.every((p) => states[p.id]?.state === "approved" || states[p.id]?.state === "not yours");
  return (
    <DrillModal
      title={`Approve ${group.name}`}
      subtitle={`${parts.length} parts of one onboarding, approved in turn.`}
      size="md"
      onClose={() => !busy && onClose()}
      foot={
        <>
          {off && <span className="mr-auto self-center text-[12px] text-dim">{off}</span>}
          <Button variant="secondary" h={32} disabled={busy} onClick={onClose}>
            {allDone && ran ? "Close" : "Cancel"}
          </Button>
          {!(allDone && ran) && (
            <Button variant={off ? "disabled" : "primary"} h={32} disabled={busy || Boolean(off)} title={off || undefined} onClick={() => void approve()}>
              {busy ? "Approving…" : ran ? "Approve the rest" : "Approve"}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-2 px-[22px] py-4">
        {parts.map((p, n) => {
          const s = states[p.id];
          return (
            <div key={`${p.kind}:${p.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line px-3 py-2" data-part={p.kind}>
              <span className="flex min-w-0 grow basis-[260px] flex-col">
                <span className="text-[13px] font-medium">
                  {n + 1}. {PART_NAME[p.kind] ?? kindLabel(p.kind)}
                </span>
                <span className="text-[12px] text-dim">{p.title}</span>
                {s?.state === "failed" && <span className="text-[12px] text-err">Not approved: {s.message}</span>}
                {(s?.state === "not yours" || (!s && p.can_answer === false)) && <span className="text-[12px] text-warn">{s?.state === "not yours" ? s.who : whoMust(p, bundle)}</span>}
              </span>
              {s?.state === "approved" && <Chip tone="ok">Approved</Chip>}
              {s?.state === "failed" && <Chip tone="err">Stopped here</Chip>}
              {s?.state === "not tried" && <Chip>Not yet</Chip>}
              {s?.state !== "approved" && (
                <Button variant="ghost" h={28} disabled={busy} onClick={() => onOpenPart(p)}>
                  Open
                </Button>
              )}
              {(p.kind === "workload" || p.kind === "attachment" || p.kind === "grant") && s?.state !== "approved" && (
                <div className="basis-full border-t border-line pt-1">
                  <Facts item={p} mode={own?.id === p.id && own.kind === p.kind ? mode : undefined} />
                </div>
              )}
            </div>
          );
        })}
        {own && <ModeChoice app={own.id} value={mode} onChange={setMode} asked={askedMode(own.detail.policy)} />}
        {daily && <DailyLimitField limit={daily} typed={dailyTyped} onTyped={setDailyTyped} disabled={busy} />}
        {ran && <p role="status" className="m-0 text-[12.5px] text-dim">{turnLine(parts, states)}</p>}
      </div>
    </DrillModal>
  );
}
