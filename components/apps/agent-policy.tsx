"use client";

import { BlockAsk } from "./unblock";
import { DailyLimitBlock } from "./daily-limit";
import { RunLimitLine } from "./run-limit-line";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Mono, useGate } from "../ui";
import { Chip } from "../kit/primitives";
import { ReviewRows } from "../pick/wizard";
import { Failure } from "../pending";
import { AgentPolicyEditor } from "../attached-agents";
import { AgentHold } from "./hold";
import { RetireDialog } from "./retire";
import { approveAttached, listAttached } from "@/lib/api/l2";
import { toolChangesIn } from "@/lib/tool-changes";
import { listScreeningControls, screeningOf, type ScreeningControls } from "@/lib/api/connections";
import { MODE_LABEL, MODE_SAYS, modeOf, type ScreeningMode } from "@/lib/api/security-ui";
import { modeName, ruleModeOf } from "@/lib/rule-mode";
import { ApproveDialog } from "./rule-mode";
import { detectorsOf, effectiveFlags, flaggedSummary } from "@/lib/screening-detectors";
import { dailyLimitOf, dailyLimitWords, setElsewhere } from "@/lib/daily-limit";
import { LIMIT_KEY, unsetWords, type AppLimits } from "@/lib/limits-page";
import { useAppLimits } from "../limits/app-edit";
import { WaitingLimits } from "../limits/waiting";
import { LIMITS, gateLine, limitWords, modelWords } from "@/lib/agent-policy-view";
import type { AttachedRow } from "@/lib/attached";
import { useMayApprove } from "@/lib/may-answer";
import { waits } from "@/components/inbox/waiting";
import { setBlock } from "@/lib/waiting";

/**
 * One attached agent's policy, on its record's Policy and prompts tab: a short read of what it may do (gate, tools,
 * screening, models, limits), Edit policy opening the editor (attached-agents.tsx AgentPolicyEditor), and its lifecycle:
 * Approve while it waits, Pause, Drain and Kill (hold.tsx), Block and Retire. The fleet's table is not drawn here.
 */

/** The agent's screening mode as its row states it (the service resolves it, guard/modes.py `mode_of`); null: not stated. */
export function modeOfRow(a: AttachedRow): ScreeningMode | null {
  return modeOf((a as AttachedRow & { screening_mode?: unknown }).screening_mode);
}

/** What a gate watches, for an agent whose gate only flags. */
const GATE_FLAGS: Record<string, string> = { read: "Every tool call", write: "Write, risky and destructive calls", risky: "Risky and destructive calls", destructive: "Destructive calls" };

/** The read view's rows, from the agent and the screening controls (null while read, with `controlsError` when they failed). */
export function policyRows(a: AttachedRow, controls: ScreeningControls | null, controlsError: string, /** Its limits as they stand, defaults included; null when they are not read. */ now: AppLimits | null = null): [string, React.ReactNode][] {
  const mode = modeOfRow(a);
  const daily = dailyLimitOf((a as AttachedRow & { daily_limit?: unknown }).daily_limit);
  const rule = ruleModeOf(a);
  const flags = effectiveFlags(screeningOf((a as AttachedRow & { screening?: unknown }).screening), a.injection === "flag" ? "flag" : "block");
  const detectors = detectorsOf((controls?.controls ?? []).filter((c) => c.softenable));
  const { all, some } = flaggedSummary(detectors, flags);
  const flagged =
    mode === "monitor" ? (
      "Every detector"
    ) : rule && !rule.mode && a.approval?.state !== "approved" ? (
      "Depends on what the approver chooses"
    ) : !mode && a.screening_off ? (
      "Every detector"
    ) : controlsError ? (
      <Failure inline what="The detectors could not be read" message={controlsError} />
    ) : !controls ? (
      <span className="text-faint">Reading the detectors…</span>
    ) : !all.length && !some.length ? (
      "None: every detector blocks"
    ) : (
      <span className="flex flex-col gap-0.5">
        {all.length > 0 && <span>{all.join(", ")}</span>}
        {some.length > 0 && <span>At some places only: {some.join(", ")}</span>}
      </span>
    );
  return [
    ["Gate", rule?.mode === "monitor" && a.gate_at ? `${GATE_FLAGS[a.gate_at] ?? "Its gate"}: flagged, not held` : gateLine(a.gate_at)],
    ["Tools granted", a.grants.length ? <Mono className="text-[12px]">{a.grants.join(", ")}</Mono> : "None"],
    [
      "Content and risk rules",
      rule && !rule.mode ? (
        rule.line || "Not chosen yet"
      ) : mode ? (
        `${MODE_LABEL[mode]}: ${MODE_SAYS[mode]}`
      ) : a.screening_off ? (
        <span className="text-err">Monitor and alert, by the older setting screening_off: screened and recorded, nothing refused but a child-safety match</span>
      ) : (
        "Enforce (this service states no mode)"
      ),
    ],
    ["Flags instead of blocking", flagged],
    ["Default model", modelWords(a.model ?? "", null)],
    ["Models it may name", (a.models ?? []).length ? (a.models ?? []).join(", ") : "Any offered"],
    ["If a model fails", (a.fallbacks ?? []).length ? (a.fallbacks ?? []).map((f, i) => `${i + 1}. ${f}`).join("  ") : "Nothing else is tried"],
    ["Limits", a.limits_unread ? <span key="limits" className="text-err">Can&apos;t be read, so its calls are refused. Set them again under Edit policy.</span> : LIMITS.filter(({ name }) => name !== "cost_per_day_usd" || !setElsewhere(daily)).map(({ name, label }) => `${label}: ${name === "cost_per_day_usd" && daily?.default ? dailyLimitWords(daily) : a.limits?.[name] ? limitWords(name, a.limits[name]) : unsetWords(now, LIMIT_KEY[name])}`).join(" · ")],
  ];
}

