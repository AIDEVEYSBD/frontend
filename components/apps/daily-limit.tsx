"use client";

import { useEffect, useId, useRef, useState } from "react";
import { limitsOf, type LimitView } from "@/lib/api/security-ui";
import { getJson, sendJson } from "@/lib/api/shell";
import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { amountWords, inForce, leftWords, limitName, raisersWords, spendingOf, spendingPath, type OwnLimit, type Spending } from "@/lib/spending";
import { useWaits } from "@/lib/use-waits";
import { stamp, stampUp } from "@/lib/when";
import { waits } from "@/components/inbox/waiting";
import { useResource } from "@/components/shell/resource";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { Bar, Bone, Button, Chip } from "../kit/primitives";
import { LimitEditModal } from "../security/limits";

/**
 * The limits an app has of its own, on its Policy and prompts tab: each with what it used and what is left, which is the
 * lowest and which the closest, and, once one is reached, when there is room again and who can raise it. "Start counting
 * again from now" restarts the count of its money limits only; what it cost stays on Costs. Changing a limit stays where
 * it was: Edit policy (`onEdit`), or the limit's own editor.
 */
export function DailyLimitBlock({ id, name, version, onEdit, onChanged }: { id: string; name: string; /** Another value reads the figures again (the policy was saved). */ version?: unknown; /** Opens Edit policy, where the person is on that page. */ onEdit?: () => void; onChanged?: () => void }) {
  const r = useResource<Spending>(spendingPath(id), spendingOf);
  const section = useRef<HTMLElement>(null);
  const [asking, setAsking] = useState(false);
  const { reload } = r;
  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    reload();
  }, [version, reload]);
  useEffect(() => {
    // The tab is drawn after the address is read, so the browser has already looked for #daily-limit and not found it.
    if (typeof location !== "undefined" && location.hash === "#daily-limit") section.current?.scrollIntoView?.({ block: "start" });
  }, []);
  const changed = () => {
    reload();
    onChanged?.();
  };
  return (
    <section ref={section} id="daily-limit" className="flex scroll-mt-20 flex-col gap-3" aria-labelledby="daily-limit-title">
      <span className="flex flex-wrap items-center gap-2">
        <h3 id="daily-limit-title" className="m-0 grow text-[13px] font-semibold">Daily limit</h3>
        {r.data?.may_restart && !r.stale && r.data.limits.some((l) => l.restartable) && (
          <Button h={30} onClick={() => setAsking(true)}>
            Start counting again from now
          </Button>
        )}
      </span>
      {r.error && (
        <p role="alert" className="m-0 flex flex-wrap items-center gap-2 text-[12.5px] text-err">
          <span className="min-w-0 [overflow-wrap:anywhere]">Its limits could not be read: {r.error.text}</span>
          <Button h={28} onClick={reload}>
            Try again
          </Button>
        </p>
      )}
      {r.data ? <SpendingView s={r.data} onEdit={onEdit} onChanged={changed} /> : !r.error && <Reading />}
      {asking && r.data && <RestartDialog id={id} name={name} s={r.data} onClose={() => setAsking(false)} onAgain={reload} onDone={changed} />}
    </section>
  );
}

function Reading() {
  return (
    <div role="status" aria-label="Reading its limits" className="flex flex-col gap-3 rounded-md border border-line bg-surface px-4 py-3">
      <Bone h={14} width="40%" />
      <Bone h={4} />
      <Bone h={12} width="60%" />
    </div>
  );
}

/** The figures, from an answer already read. */
export function SpendingView({ s, onEdit, onChanged }: { s: Spending; onEdit?: () => void; onChanged?: () => void }) {
  return (
    <div className="flex flex-col rounded-md border border-line bg-surface">
      {s.unread && <p role="alert" className="m-0 border-b border-line px-4 py-3 text-[12.5px] text-err last:border-b-0">Its own limits can&apos;t be read, so its calls are refused. A platform admin must set them again.</p>}
      {s.limits.length === 0 && !s.unread && <p className="m-0 px-4 py-3 text-[12.5px] text-dim">This app has no limit of its own.</p>}
      {s.limits.map((l) => (
        <LimitRow key={l.key} l={l} alone={s.limits.length === 1} raisers={s.raisers} onEdit={onEdit} onChanged={onChanged} />
      ))}
      {s.counting_since && (
        <p className="m-0 border-t border-line px-4 py-2.5 text-[12px] text-dim" data-counting-since={s.counting_since}>
          {countingSince(s)}
        </p>
      )}
    </div>
  );
}

