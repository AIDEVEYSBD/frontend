"use client";

import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { BlockAsk } from "./apps/unblock";
import { DailyLimitBlock } from "./apps/daily-limit";
import { RunLimitLine } from "./apps/run-limit-line";
import { EditAppLimit, useAppLimits } from "./limits/app-edit";
import { WaitingLimits } from "./limits/waiting";
import { unreadApp, unsetWords, type AppLimits } from "@/lib/limits-page";
import { useSession } from "@/lib/use-session";
import { ShellPageHeader } from "@/components/shell/header";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Failure } from "./pending";
import {
  CLASS_LABEL,
  applicationMetrics,
  autonomyLabel,
  getApplication,
  getConversation,
  listConversations,
  outcomeWords,
  patchApplication,
  type AnswerMode,
  type Application,
  type ApplicationMetrics,
  type Conversation,
  type ConversationRow,
  type Turn,
} from "@/lib/api/l4";
import { fmtMs } from "@/lib/run-fold";
import { useAgentLinks } from "@/lib/use-agent-links";
import { WindowPick, winMs, type Win } from "./window-pick";
import { Button, Mono, Status, Tag, useGate } from "./ui";
import { CAT, Donut, RankBar } from "./charts";
import { DrillModal, DrillTable } from "./drill";
import { ControlRef, resolveControl } from "./control-ref";
import { AppToolPolicy } from "./apps/app-tool-policy";
import { RetireDialog } from "./apps/retire";
import { Skeleton } from "./loaders";
import { usePageFacts } from "./assistant";
import { SystemPromptPanel } from "./system-prompts";
import { dailyLimitOf, dailyLimitWords, setElsewhere, type DailyLimit } from "@/lib/daily-limit";
import { ANSWERS_HINT, ANSWER_OPTIONS, costLine, money, policyLine } from "./applications-parts";
import { ReviewRows } from "./pick/wizard";
import { Pick } from "./select";
import { ScreeningDown } from "./screening-state";
import { waits } from "@/components/inbox/waiting";
import { setBlock } from "@/lib/waiting";

/**
 * One registered application's dashboard.
 *
 * Every figure is read from the completions the gateway journalled for it,
 * through its metrics address, over the page window; every figure opens the
 * conversations behind it, and every conversation replays turn by turn with
 * the screening and refusals it met. A cost is the sum over the calls whose
 * model had a price set; calls with none are counted apart, never as $0.
 * Blocking the application makes the gateway refuse every call until it is
 * lifted; removing it revokes its key and keeps its records.
 */