export function AgentPolicy({ id, name, retired, onChanged, onBlocked }: { id: string; name: string; retired: boolean; onChanged: () => void; /** It was blocked or unblocked: the record says so above the tabs, from the list, which is read again now. */ onBlocked: () => void }) {
  const gate = useGate("configure");
  const [agent, setAgent] = useState<{ row: AttachedRow | null; error: string; read: boolean; store: string }>({ row: null, error: "", read: false, store: "" });
  const [controls, setControls] = useState<{ list: ScreeningControls | null; error: string }>({ list: null, error: "" });
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState<"approve" | "block" | "retire" | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(
    () =>
      listAttached().then(
        (d) => setAgent({ row: (d.agents as AttachedRow[]).find((a) => a.id === id) ?? null, error: "", read: true, store: d.store }),
        (e: Error) => setAgent({ row: null, error: e.message, read: true, store: "" }),
      ),
    [id],
  );
  useEffect(() => {
    void load();
    let live = true;
    listScreeningControls().then(
      (list) => live && setControls({ list, error: "" }),
      (e: Error) => live && setControls({ list: null, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [load]);
  const { app: limits, reload: reloadLimits } = useAppLimits(id);
  /** A change made here: read the agent again, and tell the list around the record. */
  const changed = useCallback(async () => {
    await load();
    reloadLimits();
    onChanged();
  }, [load, reloadLimits, onChanged]);

  const a = agent.row;
  const barredFrom = useMayApprove("workload", Boolean(a) && !retired && a?.approval?.state !== "approved", a);
  const rows = useMemo(() => (a ? policyRows(a, controls.list, controls.error, limits) : []), [a, controls, limits]);
  if (!agent.read) return <p className="m-0 text-[12.5px] text-faint">Reading its policy…</p>;
  if (agent.error) return <Failure what="Its policy could not be read" message={agent.error} />;
  if (!a && agent.store === "db unreachable") return <p className="m-0 text-[12.5px] text-err">Its policy could not be read: the attached-agents database is unreachable.</p>;
  if (!a) return <p className="m-0 text-[12.5px] text-err">The attached-agents register has no agent {id}, so its policy cannot be shown.</p>;

  const awaiting = a.approval?.state !== "approved";
  const daily = dailyLimitOf((a as AttachedRow & { daily_limit?: unknown }).daily_limit);
  const barred = barredFrom(a.id);
  const rule = ruleModeOf(a);
  const approve = async (mode: ScreeningMode) => {
    setSaid(null);
    await approveAttached(a.id, a.policy_digest ?? a.approval?.digest ?? "", mode, dailyLimitOf((a as AttachedRow & { daily_limit?: unknown }).daily_limit)?.amount_usd, toolChangesIn(a));
    setSaid({ tone: "ok", text: "Approved: its key works from now." });
    await changed();
  };
  const block = async (reason: string) => {
    setBusy(true);
    setSaid(null);
    try {
      const waiting = waits(await setBlock("agent", a.id, !a.blocked, reason));
      setSaid(waiting ? { tone: "ok", text: "Unblocking waits for a second person. It stays blocked until then." } : { tone: "ok", text: a.blocked ? "Unblocked: its key works again." : "Blocked: every door refuses it." });
      setAsking(null);
      await load();
      onBlocked();
    } catch (e) {
      setSaid({ tone: "err", text: `${a.blocked ? "Not unblocked" : "Not blocked"}: ${(e as Error).message}` });
      setAsking(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5" data-section="agent-policy">
      <section className="flex flex-col gap-3">
        <span className="flex flex-wrap items-center gap-2">
          <h3 className="m-0 grow text-[13px] font-semibold">Its policy</h3>
          {a.blocked ? <Chip tone="err">Blocked</Chip> : awaiting ? <Chip tone="warn">Waiting for approval</Chip> : <Chip tone={rule && rule.mode !== "enforce" ? "neutral" : "ok"}>{rule ? modeName(rule.mode) : "Approved"}</Chip>}
          {awaiting && !retired && (
            <Button size="sm" variant="solid" tone="ok" permission="configure" disabled={Boolean(barred)} title={barred || undefined} onClick={() => setAsking("approve")}>
              Approve
            </Button>
          )}
          {!retired && (
            <Button size="sm" variant="solid" tone="ink" permission="configure" onClick={() => setEditing(true)}>
              Edit policy
            </Button>
          )}
        </span>
        {awaiting && !retired && <p className="m-0 text-[12px] text-dim">{barred || "Its key is refused until it is approved as it stands."}</p>}
        {gate.off && !retired && <p className="m-0 text-[12px] text-dim">{gate.why}</p>}
        <section className="rounded-md border border-line bg-surface px-4 py-3">
          <ReviewRows rows={setElsewhere(daily) ? [...rows, ["Dollars a day", <RunLimitLine key="day" daily={daily} onChanged={() => void changed()} />]] : rows} />
          <WaitingLimits app={limits} />
        </section>
      </section>
      {!retired && <DailyLimitBlock id={a.id} name={name} version={a} onEdit={gate.off ? undefined : () => setEditing(true)} onChanged={() => void changed()} />}
      {!retired && <AgentHold id={a.id} name={name} />}
      <section className="flex flex-col gap-2" data-section="block-retire">
        <h3 className="m-0 text-[13px] font-semibold">Block and retire</h3>
        <p className="m-0 text-[12.5px] text-dim">
          {retired ? "Retired: its key is refused for good." : a.blocked ? "Blocked: every door refuses its key until it is unblocked." : "Block refuses its key at once; Retire ends it for good."}
        </p>
        {!retired && (
          <span className="flex flex-wrap gap-2">
            <Button size="sm" variant="solid" tone={a.blocked ? "neutral" : "warn"} permission="configure" disabled={busy} onClick={() => setAsking("block")}>
              {a.blocked ? "Unblock" : "Block"}
            </Button>
            <Button size="sm" variant="solid" tone="err" permission="configure" onClick={() => setAsking("retire")}>
              Retire
            </Button>
          </span>
        )}
      </section>
      {said && (
        <p className={`m-0 text-[12.5px] ${said.tone === "err" ? "text-err" : "text-ok"}`} role={said.tone === "err" ? "alert" : "status"}>
          {said.text}
        </p>
      )}
      {editing && (
        <AgentPolicyEditor
          agent={a}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            await changed();
          }}
        />
      )}
      {asking === "approve" && <ApproveDialog app={id} name={name} asked={rule?.mode ?? null} changes={toolChangesIn(a)} line="Approved exactly as its policy stands now; its key works from then." onApprove={approve} onClose={() => setAsking(null)} />}
      {asking === "block" && <BlockAsk name={name} blocked={Boolean(a.blocked)} busy={busy} onGo={(reason) => void block(reason)} onClose={() => setAsking(null)} />}
      {asking === "retire" && (
        <RetireDialog
          id={a.id}
          name={name}
          kind="agent"
          onClose={() => setAsking(null)}
          onDone={() => {
            setAsking(null);
            void changed();
          }}
        />
      )}
    </div>
  );
}
