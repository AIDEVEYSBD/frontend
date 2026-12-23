"use client";
import { noneOf, type OwnOnly } from "@/lib/own-only";
import { Allowed } from "./allowed";
import { Failure } from "./pending";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button, Mono, Status, Tag } from "./ui";
import dynamic from "next/dynamic";
import { DrillLink, RecordModal, isRecordHref, useDrill } from "./drill";
import { KillDialog } from "./kill-dialog";
import { hueFor } from "@/lib/hue";
import { soon } from "@/lib/soon";
import { postLockdown, type LockdownOutcome } from "./operate";
import { everyWhileVisible } from "./security/visible-interval";
import { auditLine, clearAttention, fleet, openableRun, portHealthLine, readAttention, steerRun, type AttentionItem, type PortHealth } from "@/lib/api/l5";
import { killRefusalOf, killRun, rateLimitOfError } from "@/lib/api/l7";
import { closeBreaker } from "@/lib/api/l7b";
import { breakerOfAttention, breakerTarget } from "@/lib/breakers";
import {
  attentionLabel,
  attentionWorkload,
  HOLDS_LABEL,
  URGENT_SEVERITY,
  attentionPermission,
  attentionScoped,
  attentionVerb,
  clearsHere,
  dismissalOf,
  countdown,
  driftBenchmarkLine,
  driftBenchmarkOf,
  driftFirstSeen,
  orderAttention,
  overrideOfAttention,
  pauseOf,
  redirectGuidanceOf,
  rollbackOfAttention,
  sideChannelOf,
  type ChannelEnd,
  tabHidden,
} from "@/lib/gates";
import { conditionLabel } from "@/lib/lifecycle";
import { TextDialog } from "./text-dialog";
import { alreadySummary, killSummary } from "@/lib/run-tree";
import { rateLimitText } from "@/lib/rate-limit";
import { useNow } from "./gate-form";
import { budgetDollars } from "./budget-holds-parts";
import { displayIn, useNames } from "@/lib/names";
import { saidPlainly } from "@/lib/said-plainly";
import { stamp } from "@/lib/when";
import { liftWords, useWaits } from "@/lib/use-waits";

/* An overdue attestation opens the record it is about; the record is loaded then. */
const RecordDrill = dynamic(() => import("./apps/record-drill").then((m) => m.RecordDrillBody), { ssr: false, loading: () => <p className="m-0 px-[22px] py-4 text-[12.5px] text-faint">Reading its record…</p> });

/**
 * What needs a person, ranked.
 *
 * The platform's attention queue (`GET /api/attention`) is worked out on
 * each read from what it holds: a gate waiting for a person, a run that
 * failed or was stopped in the last 24 hours, a breaker open on a tool that
 * acts outside, an agent paused or draining, the lockdown, a run paused at
 * its budget (its row opens Approvals, where Paused at budget is decided)
 * and a drifted agent. A kind the answer names in `not_built` is said under
 * the list in the platform's words, so an empty queue is never read as
 * "nothing" for a kind it cannot raise; today it names none. Each row carries the
 * action that clears it, `{method, path, body, says}`, and that is the only
 * button on the row: answer the gate, open the run, close the breaker,
 * resume the agent or lift the lockdown (both with a reason; the panel sits
 * on the Control page those rows name). The rank is severity (1 to 10)
 * first, then age; lib/gates.ts orderAttention holds the order between
 * reads.
 *
 * The rest of this note is the kinds an earlier platform raised, which the
 * panel still reads when a row of one arrives. A failing port's row re-reads
 * that port's own check (`GET /api/ports/{name}/health`) and keeps what it
 * answered under the row.
 *
 * L7 adds three kinds. Drift opens the agent's drift page, and ages from
 * when the drift was first seen. The guardian's acts open the run; a
 * verdict it could not act on offers the lever a person would pull, the
 * kill (its dialog filled in with the guardian's reason, still the
 * person's to change) or the hold at the next gate. A side channel links
 * both agents and both records; a read or write inside an in-process
 * sub-run names the record holding it, and the sub-run is mentioned beside
 * it. An estate breaker that opened (the
 * second round) is red while it is open, with its close on the row (the
 * configure permission; the next call goes through on every worker), and
 * opens the Breakers page once it has closed.
 *
 * L8 adds two kinds and two levers. A deploy an administrator passed past
 * the promotion gate (`override`) and a rollback (`rollback`, with the runs
 * it flagged) open the agent's lifecycle page. A drift row's button is the
 * fleet door's pause, for a person to take (the run permission, the
 * backend's reason to start from); the drift report stays the row's link,
 * and a drift read against the benchmark names that eval. A redirect the
 * guardian could not make offers the steer it would have sent, its guidance
 * still the person's to change.
 *
 * L9 adds two kinds. An emergency rollback of a policy change opens that
 * change on the Policy page, for a person to review what skipped review; an
 * overdue attestation opens the agent's attestations, where the owner reads
 * the diff before attesting.
 */