const ms = (v: number | null) => (v === null ? "none answered" : fmtMs(v));
const when = (iso: string) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "unknown");
const tokens = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(0)}k` : String(n));

type Drill =
  | { kind: "kpi"; which: "volume" | "cost" | "p50" | "p95" | "refusals" | "screened" }
  | { kind: "control"; control: string }
  | { kind: "reason"; reason: string }
  | { kind: "model"; model: string };

const ROLE_LABEL: Record<Turn["role"], string> = { user: "user", assistant: "answer", system: "system" };
const ROLE_TONE: Record<Turn["role"], string> = { user: "text-dim", assistant: "text-run", system: "text-ghost" };

const controlLabel = (key: string) => {
  const c = resolveControl(key);
  return c ? `${c.id} ${c.title}` : key;
};

/**
 * `inRecord`: drawn inside its record on Apps and agents, which carries the name and the way back. "activity" is the
 * Overview tab (status, figures, screened hits, model mix, conversations, Try it, Block, Retire); "policy" is the Policy
 * and prompts tab (the model policy, the answer mode and the system prompt's versions), which reads no figures.
 */
export function ApplicationDashboard({ id, given, inRecord, onChanged, onBlocked = onChanged }: { id: string; /** For tests: the application as already read. */ given?: Application; inRecord?: "activity" | "policy"; /** A change the record's list should read again (block, remove). */ onChanged?: () => void; /** It was blocked or unblocked; `onChanged` when not given. */ onBlocked?: () => void }) {
  const agentLink = useAgentLinks()(id);
  const [now] = useState(() => Date.now());
  const [app, setApp] = useState<Application | null | undefined>(given);
  const [error, setError] = useState("");
  const [win, setWin] = useState<Win>("7d");
  // Loaded figures carry the window they were cut over, so a change of window reads as "loading" without a reset inside the effect.
  const [metricsFor, setMetricsFor] = useState<{ win: Win; metrics: ApplicationMetrics } | null>(null);
  const [allConvs, setAllConvs] = useState<ConversationRow[] | null>(null);
  /** Why the conversations were not read: the table says so, never "no conversation was active". */
  const [convError, setConvError] = useState("");
  const metrics = metricsFor?.win === win ? metricsFor.metrics : null;
  const [drill, setDrill] = useState<Drill | null>(null);
  const [open, setOpen] = useState<Conversation | null>(null);
  const [opening, setOpening] = useState("");
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);

  const loadApp = useCallback(() => {
    getApplication(id)
      .then(setApp)
      .catch((e: Error) => {
        setApp(null);
        setError(e.message);
      });
  }, [id]);
  useEffect(() => {
    loadApp();
  }, [loadApp]);

  const registered = app?.source === "application";
  const figures = registered && inRecord !== "policy";

  useEffect(() => {
    if (!figures) return;
    let stop = false;
    applicationMetrics(id, win)
      .then((m) => !stop && setMetricsFor({ win, metrics: m }))
      .catch((e: Error) => !stop && setError(e.message));
    return () => {
      stop = true;
    };
  }, [id, win, figures]);

  useEffect(() => {
    if (!figures) return;
    let stop = false;
    listConversations(id)
      .then((c) => {
        if (stop) return;
        setAllConvs(c);
        setConvError("");
      })
      .catch((e: Error) => {
        if (stop) return;
        setAllConvs(null);
        setConvError(e.message);
        setError(e.message);
      });
    return () => {
      stop = true;
    };
  }, [id, figures]);

  // The conversations address lists every conversation; the page window cuts the list by last activity.
  const convs = useMemo(() => (allConvs ? allConvs.filter((c) => win === "all" || now - new Date(c.last || c.started).getTime() <= winMs(win)) : null), [allConvs, win, now]);

  const openConversation = async (cid: string) => {
    setOpening(cid);
    try {
      setOpen(await getConversation(id, cid));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOpening("");
    }
  };

  const [unblocking, setUnblocking] = useState(false);
  const toggleBlock = async (reason: string) => {
    if (!app) return;
    setBusy(true);
    try {
      if (!waits(await setBlock("application", app.id, !app.blocked, reason))) setApp(await getApplication(app.id));
      onBlocked?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };


  const screened = useMemo(() => Object.entries(metrics?.screened ?? {}).sort((a, b) => b[1] - a[1]), [metrics]);
  const screenedTotal = screened.reduce((s, [, n]) => s + n, 0);
  const reasons = useMemo(() => Object.entries(metrics?.refusals_by_reason ?? {}).sort((a, b) => b[1] - a[1]), [metrics]);
  const models = useMemo(() => (metrics?.models ?? []).slice().sort((a, b) => b.completions - a.completions), [metrics]);

  usePageFacts({
    application: app ? { id: app.id, name: app.name, class: app.class, autonomy: app.autonomy, owner: app.owner, blocked: app.blocked, removed: app.removed_at, policy: registered ? app.policy : null } : app === null ? "not found" : "loading",
    window: win,
    metrics: metrics?.runsHidden ? RUNS_HIDDEN : metrics
      ? { completions: metrics.completions, answered: metrics.answered, conversations: metrics.conversations, principals: metrics.principals, cost: metrics.cost, unpriced: metrics.unpriced, latency: metrics.latency, refusals: metrics.refusals, screened: metrics.screened }
      : registered ? "loading" : "not a registered application",
    conversations: convs ? convs.length : "loading",
  });

  /* The records behind a figure: the conversations, cut and ordered for the question asked. */
  const drillRows = useMemo((): { title: string; subtitle: string; rows: ConversationRow[] } => {
    const all = convs ?? [];
    if (!drill) return { title: "", subtitle: "", rows: [] };
    if (drill.kind === "kpi") {
      switch (drill.which) {
        case "volume":
          return { title: "Conversations", subtitle: `${metrics?.completions ?? 0} calls over ${win} from ${metrics?.principals ?? 0} principals.`, rows: all };
        case "cost":
          return { title: "Cost by conversation", subtitle: `Highest first${metrics?.unpriced ? ` · ${metrics.unpriced} with no price set` : ""}.`, rows: [...all].sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1)) };
        case "p50":
        case "p95":
          return { title: "Latency", subtitle: `p50 ${ms(metrics?.latency.p50 ?? null)}, p95 ${ms(metrics?.latency.p95 ?? null)} over answered calls.`, rows: all };
        case "refusals":
          return { title: "Refused", subtitle: "Conversations in which at least one call was refused.", rows: all.filter((c) => c.refusals > 0) };
        case "screened":
          return { title: "Screened", subtitle: `${metrics?.blocked ?? 0} refused and ${metrics?.flagged ?? 0} flagged over ${win}.`, rows: all };
      }
    }
    if (drill.kind === "control") {
      return { title: controlLabel(drill.control), subtitle: `${metrics?.screened[drill.control] ?? 0} hits over ${win}.`, rows: all };
    }
    if (drill.kind === "reason") return { title: `Refused: ${outcomeWords(drill.reason)}`, subtitle: `${metrics?.refusals_by_reason[drill.reason] ?? 0} refusals over ${win}.`, rows: all.filter((x) => x.refusals > 0) };
    return { title: drill.model, subtitle: `${metrics?.models.find((m) => m.model === drill.model)?.completions ?? 0} calls over ${win}.`, rows: all.filter((x) => x.models.includes(drill.model)) };
  }, [drill, convs, metrics, win]);

  if (app === undefined) {
    return (
      <div className="mx-auto w-full max-w-[1520px] px-5 py-7">
        <Skeleton lines={4} />
      </div>
    );
  }
  if (app === null) {
    return (
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-5 py-7" data-hue="blue">
        {error ? (
          <Failure what={`Application ${id} could not be read`} message={error} />
        ) : (
          <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line-strong px-6 py-12 text-center">
            <span className="text-[14px] font-medium">No application {id}</span>
            <span className="max-w-[42ch] text-[12.5px] leading-[1.55] text-dim">The register holds no application or deployed agent by that id.</span>
          </div>
        )}
        {!inRecord && (
          <div>
            <Button variant="solid" tone="ink" size="sm" href="/workloads">Back to Apps and agents</Button>
          </div>
        )}
      </div>
    );
  }
  if (!registered) {
    return (
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-5 py-7" data-hue="blue">
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line-strong px-6 py-12 text-center">
          <span className="text-[14px] font-medium">{app.name} is a deployed agent</span>
          <span className="max-w-[56ch] text-[12.5px] leading-[1.55] text-dim">Its calls are on the Runs and Costs pages.</span>
          <span className="flex gap-2">
            {agentLink.href && <Button variant="solid" tone="ink" size="sm" href={agentLink.href}>Open the agent</Button>}
            {!inRecord && <Button variant="solid" tone="neutral" size="sm" href="/workloads">Back to Apps and agents</Button>}
          </span>
        </div>
      </div>
    );
  }

  const removed = Boolean(app.removed_at);
  if (inRecord === "policy" && app.unreadable) return <PolicyUnread why={app.unreadable} />;
  if (inRecord === "policy") {
    return (
      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-3">
          <h3 className="m-0 text-[13px] font-semibold">Its policy</h3>
          <div className="rounded-md border border-line bg-surface px-4 py-3">
            <PolicyLimits app={app} removed={removed} onChanged={loadApp} />
          </div>
        </section>
        {!removed && <DailyLimitBlock id={app.id} name={app.name} version={app} onChanged={loadApp} />}
        <AppToolPolicy id={app.id} name={app.name} removed={removed} onChanged={onChanged} />
        {app.class === "chatbot" && !removed && <AnswerSetting app={app} onChanged={setApp} />}
        <SystemPromptPanel app={app} onApplication={setApp} />
      </div>
    );
  }
  const tiles: { id: Extract<Drill, { kind: "kpi" }>["which"]; label: string; value: string; sub: string; tone?: "warn" | "err" | "run" }[] = [
    { id: "volume", label: "Calls", value: metrics ? metrics.completions.toLocaleString("en-GB") : "…", sub: metrics ? `${metrics.answered} answered · ${metrics.conversations} conversations · ${metrics.principals} principals` : "" },
    { id: "cost", label: "Cost", value: metrics ? (metrics.cost === null ? "no price set" : money(metrics.cost)) : "…", sub: metrics ? `${tokens(metrics.tokens.in + metrics.tokens.out)} tokens${metrics.unpriced ? ` · ${metrics.unpriced} with no price set` : ""}` : "", tone: metrics?.unpriced ? "warn" : undefined },
    { id: "p50", label: "Latency p50", value: metrics ? ms(metrics.latency.p50) : "…", sub: "the model call, answered calls" },
    { id: "p95", label: "Latency p95", value: metrics ? ms(metrics.latency.p95) : "…", sub: "the slow tail" },
    { id: "refusals", label: "Refusals", value: metrics ? metrics.refusals.toLocaleString("en-GB") : "…", sub: reasons.length ? reasons.map(([r, n]) => `${outcomeWords(r)} ${n}`).slice(0, 2).join(" · ") : "none in the window", tone: metrics?.refusals ? "err" : undefined },
    { id: "screened", label: "Screened hits", value: metrics ? screenedTotal.toLocaleString("en-GB") : "…", sub: metrics ? `${metrics.blocked} refused · ${metrics.flagged} flagged` : "", tone: screenedTotal ? "warn" : undefined },
  ];

  return (
    <div className="min-h-full" data-hue="blue">
      <div className={inRecord ? "flex w-full flex-col gap-5" : "mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-5 py-7"}>
        <header className="flex flex-wrap items-end gap-4">
          <div className="flex min-w-0 flex-col gap-1.5">
            {inRecord ? (
              <span className="flex flex-wrap items-center gap-2">
                <Tag tone={app.class === "rag" ? "ok" : "queue"}>{CLASS_LABEL[app.class]}</Tag>
                <span className="text-[11.5px] text-faint">autonomy {autonomyLabel(app.autonomy)}</span>
                {removed ? <Status tone="neutral" chip>removed</Status> : app.blocked ? <Status tone="err" chip>blocked</Status> : app.unreadable ? <Status tone="warn" chip>policy could not be read</Status> : <Status tone="ok" chip>admitted</Status>}
              </span>
            ) : (
              <>
                <span className="flex min-w-0 items-center gap-2 text-[11px] text-faint">
                  <Link href="/workloads" className="focusable hover:text-fg max-sm:inline-flex max-sm:min-h-8 max-sm:items-center">Apps and agents</Link>
                  <span>/</span>
                  <Mono className="text-[10.5px]">{app.id}</Mono>
                </span>
                <ShellPageHeader
                  title={app.name}
                  meta={
                    <>
                      <Tag tone={app.class === "rag" ? "ok" : "queue"}>{CLASS_LABEL[app.class]}</Tag>
                      <span className="text-[11.5px] text-faint">autonomy {autonomyLabel(app.autonomy)}</span>
                      {removed ? <Status tone="neutral" chip>removed</Status> : app.blocked ? <Status tone="err" chip>blocked</Status> : app.unreadable ? <Status tone="warn" chip>policy could not be read</Status> : <Status tone="ok" chip>admitted</Status>}
                    </>
                  }
                />
              </>
            )}
            <p className="max-w-[86ch] text-[12.5px] leading-[1.55] text-dim">
              Owner {app.owner || "not recorded"} · key {app.key_prefix}… {app.unreadable ? "" : <> · {policyLine(app.policy)} · models {app.policy.models.join(", ")}</>}
              {app.class === "chatbot" && !app.unreadable ? (app.policy.system_prompt ? " · a registered system prompt" : " · no registered system prompt") : ""}
              {app.created_by ? ` · registered by ${app.created_by}` : ""}
            </p>
            {app.unreadable && <PolicyUnread why={app.unreadable} />}
            {app.class === "rag" && !app.unreadable && (
              <p className="max-w-[86ch] text-[12px] leading-[1.55] text-faint">
                Knowledge stores {app.policy.knowledge_stores.join(", ")} · retrieval not built
              </p>
            )}
            {app.class === "chatbot" && !app.unreadable && !removed && !inRecord && <AnswerSetting app={app} onChanged={setApp} />}
            {removed && (
              <p className="text-[12px] leading-[1.55] text-faint">
                Removed {when(app.removed_at ?? "")}
                {app.removed_by ? ` by ${app.removed_by}` : ""}; key revoked.
              </p>
            )}
            {!removed && app.blocked && app.block && (
              <p className="text-[12px] leading-[1.55] text-err">
                Blocked by {app.block.by || "someone not recorded"} {app.block.at ? `on ${when(app.block.at)}` : ""}: {app.block.reason || "no reason was given"}.
              </p>
            )}
          </div>
          <span className="grow max-sm:hidden" />
          <div className="flex flex-col items-end gap-1 max-sm:items-start">
            <span className="text-[10.5px] text-faint">Window</span>
            <WindowPick value={win} onChange={setWin} />
          </div>
          {!removed && (
            <span className="flex flex-wrap items-center gap-2">
              {app.class === "chatbot" && !app.unreadable && (
                <Button variant="solid" tone="ink" href={`/chat?app=${encodeURIComponent(app.id)}`}>
                  Try it
                </Button>
              )}
              {/* Blocking is undone by Unblock: a secondary action. Retire revokes the key: its dialog asks the reason and the replacement. */}
              <Button variant="solid" tone="neutral" permission="configure" loading={busy && !removing} onClick={() => setUnblocking(true)}>
                {app.blocked ? "Unblock" : "Block"}
              </Button>
              <Button variant="solid" tone="err" permission="configure" onClick={() => setRemoving(true)}>
                Retire
              </Button>
            </span>
          )}
        </header>

        {unblocking && <BlockAsk name={app.name} blocked={Boolean(app.blocked)} busy={busy} onGo={(reason) => void toggleBlock(reason).then(() => setUnblocking(false))} onClose={() => setUnblocking(false)} />}
        {error && <Failure what="Part of this application could not be read" message={error} />}

        {metrics?.runsHidden && <p className="text-[12.5px] text-dim" data-runs-hidden>{RUNS_HIDDEN}, so its calls and cost are not shown.</p>}
        {!metrics?.runsHidden && (
          <>
            {/* ── the band ── */}
            <div className="grid grid-cols-2 overflow-hidden rounded-md border border-line bg-surface sm:grid-cols-3 xl:grid-cols-6">
              {tiles.map((t) => (
                <div
                  key={t.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setDrill({ kind: "kpi", which: t.id })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setDrill({ kind: "kpi", which: t.id });
                    }
                  }}
                  aria-pressed={drill?.kind === "kpi" && drill.which === t.id}
                  className={`focusable -mr-px -mb-px flex cursor-pointer flex-col gap-1 border-r border-b border-line px-3 py-2.5 text-left transition-colors ${drill?.kind === "kpi" && drill.which === t.id ? "bg-raise/80" : "hover:bg-raise/50"}`}
                >
                  {/* The figure stays plain; a tone is a dot beside the label. */}
                  <span className="flex min-w-0 items-center gap-1.5 text-[10.5px] text-faint">
                    {t.tone && t.id !== "cost" && <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: `var(--color-${t.tone})` }} />}
                    <span className="truncate">{t.label}</span>
                  </span>
                  <span
                    className={`tnum flex h-[22px] items-center leading-none font-semibold tracking-[-0.02em] text-fg ${/^[\d$<…]/.test(t.value) ? "text-[22px]" : "truncate text-[15px]"}`}
                    title={t.value}
                  >
                    {t.value}
                  </span>
                  <span className={`line-clamp-2 text-[10px] leading-[1.35] break-words ${t.id === "cost" && t.tone ? "text-warn" : "text-ghost"}`} title={t.sub}>
                    {t.sub}
                  </span>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-[1.3fr_1fr]">
              {/* ── screened by control ── */}
              <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
                <div className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line bg-raise/55 px-4 py-2.5">
                  <span className="text-[12.5px] font-semibold tracking-[-0.005em] whitespace-nowrap">Screened hits by control</span>
                  <span className="text-[11px] leading-[1.55] text-faint">screener matches on prompts and replies · click a control</span>
                </div>
                <div className="flex flex-col gap-2 p-4">
                  <ScreeningDown />
                  {!metrics && <Skeleton lines={3} />}
                  {metrics && screened.length === 0 && <p className="text-[11.5px] text-faint">No screened hit recorded over {win}.</p>}
                  {screened.length > 0 && (
                    <RankBar
                      data={screened.map(([key, value], i) => ({ label: controlLabel(key), value, color: CAT[(i + 6) % CAT.length], meta: String(value) }))}
                      onPick={(label) => {
                        const key = screened.find(([k]) => controlLabel(k) === label)?.[0];
                        if (key) setDrill({ kind: "control", control: key });
                      }}
                    />
                  )}
                </div>
                {reasons.length > 0 && (
                  <div className="flex flex-col gap-2 border-t border-line px-4 py-3">
                    <span className="text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">Refusals by reason</span>
                    <RankBar
                      data={reasons.map(([code, value], i) => ({ label: outcomeWords(code), value, color: CAT[(i + 7) % CAT.length], meta: String(value) }))}
                      onPick={(label) => {
                        const code = reasons.find(([c]) => outcomeWords(c) === label)?.[0];
                        if (code) setDrill({ kind: "reason", reason: code });
                      }}
                    />
                  </div>
                )}
              </section>

              {/* ── model mix ── */}
              <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
                <div className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line bg-raise/55 px-4 py-2.5">
                  <span className="text-[12.5px] font-semibold tracking-[-0.005em] whitespace-nowrap">Model mix</span>
                  <span className="text-[11px] leading-[1.55] text-faint">calls by model, with their cost</span>
                </div>
                <div className="flex flex-col gap-3 p-4">
                  {!metrics && <Skeleton lines={3} />}
                  {metrics && models.length === 0 && <p className="text-[11.5px] text-faint">No call reached a model over {win}.</p>}
                  {models.length > 0 && (
                    <>
                      <Donut data={models.map((m, i) => ({ label: m.model, value: m.completions, color: CAT[i % CAT.length] }))} size={120} onPick={(label) => setDrill({ kind: "model", model: label })} />
                      <div className="flex flex-col border-t border-line pt-2">
                        {models.map((m, i) => (
                          <button key={m.model} type="button" onClick={() => setDrill({ kind: "model", model: m.model })} className="focusable flex items-center gap-2 rounded-sm px-1 py-1 text-left hover:bg-raise/60 max-sm:min-h-8">
                            <span className="size-2 shrink-0 rounded-[2px]" style={{ background: CAT[i % CAT.length] }} />
                            <span className="min-w-0 grow truncate" title={m.model}><Mono className="text-[11px] text-mist">{m.model}</Mono></span>
                            <span className="tnum shrink-0 text-right text-[10.5px] text-faint">
                              {m.completions} · {tokens(m.tokens.in + m.tokens.out)} tokens · {costLine(m.cost, m.unpriced)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </section>
            </div>
          </>
        )}

        {/* ── the system prompt, version by version (in a record: its Policy and prompts tab) ── */}
        {!inRecord && <SystemPromptPanel app={app} onApplication={setApp} />}

        {/* ── conversations ── */}
        <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
          <div className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line bg-raise/55 px-4 py-2.5">
            <span className="text-[12.5px] font-semibold tracking-[-0.005em] whitespace-nowrap">Conversations</span>
            <span className="text-[11px] leading-[1.55] text-faint">
              {!convs ? "reading…" : metrics?.runsHidden && !convs.length ? "none you can see" : `${convs.length} ${metrics?.runsHidden ? "you can see " : ""}last active within ${win} · open one to replay it, masked`}
            </span>
          </div>
          <ConversationTable rows={convs ?? []} loaded={Boolean(convs)} hidden={metrics?.runsHidden} failed={convError} opening={opening} onOpen={openConversation} />
        </section>
      </div>

      {drill && (
        <DrillModal
          title={drillRows.title}
          subtitle={drillRows.subtitle}
          count={drillRows.rows.length}
          onClose={() => setDrill(null)}
          actions={drill.kind === "control" && resolveControl(drill.control) ? <ControlRef control={drill.control} size="md" /> : undefined}
        >
          <ConversationTable rows={drillRows.rows} loaded opening={opening} onOpen={openConversation} />
        </DrillModal>
      )}

      {open && (
        <DrillModal
          title={`Conversation ${open.conversation.id}`}
          subtitle={`${open.conversation.kept ? `${open.conversation.principal || "a person not recorded"}'s chat from the console` : `named by the application${open.conversation.principal ? `, end user ${open.conversation.principal}` : ""}`} · started ${when(open.conversation.started)} · ${open.conversation.completions} calls · masked`}
          onClose={() => setOpen(null)}
          actions={
            <span className="flex items-center gap-2">
              {open.conversation.refusals > 0 && <Tag tone="err">{open.conversation.refusals} refused</Tag>}
              <span className="tnum text-[11px] text-faint">{costLine(open.conversation.cost, open.conversation.unpriced)}</span>
            </span>
          }
        >
          <div className="flex flex-col gap-3 p-4">
            {open.turns.length === 0 && <p className="text-[11.5px] text-faint">No call is on the record for this conversation.</p>}
            {open.turns.map((t, i) => (
              <div key={`${t.completion}-${t.role}-${i}`} className={`flex gap-1 sm:gap-3 max-sm:flex-col ${t.role === "assistant" ? "rounded-md border border-line bg-raise/40 p-3" : ""}`}>
                <span className={`shrink-0 pt-0.5 text-[10.5px] font-medium sm:w-20 ${ROLE_TONE[t.role]}`}>{ROLE_LABEL[t.role]}</span>
                <div className="flex min-w-0 grow flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2 text-[10.5px] text-faint">
                    <span>{when(t.at)}</span>
                    {t.model && <Mono className="text-[10.5px]">{t.model}</Mono>}
                    {t.tokens && <span className="tnum">{t.tokens.in} in · {t.tokens.out} out</span>}
                    {t.latency_ms !== null && <span className="tnum">{fmtMs(t.latency_ms)}</span>}
                    {t.role === "assistant" && !t.refused && <span className="tnum">{t.cost !== null ? money(t.cost) : t.unpriced ? "no price set" : ""}</span>}
                    {t.refused && <Tag tone="err">refused: {outcomeWords(t.outcome)}</Tag>}
                    {t.screened && (
                      <span className="flex items-center gap-1.5">
                        <Tag tone={t.screened.action === "block" ? "err" : "warn"}>{t.screened.action === "block" ? "screened and refused" : "screened and flagged"}</Tag>
                        {resolveControl(t.screened.control) ? <ControlRef control={t.screened.control} /> : <Mono className="text-[10px]">{t.screened.control}</Mono>}
                      </span>
                    )}
                    {t.role === "assistant" && <Mono className="text-[10px] text-ghost">{t.completion}</Mono>}
                  </span>
                  <p className="max-w-[80ch] text-[12.5px] leading-[1.6] whitespace-pre-wrap text-mist">{t.content || <span className="text-ghost">{t.refused ? t.reason || "no answer: refused" : "(empty)"}</span>}</p>
                </div>
              </div>
            ))}
          </div>
        </DrillModal>
      )}

      {removing && (
        <RetireDialog
          id={app.id}
          name={app.name}
          kind="application"
          onClose={() => setRemoving(false)}
          onDone={() => {
            setRemoving(false);
            loadApp();
            onChanged?.();
          }}
        />
      )}
    </div>
  );
}

function ConversationTable({ rows, loaded, hidden = false, failed = "", opening, onOpen }: { rows: ConversationRow[]; loaded: boolean; /** Others' conversations may exist: the reader can't see them. */ hidden?: boolean; failed?: string; opening: string; onOpen: (id: string) => void }) {
  return (
    <div className="af-scroll-x">
      <DrillTable
        columns={[
          { label: "Conversation", cell: (c) => <span className="flex flex-col"><span title={c.id}><Mono className="text-[11px] break-all text-fg">{c.id}</Mono></span><span className="text-[10px] text-ghost">{opening === c.id ? "opening…" : c.kept ? "a person's chat" : "named by the application"}</span></span> },
          { label: "Principal", cell: (c) => <span className="text-dim">{c.principal || <span className="text-ghost">none named</span>}</span> },
          { label: "Started", cell: (c) => <span className="whitespace-nowrap text-dim">{when(c.started)}</span> },
          { label: "Last", cell: (c) => <span className="whitespace-nowrap text-dim">{when(c.last)}</span> },
          { label: "Calls", cell: (c) => c.completions.toLocaleString("en-GB"), right: true },
          { label: "Models", cell: (c) => <Mono className="text-[10.5px]">{c.models.join(", ") || "—"}</Mono> },
          { label: "Tokens", cell: (c) => tokens(c.tokens.in + c.tokens.out), right: true },
          { label: "Cost", cell: (c) => costLine(c.cost, c.unpriced), right: true },
          { label: "Refused", cell: (c) => <span className={c.refusals ? "text-err" : "text-ghost"}>{c.refusals}</span>, right: true },
        ]}
        rows={rows}
        keyOf={(c) => c.id}
        onRow={(c) => onOpen(c.id)}
        stack="md"
        empty={failed ? `The conversations could not be read: ${failed}` : loaded && hidden ? "None you can see. There may be others." : loaded ? "No conversation was active in this window." : "Reading…"}
      />
    </div>
  );
}

/** A chatbot's or RAG app's policy as its record's Policy tab reads it: one row per field, a limit it does not set said as the default that holds. */
export function appPolicyRows(cls: Application["class"], p: Application["policy"], daily: DailyLimit | null = null, /** Its limits as they stand, defaults included; null when they are not read. */ now: AppLimits | null = null, /** Its limits that are stored damaged. */ unread: string[] = []): [string, string][] {
  const damaged = "Can't be read, so its calls are refused. Set it again.";
  const rows: [string, string][] = [
    ["Data class", p.data_class],
    ["Models it may name", p.models.join(", ") || "None"],
    ["Requests a minute", unread.includes("rate_per_minute") ? damaged : p.rate_per_minute === null ? unsetWords(now, "calls_per_minute") : p.rate_per_minute.toLocaleString("en-GB")],
    ["Budget", unread.includes("budget") ? damaged : p.budget ? `${money(p.budget.amount_usd)} a ${p.budget.period}` : daily ? dailyLimitWords(daily) : unsetWords(now, "usd_per_day")],
  ];
  if (cls === "rag") rows.push(["Knowledge stores", p.knowledge_stores.join(", ") || "None"]);
  return rows;
}

/** The policy's rows, with the way to change its two limits beside them, for whoever may. */
function PolicyLimits({ app, removed, onChanged }: { app: Application; removed: boolean; onChanged: () => void }) {
  const { app: read, reload } = useAppLimits(app.id);
  const { can } = useSession();
  // The Limits page can't list an app whose stored limits are damaged; they are set again here all the same.
  const now = app.unread?.length ? unreadApp(app.id, app.name, "application", can("configure")) : read;
  const daily = dailyLimitOf(app.daily_limit);
  const done = () => {
    reload();
    onChanged();
  };
  const edits: Record<string, string> = removed ? {} : { "Requests a minute": "calls_per_minute", ...(setElsewhere(daily) && !app.unread?.includes("budget") ? {} : { Budget: "usd_per_day" }) };
  // Its day's dollars held by a limit of its own: that limit's row stands in for Budget, unless a damaged budget has to be said.
  const elsewhere = setElsewhere(daily) ? daily : null;
  const rows = appPolicyRows(app.class, app.policy, daily, read, app.unread).filter(([k]) => k !== "Budget" || !elsewhere || app.unread?.includes("budget"));
  return (
    <>
      <ReviewRows
        rows={[...rows.map(([k, v]): [string, React.ReactNode] => [
          k,
          edits[k] ? (
            <span key={k} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {v}
              <EditAppLimit app={now} limitKey={edits[k]} onDone={done} />
            </span>
          ) : (
            v
          ),
        ]), ...(elsewhere ? [["Dollars a day", <RunLimitLine key="day" daily={elsewhere} onChanged={done} />] as [string, React.ReactNode]] : [])]}
      />
      <WaitingLimits app={now} />
    </>
  );
}

/** In place of a policy the service could not read. */
export const PolicyUnread = ({ why }: { why: string }) => (
  <p role="alert" data-unreadable="" className="m-0 max-w-[86ch] text-[12.5px] leading-[1.55] text-err">
    {why}
  </p>
);

/**
 * How a chatbot answers a person in the console's chat (its policy's
 * `answers`), changed by a person with `configure`: `PATCH /api/applications`
 * with that one policy field. Anyone else sees it and cannot change it; the
 * service refuses them all the same.
 */
function AnswerSetting({ app, onChanged }: { app: Application; onChanged: (a: Application) => void }) {
  const [want, setWant] = useState<AnswerMode>(app.policy.answers);
  /** The setting changes the application: without `configure` the field is read-only with the reason (QJ-F8). */
  const gate = useGate("configure");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      onChanged(await patchApplication(app.id, { policy: { answers: want } }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="flex max-w-[86ch] flex-col gap-1.5" data-setting="answers">
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] font-medium text-fg">Answers in the console&rsquo;s chat</span>
        <span className="w-44">
          <Pick value={want} onChange={setWant} options={ANSWER_OPTIONS} aria-label="Answers in the console's chat" disabled={gate.off} />
        </span>
        {/* Offered only once the choice differs from what is saved, so it never sits greyed out with nothing to save. */}
        {want !== app.policy.answers && (
          <Button size="sm" variant="solid" tone="ink" permission="configure" loading={saving} onClick={save}>
            Save
          </Button>
        )}
      </span>
      <span className="text-[11.5px] leading-[1.5] text-faint">{gate.off && gate.why ? gate.why : ANSWERS_HINT}</span>
      {error && (
        <span role="alert" className="text-[11.5px] leading-[1.5] text-err">
          Not changed: {error}
        </span>
      )}
    </div>
  );
}