/** "Counting since 23 Dec 2026, 12:10 IST (by Ada, $310 used then)". */
export function countingSince(s: Pick<Spending, "counting_since" | "restarted_by" | "restarted_used_usd">): string {
  const then = [s.restarted_by && `by ${s.restarted_by}`, s.restarted_used_usd !== null && `${amountWords("cost_usd", s.restarted_used_usd)} used then`].filter(Boolean).join(", ");
  return `Counting dollars since ${stamp(s.counting_since)}${then ? ` (${then})` : ""}`;
}

function LimitRow({ l, alone, raisers, onEdit, onChanged }: { l: OwnLimit; alone: boolean; raisers: string[]; onEdit?: () => void; onChanged?: () => void }) {
  const limit = inForce(l);
  const perRun = l.per === "run" && l.used === null;
  return (
    <div className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-b-0" data-own-limit={l.key} data-reached={l.reached ? "" : undefined}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="text-[13px] font-medium">{limitName(l)}</span>
        {l.reached && <Chip tone="err">Reached</Chip>}
        {!alone && l.lowest && <Chip>Lowest</Chip>}
        {!alone && l.closest && <Chip tone={l.reached ? "neutral" : "warn"}>Closest</Chip>}
        <span className="grow" />
        <span className="tnum text-[13px]">
          {perRun || l.hidden ? "At most" : l.used === null ? "Use not known of" : `${amountWords(l.metric, l.used)} used of`} {amountWords(l.metric, limit)}
        </span>
      </div>
      {l.used !== null && <Bar value={limit > 0 ? l.used / limit : 1} color={l.reached ? "var(--ar-err)" : undefined} />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-dim">
        <span className="tnum">{perRun ? "Counted for each run on its own" : leftWords(l)}</span>
        {l.raised_to !== null && <span>Raised for now from {amountWords(l.metric, l.amount)}</span>}
        {l.uncounted !== false && l.uncounted !== 0 && (
          <span>{l.uncounted === true ? "Some calls have no price and are not counted" : `${l.uncounted.toLocaleString("en-GB")} call${l.uncounted === 1 ? " has" : "s have"} no price and ${l.uncounted === 1 ? "is" : "are"} not counted`}</span>
        )}
        <span className="grow" />
        <SetIn l={l} onEdit={onEdit} onChanged={onChanged} />
      </div>
      {l.reached && (
        <p className="m-0 text-[12.5px] text-err" role="status">
          {l.room_at ? `Room again ${stampUp(l.room_at)}.` : l.per === "minute" ? "Room again within a minute." : "When there is room again is not known."} {raisersWords(raisers)}
        </p>
      )}
    </div>
  );
}

/** Where the limit is set, and the way to change it there. */
function SetIn({ l, onEdit, onChanged }: { l: OwnLimit; onEdit?: () => void; onChanged?: () => void }) {
  const [open, setOpen] = useState<LimitView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (l.set_in === "rates") return <span>One number for every app, set by a person</span>;
  if (l.set_in === "deployment") return <span>Set where Saros is deployed</span>;
  if (l.set_in === "guardian") return <span>One number for every run Guardian watches</span>;
  if (l.set_in === "tool_budgets") return <span>Set as a tool limit</span>;
  if (l.set_in !== "run_limits" && l.set_in !== "default")
    return (
      <span className="flex items-center gap-2">
        Set in its policy
        {onEdit && (
          <Button h={26} onClick={onEdit}>
            Edit policy
          </Button>
        )}
      </span>
    );
  const edit = async () => {
    setBusy(true);
    setError("");
    try {
      const found = limitsOf(await getJson<unknown>("/api/limits"))?.items.find((x) => x.id === l.limit_id);
      if (!found) throw new Error("it is not among the limits you can see.");
      setOpen(found);
    } catch (e) {
      setError(`The limit could not be opened: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="flex flex-wrap items-center gap-2">
      {l.set_in === "default" ? "Saros fills it in for every app" : "Set under Run limits"}
      {l.limit_id && (
        <Button h={26} disabled={busy} onClick={() => void edit()}>
          {busy ? "Opening…" : "Open it"}
        </Button>
      )}
      {error && (
        <span role="alert" className="text-err">
          {error}
        </span>
      )}
      {open && (
        <LimitEditModal
          limit={open}
          onClose={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            onChanged?.();
          }}
        />
      )}
    </span>
  );
}

/** Restart the count: 200 is in force at once, 202 waits for a second person and changes nothing yet (`waits` says so). */
export async function restartCount(id: string, reason: string): Promise<"done" | "waiting"> {
  const answer = await sendJson<unknown>("POST", `/api/workloads/${encodeURIComponent(id)}/spending/restart`, reason.trim() ? { reason: reason.trim() } : {});
  if (waits(answer)) return "waiting";
  if (!answer || typeof answer !== "object" || !("spending" in answer)) throw new Error("the service did not say whether the count restarted.");
  return "done";
}

export function RestartDialog({ id, name, s, onClose, onAgain, onDone }: { id: string; name: string; s: Spending; onClose: () => void; /** Read the figures again, the dialog still open. */ onAgain: () => void; onDone: () => void }) {
  const second = useWaits("loosen");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async (reason: string) => {
    setBusy(true);
    setError("");
    try {
      await restartCount(id, reason);
      onClose();
      onDone();
    } catch (e) {
      // The dialog stays, with the service's own sentence; the figures behind it are read again.
      setError((e as Error).message);
      setBusy(false);
      onAgain();
    }
  };
  return <RestartAsk name={name} limits={s.limits} second={second} busy={busy} error={error} onGo={(reason) => void go(reason)} onClose={() => !busy && onClose()} />;
}

/** The question itself. `second`: whether a second person has to approve it; null while that is not known. */
export function RestartAsk({ name, limits, second, busy, error, onGo, onClose }: { name: string; limits: OwnLimit[]; second: boolean | null; busy: boolean; error: string; onGo: (reason: string) => void; onClose: () => void }) {
  const ids = useId();
  const [reason, setReason] = useState("");
  return (
    <Dialog onClose={onClose} labelledBy={`${ids}t`} width={480}>
      <DialogHead id={`${ids}t`} title={`Start counting again for ${name}?`} sub={`Only its dollars count from zero${second ? ", once it is approved" : ""}. Costs still shows everything it spent.`} />
      <div className="flex flex-col gap-3 px-[22px] pt-4 text-[12.5px]">
        <dl className="m-0 flex flex-col gap-1.5" aria-label="Used now">
          {limits
            .filter((l) => l.restartable)
            .map((l) => (
              <div key={l.key} className="flex flex-wrap justify-between gap-x-4">
                <dt className="text-dim">{limitName(l)}</dt>
                <dd className="tnum m-0">
                  {l.hidden ? RUNS_HIDDEN : l.used === null ? "Use not known" : `${amountWords(l.metric, l.used)} used now`} of {amountWords(l.metric, inForce(l))}
                </dd>
              </div>
            ))}
        </dl>
        <label htmlFor={`${ids}r`} className="flex flex-col gap-1.5">
          <span className="font-medium">Reason (optional)</span>
          <input id={`${ids}r`} className="ar-input" style={{ height: 36 }} value={reason} maxLength={500} disabled={busy} onChange={(e) => setReason(e.target.value)} />
        </label>
        {error && (
          <p role="alert" className="m-0 text-err">
            The count was not restarted: {error}
          </p>
        )}
      </div>
      <DialogFoot>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => onGo(reason)}>
          {busy ? "Sending…" : second ? "Ask a second person" : "Start counting again"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}