const KIND_TONE: Record<string, "warn" | "err" | "queue" | "run"> = {
  gate: "warn",
  run: "err",
  fleet: "warn",
  lockdown: "err",
  refusal: "err",
  budget: "err",
  dead_letter: "queue",
  health: "err",
  drift: "warn",
  guardian: "err",
  side_channel: "warn",
  breaker: "err",
  override: "warn",
  rollback: "warn",
  policy_rollback: "err",
  attestation: "warn",
  alert: "err",
  retrieval: "warn",
};

const RunLink = ({ run }: { run: string }) => (
  <DrillLink href={`/runs?id=${encodeURIComponent(run)}`} className="focusable rounded-sm font-mono text-dim hover:underline">
    {run}
  </DrillLink>
);

/** One end of a side channel: who, in which record, and the sub-run inside it when there was one. */
function ChannelEndLine({ end, verb }: { end: ChannelEnd; verb: string }) {
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1">
      <span className="text-faint">
        {end.agent || "an agent"} {verb} in
      </span>
      {end.run ? <RunLink run={end.run} /> : <span className="text-ghost">a run not on the record</span>}
      {end.sub_run && (
        <span className="font-mono text-ghost" title="An in-process sub-run inside that record: it has no record of its own; its entries are in the record's journal.">
          (sub-run {end.sub_run})
        </span>
      )}
    </span>
  );
}

/** The agents and records an L7 item links, under its title: a side channel's two ends, a drift's first sighting, every other item's runs. */
export function AttentionLinks({ item }: { item: AttentionItem }) {
  const channel = sideChannelOf(item);
  if (channel) {
    return (
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px]">
        <ChannelEndLine end={channel.writer} verb="wrote" />
        <span className="text-ghost">·</span>
        <ChannelEndLine end={channel.reader} verb="read" />
      </span>
    );
  }
  const first = driftFirstSeen(item);
  const bench = driftBenchmarkOf(item);
  const override = overrideOfAttention(item);
  const rollback = rollbackOfAttention(item);
  const agents = item.agents.length > 1 ? item.agents : [];
  const runs = item.runs.length > 1 || (item.runs.length === 1 && item.runs[0] !== item.run) ? item.runs : [];
  if (!agents.length && !runs.length && !first && !bench && !override && !rollback) return null;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px]">
      {first && <span className="text-faint">drifting since first seen {stamp(first) || first}</span>}
      {bench && <span className="text-faint">{driftBenchmarkLine(bench)}</span>}
      {override && (
        <span className="text-faint">
          passed {override.passed.map(conditionLabel).join(", ") || "the unmet conditions"} by override{override.by ? ` (${override.by})` : ""}: {override.reason}
        </span>
      )}
      {rollback && (
        <span className="text-faint">
          version {rollback.from ?? "?"} → {rollback.to ?? "?"}: {rollback.reason}; flagged for review
        </span>
      )}
      {agents.length > 0 && <span className="text-faint">{agents.join(", ")}</span>}
      {runs.map((r) => (
        <RunLink key={r} run={r} />
      ))}
    </span>
  );
}

const HOLDS_TONE: Record<string, "err" | "warn"> = { sink: "err", destructive: "err", risky: "warn", write: "warn" };

/**
 * A budget row's figures, from the numbers it carries: `spent $0.00008 of $0.000001`. The row's detail sentence repeats
 * them (and writes small amounts as 1e-06), so the figures are shown and the sentence is kept in a title. "" when the
 * row is not a budget row or carries no numbers.
 */
export function budgetFigures(it: Pick<AttentionItem, "kind" | "data">): string {
  const spent = it.data?.spent_usd;
  const limit = it.data?.limit_usd;
  if (it.kind !== "budget" || typeof spent !== "number" || typeof limit !== "number") return "";
  return `spent ${budgetDollars(spent)} of ${budgetDollars(limit)}`;
}

function Fact({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="grid grid-cols-[132px_minmax(0,1fr)] items-baseline gap-3 border-b border-line px-4 py-2 last:border-b-0">
      <span className="text-[11px] text-faint">{k}</span>
      <span className="min-w-0 text-[12px] leading-[1.5] break-words text-fg">{v}</span>
    </div>
  );
}

/** One row of the queue in a drill-down: what the row says and the records it links. Its page, when it has one, is the modal's Go to page. */
function AttentionDetail({ item: it }: { item: AttentionItem }) {
  const names = useNames();
  const now = useNow();
  const dl = countdown(it.deadline, now);
  return (
    <div className="flex flex-col">
      <Fact k="Kind" v={<Status tone={KIND_TONE[it.kind] ?? "warn"}>{attentionLabel(it.kind)}</Status>} />
      <Fact k={(it.kind as string) === "alert" ? "Workload" : "Agent"} v={displayIn(names, attentionWorkload(it)) || "—"} />
      <Fact k="Run" v={it.run ? <RunLink run={it.run} /> : "—"} />
      {it.job && <Fact k="Job" v={<Mono className="text-[11px]">{it.job}</Mono>} />}
      {budgetFigures(it) ? (
        <Fact k="Spent" v={<span className="tnum" title={it.detail || undefined}>{budgetFigures(it)}</span>} />
      ) : (
        <Fact k="Detail" v={it.detail ? <span className="line-clamp-2">{saidPlainly(it.detail)}</span> : "—"} />
      )}
      <Fact k="Severity" v={<span className="tnum">S{Math.round(it.severity)}/10</span>} />
      {it.since && <Fact k="Raised" v={<span className="tnum">{`${stamp(it.since)} · ${ago(it.age_s)} old`}</span>} />}
      {it.deadline && <Fact k="Deadline" v={<span className={`tnum ${dl.overdue ? "text-err" : dl.soon ? "text-warn" : ""}`}>{dl.overdue ? dl.text : `${dl.text} left`}</span>} />}
      {it.holds && <Fact k="Stands in front of" v={<Tag tone={HOLDS_TONE[it.holds] ?? "warn"}>{HOLDS_LABEL[it.holds] ?? it.holds}</Tag>} />}
      <Fact k="Clears with" v={it.action.says || attentionVerb(it)} />
      <div className="px-4 py-2.5 empty:hidden">
        <AttentionLinks item={it} />
      </div>
    </div>
  );
}

/** The words for a kind, when the platform names it in `not_built`; any other key is said as written. */
const NOT_BUILT_KIND: Record<string, string> = { budget: "budget breaches", drift: "drift" };

const ago = (s: number) => (s < 60 ? `${Math.round(s)}s` : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`);

/**
 * What lifting the lockdown came back with (W3-approvals-ui-07): lifted, with its audit row, or, while
 * `second_person_admin` is on, 202 `{change, sent_for_approval}`, where nothing was lifted: the lift waits as a change
 * for a second person, and the notice says so, never "lifted".
 */
export function liftNotice(o: LockdownOutcome): string {
  if (o.sent) return `Lift sent for approval as change ${o.sent.id}: the lockdown stays on until a second person approves it on Approvals.`;
  return `Lockdown lifted${auditLine(o.state.audit_id)}`;
}

/** The attention queue as one read holds it, for `AttentionPanel` (its own read, or one a page already made). */
export interface AttentionRead {
  items: AttentionItem[] | null;
  /** The kinds of row the platform names as not built. */
  notBuilt: string[];
  /** The platform left out older ended runs. */
  truncated: boolean;
  /** Why the last read failed, or "". */
  error: string;
  /** When the queue last answered (ms since epoch); 0 before it has. */
  readAt: number;
  reload: () => void;
}

/**
 * The attention queue, read on mount and every `everyMs` while `active` and the tab is visible: nothing is asked while
 * the tab is hidden, and it is read once when the tab is shown again (W3-approvals-ui-08).
 */
export function useAttention(active = true, everyMs = 5000): AttentionRead {
  const [items, setItems] = useState<AttentionItem[] | null>(null);
  const [notBuilt, setNotBuilt] = useState<string[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState("");
  /** When the queue last answered: once reads fail, the list shown is as it answered then, and says so. */
  const [readAt, setReadAt] = useState(0);
  const load = useCallback(() => {
    readAttention()
      .then((list) => {
        setItems(orderAttention(list.items));
        setNotBuilt(list.not_built);
        setTruncated(list.truncated);
        setError("");
        setReadAt(Date.now());
      })
      .catch((e) => {
        setItems((cur) => cur ?? []);
        setError((e as Error).message);
      });
  }, []);
  useEffect(() => {
    if (!active) return;
    const cancel = soon(() => {
      if (!tabHidden()) load();
    });
    const stop = everyWhileVisible(load, everyMs);
    return () => {
      cancel();
      stop();
    };
  }, [active, everyMs, load]);
  return { items, notBuilt, truncated, error, readAt, reload: load };
}

export function AttentionPanel({
  onAnswer,
  onOpenRun,
  onNotice,
  onLockdown,
  queue,
  own: ownOnly = null,
}: {
  /** The reader sees only their own runs: an empty queue is only of what they can see. */
  own?: OwnOnly | null;
  /** Open the inbox dialog for a run's gate. Resolves false when the gate is not in the inbox (yet). */
  onAnswer: (run: string) => boolean;
  onOpenRun: (run: string) => void;
  onNotice: (text: string) => void;
  /** The lockdown or an agent's hold changed from a row: the page reads them again. */
  onLockdown?: () => void;
  /** The queue as the page already read it (W3-approvals-ui-09): given, the panel asks nothing of its own. */
  queue?: AttentionRead;
}) {
  const own = useAttention(queue === undefined);
  const { items, notBuilt, truncated, error, readAt, reload } = queue ?? own;
  const names = useNames();
  const titleOf = (it: Pick<AttentionItem, "title" | "agent">) => saidPlainly(it.title, it.agent, names);
  /* A row's thing, over the page: the record's card when its page is one record (a run, an agent, a finding), else the row
     itself, its page the modal's Go to page. Approvals is not one record: a budget hold opens it, and its card lists gates. */
  const drill = useDrill();
  const openItem = (item: AttentionItem, href: string | null) => {
    if (item.kind === "attestation" && typeof item.data?.workload_id === "string") {
      drill.open(<RecordDrill id={item.data.workload_id} at="approvals" attest />, { title: displayIn(names, item.data.workload_id), subtitle: "Its attestation is overdue", href: href ?? undefined, size: "xl" });
      return;
    }
    if (href && isRecordHref(href) && !href.startsWith("/approvals")) {
      drill.open((close) => <RecordModal href={href} onClose={close} />);
      return;
    }
    drill.open(<AttentionDetail item={item} />, {
      title: titleOf(item) || `${item.kind} on ${displayIn(names, item.agent)}`,
      subtitle: [attentionLabel(item.kind), attentionWorkload(item)].filter(Boolean).join(" · "),
      href: href ?? undefined,
      size: "md",
    });
  };
  const now = useNow();
  const [busy, setBusy] = useState<string | null>(null);
  /* What a re-read port answered, by row: kept under the row until the row clears. */
  const [checked, setChecked] = useState<Record<string, PortHealth>>({});
  /* A kill the guardian would have made, taken up by a person: the dialog, the guardian's reason to start from. */
  const [killAsk, setKillAsk] = useState<AttentionItem | null>(null);
  /* A drift's pause, a redirect the guardian could not make, a held agent's resume or the lockdown's lift: the dialog, the backend's text to start from. */
  const [textAsk, setTextAsk] = useState<AttentionItem | null>(null);
  const liftWaits = useWaits("lockdown");

  const refusedText = (item: AttentionItem, e: unknown) => {
    const rl = rateLimitOfError(e);
    return `${attentionVerb(item)} refused: ${rl ? rateLimitText(rl) : (e as Error).message.slice(0, 140)}`;
  };

  const act = async (item: AttentionItem) => {
    const a = item.action;
    const run = openableRun(item);
    if (a.kind === "answer") {
      if (item.run && onAnswer(item.run)) return;
      if (item.run) onOpenRun(item.run);
      return;
    }
    if (a.kind === "open" && !clearsHere(item)) {
      if (a.href) openItem(item, a.href);
      else if (run) onOpenRun(run);
      else if (item.agent) openItem(item, `/runs?of=${encodeURIComponent(item.agent)}`);
      else onNotice(a.says || item.title);
      return;
    }
    if (a.kind === "kill") {
      setKillAsk(item);
      return;
    }
    if (a.kind === "pause" || a.kind === "redirect" || a.kind === "resume" || a.kind === "lift") {
      if ((a.kind === "pause" && !pauseOf(item)) || (a.kind === "redirect" && !item.run) || (a.kind === "resume" && !item.agent)) return onNotice(a.says || item.title);
      setTextAsk(item);
      return;
    }
    if (a.kind === "close") {
      const name = breakerOfAttention(item);
      if (!name) return onNotice(a.says || item.title);
      setBusy(item.id);
      try {
        await closeBreaker(name);
        const t = breakerTarget(name);
        onNotice(`Closed the breaker on ${t.kind === "peer" ? `the peer ${t.label}` : t.label}.`);
        reload();
      } catch (e) {
        onNotice(refusedText(item, e));
        reload();
      } finally {
        setBusy(null);
      }
      return;
    }
    if (a.kind === "hold") {
      if (!item.run) return onNotice(a.says || item.title);
      setBusy(item.id);
      try {
        const r = await steerRun(item.run, { hold_at_next_gate: true });
        onNotice(`Hold asked on ${r.run}.`);
        reload();
      } catch (e) {
        onNotice(refusedText(item, e));
      } finally {
        setBusy(null);
      }
      return;
    }
    setBusy(item.id);
    try {
      const { health } = await clearAttention(item);
      if (health) setChecked((c) => ({ ...c, [item.id]: health }));
      // A re-read clears nothing by itself: the row goes once the port reads healthy.
      onNotice(health ? portHealthLine(health) : a.kind === "check" ? "Re-read." : `${attentionVerb(item)}: ${titleOf(item)}`);
      reload();
    } catch (e) {
      onNotice(refusedText(item, e));
    } finally {
      setBusy(null);
    }
  };

  const worst = items?.[0];
  /* A queue that was not read: the panel shows the failure, never "nothing needs a person". */
  const off = Boolean(error) && !items?.length;
  return (
    <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface">
      {drill.element}
      {killAsk && killAsk.run && (
        <KillDialog
          title="Kill the run the guardian flagged?"
          what={`${killAsk.agent} · ${killAsk.run}. The guardian would have blocked it (${String(killAsk.data?.why ?? "outside its limits")}).`}
          initialReason={String(killAsk.action.body?.reason ?? "")}
          busy={busy === killAsk.id}
          onClose={() => setKillAsk(null)}
          onConfirm={async (reason) => {
            const item = killAsk;
            setBusy(item.id);
            try {
              const r = await killRun(item.run!, reason);
              onNotice(killSummary(r));
              reload();
            } catch (e) {
              const refusal = killRefusalOf(e);
              onNotice(refusal?.already.length ? alreadySummary(refusal) : refusedText(item, e));
              reload();
            } finally {
              setBusy(null);
              setKillAsk(null);
            }
          }}
        />
      )}
      {textAsk && textAsk.action.kind === "pause" && (
        <TextDialog
          title={`Pause ${(pauseOf(textAsk)?.agents ?? [textAsk.agent]).map((a) => displayIn(names, a)).join(", ")}?`}
          what={`${titleOf(textAsk)}. Stops its runs in flight; nothing new starts until resumed.`}
          label="Reason"
          hint="Recorded on the pause, with your name, and audited."
          missing="A pause needs a reason."
          initial={pauseOf(textAsk)?.reason ?? ""}
          confirm="Pause"
          tone="warn"
          permission="run"
          busy={busy === textAsk.id}
          onClose={() => setTextAsk(null)}
          onConfirm={async (reason) => {
            const item = textAsk;
            const p = pauseOf(item);
            if (!p) return;
            setBusy(item.id);
            try {
              const r = await fleet("pause", p.agents, reason);
              onNotice(`Paused ${r.agents.join(", ")}${r.killed.length ? `; ${r.killed.length} run${r.killed.length === 1 ? "" : "s"} in flight stopped` : ""}.`);
              reload();
            } catch (e) {
              onNotice(refusedText(item, e));
            } finally {
              setBusy(null);
              setTextAsk(null);
            }
          }}
        />
      )}
      {textAsk && textAsk.action.kind === "redirect" && textAsk.run && (
        <TextDialog
          title="Redirect the run the guardian flagged?"
          what={`${displayIn(names, textAsk.agent)} · ${textAsk.run}. The guardian would have redirected it (${String(textAsk.data?.why ?? "outside its limits")}).`}
          label="Guidance"
          hint="Handed to the run as a steer, signed with your name."
          missing="A redirect needs the guidance it sends."
          initial={redirectGuidanceOf(textAsk)}
          confirm="Send guidance"
          tone="warn"
          permission="run"
          busy={busy === textAsk.id}
          onClose={() => setTextAsk(null)}
          onConfirm={async (guidance) => {
            const item = textAsk;
            setBusy(item.id);
            try {
              const r = await steerRun(item.run!, { guidance });
              onNotice(`Sent guidance to ${r.run} (${r.delivery}).`);
              reload();
            } catch (e) {
              onNotice(refusedText(item, e));
            } finally {
              setBusy(null);
              setTextAsk(null);
            }
          }}
        />
      )}
      {textAsk && textAsk.action.kind === "resume" && textAsk.agent && (
        <TextDialog
          title={`Resume ${displayIn(names, textAsk.agent)}?`}
          what={`${titleOf(textAsk)}${textAsk.detail ? ` (${saidPlainly(textAsk.detail)})` : ""}. Its runs start again.`}
          label="Reason"
          hint="Recorded on the resume, with your name, and audited."
          missing="A resume needs a reason."
          confirm="Resume"
          tone="ink"
          permission="run"
          busy={busy === textAsk.id}
          onClose={() => setTextAsk(null)}
          onConfirm={async (reason) => {
            const item = textAsk;
            setBusy(item.id);
            try {
              const r = await fleet("resume", [item.agent], reason);
              onNotice(`Resumed ${r.agents.join(", ")}: its runs start again${auditLine(r.audit_id)}`);
              onLockdown?.();
              reload();
            } catch (e) {
              onNotice(refusedText(item, e));
            } finally {
              setBusy(null);
              setTextAsk(null);
            }
          }}
        />
      )}
      {textAsk && textAsk.action.kind === "lift" && (
        <TextDialog
          title="Lift the lockdown?"
          what={`${titleOf(textAsk)}${textAsk.detail ? ` (${saidPlainly(textAsk.detail)})` : ""}. ${liftWords(liftWaits)}`}
          label="Reason"
          hint="Recorded on the lift, with your name, and audited."
          missing="Lifting the lockdown needs a reason."
          confirm="Lift lockdown"
          tone="ink"
          permission="configure"
          busy={busy === textAsk.id}
          onClose={() => setTextAsk(null)}
          onConfirm={async (reason) => {
            const item = textAsk;
            setBusy(item.id);
            try {
              onNotice(liftNotice(await postLockdown(false, reason)));
              onLockdown?.();
              reload();
            } catch (e) {
              onNotice(refusedText(item, e));
            } finally {
              setBusy(null);
              setTextAsk(null);
            }
          }}
        />
      )}
      <div data-hue={hueFor("attention queue")} className="flex h-9 shrink-0 items-center gap-2 border-b border-line bg-raise/55 px-3">
        <span className="shrink-0 text-[12px] font-semibold">Attention</span>
        {worst && (
          <span className="relative flex size-2 shrink-0">
            <span className={`absolute inline-flex size-2 animate-ping rounded-full opacity-60 ${worst.severity >= URGENT_SEVERITY ? "bg-err" : "bg-warn"}`} />
            <span className={`relative inline-flex size-2 rounded-full ${worst.severity >= URGENT_SEVERITY ? "bg-err" : "bg-warn"}`} />
          </span>
        )}
        <span className="min-w-0 truncate text-[11px] text-faint">
          {off ? "" : items === null ? "reading the queue…" : error ? `as it last answered · ${items.length} thing${items.length === 1 ? "" : "s"}` : items.length ? `${items.length} need${items.length === 1 ? "s" : ""} a person · most severe first` : ownOnly ? "none you can see" : "nothing needs a person"}
        </span>
        <span className="grow" />
        <span className="shrink-0 text-[10.5px] whitespace-nowrap text-faint">{error ? "" : "Refreshes every 5 s"}</span>
      </div>
      {off && <Failure className="m-3" what="The attention queue could not be read" message={error} />}
      {error && !off && (
        <Failure
          className="m-3"
          what={`The attention queue stopped answering${readAt ? ` (last read ${new Date(readAt).toLocaleTimeString("en-GB")})` : ""}`}
          message={error}
        />
      )}
      <div className="max-h-[320px] overflow-y-auto max-sm:max-h-[440px]">
        {(items ?? []).map((it, i) => {
          const dl = countdown(it.deadline, now);
          return (
            <div key={it.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-3 py-2 last:border-b-0 sm:flex-nowrap">
              <span className="tnum w-5 shrink-0 text-right font-mono text-[10px] text-ghost">{i + 1}</span>
              <Status tone={KIND_TONE[it.kind] ?? "warn"}>{attentionLabel(it.kind)}</Status>
              {/* On a phone: how old and how severe, beside the kind (the columns on the right are hidden there). */}
              <span className="tnum flex min-w-0 grow items-center gap-2 font-mono text-[10px] text-faint sm:hidden">
                {it.deadline && <span className={dl.overdue ? "text-err" : dl.soon ? "text-warn" : ""}>{dl.overdue ? dl.text : `${dl.text} left`}</span>}
                {it.since && <span>{ago(it.age_s)} old</span>}
                <span className="text-ghost">S{Math.round(it.severity)}/10</span>
              </span>
              <span className="order-last flex min-w-0 basis-full flex-col pl-8 sm:order-none sm:grow sm:basis-auto sm:pl-0">
                <button
                  type="button"
                  onClick={() => {
                    const run = openableRun(it);
                    if (run) onOpenRun(run);
                    else if (it.action.href) openItem(it, it.action.href);
                    else if (it.agent) openItem(it, `/runs?of=${encodeURIComponent(it.agent)}`);
                    else onNotice(it.action.says || it.title);
                  }}
                  className="focusable flex min-w-0 cursor-pointer flex-col text-left"
                >
                  <span className="text-[12px] font-medium text-fg sm:truncate" title={titleOf(it) || undefined}>{titleOf(it) || `${it.kind} on ${displayIn(names, it.agent)}`}</span>
                  {/* An ID is never cut on a phone: the line wraps to two lines (the agent and run come first), and the full line is the tooltip. */}
                  <span
                    className="truncate font-mono text-[9.5px] text-faint max-sm:line-clamp-2 max-sm:break-all max-sm:whitespace-normal"
                    title={[displayIn(names, attentionWorkload(it)), it.run ?? (it.job ? `job ${it.job}` : ""), saidPlainly(it.detail)].filter(Boolean).join(" · ")}
                  >
                    {[displayIn(names, attentionWorkload(it)), it.run ?? (it.job ? `job ${it.job}` : ""), budgetFigures(it) || saidPlainly(it.detail)].filter(Boolean).join(" · ")}
                  </span>
                  {checked[it.id] && (
                    <span className={`truncate text-[10.5px] ${checked[it.id].ok === true ? "text-ok" : checked[it.id].ok === false ? "text-err" : "text-faint"}`} title={JSON.stringify(checked[it.id].detail)}>
                      Read {checked[it.id].checked_at ? stamp(checked[it.id].checked_at) : "just now"}: {portHealthLine(checked[it.id])}
                    </span>
                  )}
                </button>
                {/* The agents and runs an L7 item links; links are not nested in the row's button. */}
                <AttentionLinks item={it} />
              </span>
              <span className="hidden shrink-0 items-center gap-2 sm:flex">
                {it.holds && <Tag tone={HOLDS_TONE[it.holds] ?? "warn"}>{HOLDS_LABEL[it.holds] ?? it.holds}</Tag>}
                {it.deadline && <span className={`tnum font-mono text-[10px] ${dl.overdue ? "text-err" : dl.soon ? "text-warn" : "text-faint"}`}>{dl.overdue ? dl.text : `${dl.text} left`}</span>}
                {/* No start time given, no age: the service does not know since when. */}
                {it.since && (
                  <span className="tnum font-mono text-[10px] text-faint" title={stamp(it.since)}>
                    {ago(it.age_s)} old
                  </span>
                )}
                <span className="tnum font-mono text-[10px] text-ghost">S{Math.round(it.severity)}/10</span>
              </span>
              {/* What clears it, in the backend's words, on the one button. */}
              <span className="flex shrink-0 gap-1.5">
                {dismissalOf(it) && (
                  <Allowed permission="approve">
                    <span className="shrink-0">
                      <Button size="sm" variant="solid" tone="neutral" loading={busy === it.id} onClick={() => act(dismissalOf(it)!)}>
                        Dismiss
                      </Button>
                    </span>
                  </Allowed>
                )}
                <Allowed permission={attentionPermission(it)} somewhere={attentionScoped(it)}>
                  <span className="shrink-0">
                    <Button
                      size="sm"
                      variant="solid"
                      tone={it.action.kind === "answer" || it.action.kind === "hold" || it.action.kind === "pause" || it.action.kind === "redirect" ? "warn" : it.action.kind === "kill" ? "err" : it.action.kind === "replay" || it.action.kind === "close" || it.action.kind === "resume" || it.action.kind === "lift" ? "ink" : "neutral"}
                      loading={busy === it.id}
                      onClick={() => act(it)}
                    >
                      {attentionVerb(it)}
                    </Button>
                  </span>
                </Allowed>
              </span>
            </div>
          );
        })}
        {items && items.length === 0 && !error && (
          <p className="px-3 py-3 text-[12px] text-faint">{noneOf(ownOnly, "Nothing is waiting on a person.")}</p>
        )}
      </div>
      {items && truncated && <p className="border-t border-line px-3 py-1.5 text-[11px] text-faint">More ended runs are on the Runs page.</p>}
      {items && notBuilt.length > 0 && (
        <p className="border-t border-line px-3 py-1.5 text-[11px] text-faint" data-not-built={notBuilt.join(",")}>
          Not built: {notBuilt.map((k) => NOT_BUILT_KIND[k] ?? k.replace(/_/g, " ")).join(", ")}
        </p>
      )}
    </section>
  );
}
