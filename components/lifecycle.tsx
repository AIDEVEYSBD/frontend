"use client";
import { Failure } from "./pending";
import { notBuiltDoorOf } from "@/lib/api/client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AgentHeader, ChooseAgentHeader } from "./agent-header";
import { DrillLink, DrillModal } from "./drill";
import { agentHref } from "@/lib/agent-link";
import { Button, Mono, Status, Tag } from "./ui";
import { Banner } from "./overlays";
import { Field, Input, Textarea } from "./forms";
import { Pick } from "./select";
import { DeployDialog, DeployedReceipt, GateConditions } from "./deploy-gate";
import { UnsupportedParts } from "./unsupported";
import { unsupportedHeading, unsupportedReason } from "@/lib/unsupported";
import { useDoorBuilt, useDoorOff } from "@/lib/use-doors";
import { CanaryPanel } from "./canary";
import { LineageView } from "./templates";
import { AutonomyPanel } from "./autonomy";
import { getLineage, type Lineage } from "@/lib/api/l8b";
import { hueFor } from "@/lib/hue";
import { soon } from "@/lib/soon";
import { useSession } from "@/lib/use-session";
import { DoorError } from "@/lib/api/l5";
import { listAgents, listVersions, type AgentSummary, type VersionView } from "@/lib/api/l2";
import {
  getAgentDetail,
  getBenchmark,
  gateRefusalOf,
  getLifecycle,
  listDeployments,
  listReviews,
  retire,
  retiredOf,
  retiredRefusalOf,
  rollback,
  submitReview,
  type AgentLifecycleDetail,
  type Benchmark,
  type Deployed,
  type Deployment,
  type DeploymentList,
  type GateRefusal,
  type Lifecycle,
  type Retired,
  type Retirement,
  type ReviewList,
  type RollbackResult,
  type Verdict,
} from "@/lib/api/l8";
import {
  authorsOf,
  benchmarkLine,
  overrideLine,
  retireProblem,
  retiredLine,
  reviewAccess,
  reviewRefusalText,
  rollbackProblem,
  rollbackTargets,
  shortDigest,
  spineHeadline,
  spineOf,
  verdictLabel,
  whenText,
  type Reviewer,
  type SpineStage,
} from "@/lib/lifecycle";

/**
 * An agent's lifecycle (phase 8), from design to retirement, each stage lit
 * only by its own record:
 *
 *   designed  the first saved version carrying the digest
 *   reviewed  the newest review of it approves it, by someone who did not author it
 *   approved  a production deploy of it whose conditions all held
 *   canary    a canary or shadow deployment of it beside production
 *   deployed  a production deployment of it
 *   retired   the agent's retirement
 *
 * The spine is drawn for one digest (the latest version's, or one
 * picked), with what production runs beside it, and where the digest stands
 * now (`current`: the furthest stage lit that still holds). Below: the
 * benchmark of what production runs; the reviews, and a review to sign (the
 * approve permission, and never by an author of the version); the
 * deployments per environment; a rollback to a version that ran in
 * production before, through every condition again, listing the runs of the
 * version rolled back from; the lineage of an agent cut from a template, with
 * the drift since (components/templates.tsx); and retirement, after which the
 * platform refuses its new runs, versions and deploys and its records stay
 * readable. Every door is the backend's (lib/api/l8.ts, lib/api/l8b.ts).
 */

const STAGE_TONE: Record<SpineStage["tone"], { dot: string; text: string }> = {
  ok: { dot: "border-ok bg-ok", text: "text-fg" },
  warn: { dot: "border-warn bg-warn", text: "text-fg" },
  err: { dot: "border-err bg-err", text: "text-fg" },
  neutral: { dot: "border-line-strong bg-surface", text: "text-faint" },
  // Lit by its own record, which no longer holds (a canary that ended): what happened, not where the digest stands.
  past: { dot: "border-ok bg-surface", text: "text-dim" },
};

/** The spine: six stages, lit only by their records, with who and when. Presentational, so tests render it from a captured spine. */
export function SpineView({ lifecycle }: { lifecycle: Lifecycle }) {
  const stages = spineOf(lifecycle);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[12.5px] leading-[1.55] text-dim">{spineHeadline(lifecycle)}</p>
      <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {stages.map((st, i) => {
          const tone = STAGE_TONE[st.tone];
          return (
            <li
              key={st.stage}
              aria-current={st.now ? "step" : undefined}
              className={`flex min-w-0 flex-col gap-1 rounded-md border px-3 py-2 ${st.now ? "border-fg bg-surface" : st.lit ? "border-line-strong bg-surface" : "border-dashed border-line bg-canvas"}`}
              title={st.lit ? (st.now ? "Where this digest stands now" : undefined) : `Dark: waiting on ${st.needs}`}
            >
              <span className="flex items-center gap-2">
                <span className={`size-2.5 shrink-0 rounded-[3px] border ${tone.dot}`} aria-hidden />
                <span className={`text-[12.5px] font-semibold ${tone.text}`}>{st.label}</span>
                {st.now && <Tag tone="ink">now</Tag>}
                <span className="grow" />
                <Mono className="text-[9.5px] text-ghost">{i + 1}</Mono>
              </span>
              {st.lit ? (
                <>
                  {st.who && <span className="text-[10.5px] leading-[1.45] text-dim">{st.who}</span>}
                  {st.note && <span className={`text-[10.5px] leading-[1.45] ${st.tone === "warn" ? "text-warn" : st.tone === "err" ? "text-err" : st.tone === "past" ? "text-dim" : "text-faint"}`}>{st.note}</span>}
                </>
              ) : (
                <span className="text-[10.5px] leading-[1.45] text-ghost">{st.note || `waiting on ${st.needs}`}</span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The benchmark of what production runs. Presentational. */
export function BenchmarkView({ benchmark, agent }: { benchmark: Benchmark | null; agent: string }) {
  if (!benchmark)
    return (
      <p className="text-[12px] text-faint">
        No eval of {agent} is on record:{" "}
        <Link href={`/evals?agent=${encodeURIComponent(agent)}`} className="focusable rounded-sm font-medium text-fg underline">
          run one
        </Link>
        .
      </p>
    );
  // An incomplete evaluation (a case could not run or was not graded) is not judged against its threshold: never shown as met or under.
  const tone = benchmark.incomplete ? "warn" : benchmark.passed_threshold === true ? "ok" : benchmark.passed_threshold === false ? "err" : "neutral";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="tnum text-[18px] font-semibold text-fg">{benchmark.score !== null ? benchmark.score.toFixed(3) : "—"}</span>
      <span>
        <Status tone={tone}>{benchmark.incomplete ? "incomplete: not judged against its threshold" : benchmark.passed_threshold === true ? "at or above its threshold" : benchmark.passed_threshold === false ? "under its threshold" : benchmark.threshold === null ? "no threshold" : "not judged"}</Status>
      </span>
      {!benchmark.matches_deployed && <Tag tone="warn">not what production runs</Tag>}
      <span className="min-w-0 text-[11.5px] text-dim">{benchmarkLine(benchmark)}</span>
      <Mono className="text-[10px] text-faint">
        {benchmark.id} · {whenText(benchmark.at)}
      </Mono>
    </div>
  );
}

/** The reviews, newest first. Presentational. */
export function ReviewsView({ list }: { list: ReviewList }) {
  if (!list.reviews.length) return <p className="text-[12px] text-faint">No policy review on record.</p>;
  return (
    <ul className="flex flex-col overflow-hidden rounded-md border border-line">
      {list.reviews.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-line px-3 py-2 last:border-b-0">
          <Status tone={r.verdict === "approved" ? "ok" : "warn"}>{verdictLabel(r.verdict)}</Status>
          <span className="text-[12px] font-medium text-fg">{r.by}</span>
          <Mono className="text-[10.5px] text-dim">
            {r.version !== null ? `version ${r.version}` : "a version"} · {shortDigest(r.digest)}
          </Mono>
          <span className="text-[10.5px] text-faint">{whenText(r.at)}</span>
          {r.note && <span className="w-full text-[11.5px] leading-[1.5] text-dim">{r.note}</span>}
          {r.authors.length > 0 && <span className="w-full text-[10px] text-ghost">authored by {r.authors.join(", ")}</span>}
        </li>
      ))}
    </ul>
  );
}

const ENV_ORDER = (env: string) => (env === "production" ? 0 : 1);

/** One deployment row in a line. */
function DeploymentRow({ d }: { d: Deployment }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-line px-3 py-2 last:border-b-0">
      <Tag tone={d.kind === "rollback" ? "warn" : "neutral"}>{d.kind}</Tag>
      <span className="text-[12px] font-medium text-fg">version {d.version ?? "?"}</span>
      <Mono className="text-[10.5px] text-dim">{shortDigest(d.digest)}</Mono>
      {d.current && <Status tone="ok">runs now</Status>}
      <span className="text-[10.5px] text-faint">
        by {d.by} · {whenText(d.at)}
      </span>
      {d.previous && <span className="text-[10.5px] text-faint">replaced version {d.previous.version ?? "?"}{d.previous.adopted ? " (deployed before deployments were recorded)" : ""}</span>}
      {d.reason && <span className="w-full text-[11.5px] text-dim">Reason: {d.reason}</span>}
      {d.override && <span className="w-full text-[11px] text-warn">{overrideLine(d.override)}</span>}
      {d.flagged.length > 0 && (
        <span className="flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px]">
          <span className="text-faint">{d.flagged.length} run{d.flagged.length === 1 ? "" : "s"} of version {d.previous?.version ?? "?"} listed for review:</span>
          {d.flagged.map((r) => (
            <DrillLink key={r} href={`/runs?id=${encodeURIComponent(r)}`} className="focusable rounded-sm font-mono text-dim hover:underline">
              {r}
            </DrillLink>
          ))}
        </span>
      )}
      <Mono className="w-full text-[9.5px] text-ghost">
        <span className="whitespace-nowrap">{d.id}</span>
        {d.decision ? <>{" · "}<span className="whitespace-nowrap">decision {d.decision}</span></> : null}
        {d.eval_run ? <>{" · "}<span className="whitespace-nowrap">eval {d.eval_run}</span></> : null}
        {d.review ? <>{" · "}<span className="whitespace-nowrap">review {d.review}</span></> : null}
      </Mono>
    </li>
  );
}

/** The deployments, per environment, what runs in each now first. Presentational. */
export function DeploymentsView({ list }: { list: DeploymentList }) {
  const envs = [...new Set([...Object.keys(list.current), ...list.deployments.map((d) => d.environment)])].sort((a, b) => ENV_ORDER(a) - ENV_ORDER(b) || a.localeCompare(b));
  return (
    <div className="flex flex-col gap-3">
      {list.adopted && (
        <Banner tone="neutral" title={`Production runs version ${list.adopted.version ?? "?"}`}>
          Deployed before deployments were recorded.
        </Banner>
      )}
      {!envs.length && !list.adopted && <p className="text-[12px] text-faint">Never deployed.</p>}
      {envs.map((env) => {
        const rows = list.deployments.filter((d) => d.environment === env);
        const now = list.current[env];
        return (
          <div key={env} className="flex flex-col gap-1.5">
            <span className="flex items-center gap-2">
              <span className="text-[12px] font-semibold text-fg">{env}</span>
              {now ? <Mono className="text-[10.5px] text-dim">runs version {now.version ?? "?"} ({shortDigest(now.digest)})</Mono> : <span className="text-[10.5px] text-faint">nothing current</span>}
              {env === "canary" || env === "shadow" ? (
                <span className="text-[10.5px] text-faint">
                  {env === "shadow" ? "mirrored beside production in shadow mode" : "a share of new starts beside production"}
                </span>
              ) : (
                env !== "production" && <span className="text-[10.5px] text-faint">a record only; nothing runs it</span>
              )}
            </span>
            <ul className="flex flex-col overflow-hidden rounded-md border border-line">
              {rows.map((d) => (
                <DeploymentRow key={d.id} d={d} />
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** A rollback's receipt: what runs again, and the runs it flagged for review. Presentational. */
export function RollbackReceipt({ r }: { r: RollbackResult }) {
  return (
    <Banner tone="warn" title={`Rolled back to version ${r.to.version ?? "?"}`}>
      {`From version ${r.from.version ?? "?"}${r.by ? ` by ${r.by}` : ""}: ${r.reason} · ${r.count ? `${r.count} run${r.count === 1 ? "" : "s"} listed for review` : "no run to list"}`}
      {r.flagged.length > 0 && (
        <span className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5">
          {r.flagged.map((run) => (
            <DrillLink key={run} href={`/runs?id=${encodeURIComponent(run)}`} className="focusable rounded-sm font-mono text-[10.5px] text-fg underline">
              {run}
            </DrillLink>
          ))}
        </span>
      )}
      <span className="mt-0.5 block font-mono text-[10px] text-faint">
        deployment {r.deployment.id}
        {r.audit_id !== null ? ` · audit event #${r.audit_id}` : ""}
      </span>
    </Banner>
  );
}

/** A retirement wherever it is shown. Presentational. */
export function RetiredView({ retired, cancelled = [] }: { retired: Retired; cancelled?: string[] }) {
  return (
    <Banner tone="neutral" title="Retired">
      {retiredLine(retired)}
      {retired.replacement && (
        <>
          {" "}
          <DrillLink href={agentHref(retired.replacement)} className="focusable rounded-sm font-medium text-fg underline">
            Its replacement, {retired.replacement}
          </DrillLink>
          .
        </>
      )}
      {cancelled.length > 0 && <span className="mt-0.5 block text-[11px] text-faint">{cancelled.length} queued job{cancelled.length === 1 ? " was" : "s were"} cancelled with the reason.</span>}
      {retired.id && <span className="mt-0.5 block font-mono text-[10px] text-faint">retirement {retired.id}</span>}
    </Banner>
  );
}

/* ═══════════════════ the forms ═══════════════════ */

/** Versions as picker options, newest first, one per digest (two saves of the same document are one digest): the newest version that carries it. */
function versionChoices(versions: readonly VersionView[]): { value: string; label: string }[] {
  const seen = new Set<string>();
  const out: { value: string; label: string }[] = [];
  for (const v of [...versions].sort((a, b) => b.version - a.version)) {
    if (!v.digest || seen.has(v.digest)) continue;
    seen.add(v.digest);
    out.push({ value: v.digest, label: `version ${v.version} · ${shortDigest(v.digest)}${v.deployed ? " · deployed" : ""}` });
  }
  return out;
}

/** The footer of a form drawn in a modal: Cancel (solid red) and the form's own button. */
function FormFoot({ onCancel, busy, children }: { onCancel: () => void; busy: boolean; children: React.ReactNode }) {
  return (
    <span className="flex items-center justify-end gap-2 border-t border-line pt-3">
      <Button size="sm" variant="solid" tone="err" onClick={onCancel} disabled={busy}>
        Cancel
      </Button>
      {children}
    </span>
  );
}

function ReviewForm({ agent, versions, defaultDigest, role, who, onDone, onCancel }: { agent: string; versions: VersionView[]; defaultDigest: string; role: string; who: Reviewer | null; /** The review was signed: what was recorded, in a line. */ onDone: (said: string) => void; onCancel: () => void }) {
  const [digest, setDigest] = useState(defaultDigest);
  const [verdict, setVerdict] = useState<Verdict>("approved");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [seed, setSeed] = useState(defaultDigest);
  if (seed !== defaultDigest) {
    setSeed(defaultDigest);
    setDigest(defaultDigest);
  }
  const access = reviewAccess(who, authorsOf(versions, digest), role);
  const options = versionChoices(versions);
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="The version reviewed">
          <Pick value={digest} onChange={setDigest} options={options.length ? options : [{ value: digest, label: shortDigest(digest) }]} />
        </Field>
        <Field label="Verdict">
          <span className="flex h-9 items-center gap-4">
            {(["approved", "changes_requested"] as Verdict[]).map((v) => (
              <label key={v} className="flex cursor-pointer items-center gap-1.5 text-[12px] text-fg">
                <input type="radio" name={`af-verdict-${agent}`} checked={verdict === v} onChange={() => setVerdict(v)} disabled={busy} />
                {verdictLabel(v)}
              </label>
            ))}
          </span>
        </Field>
      </div>
      <Field label="Note" hint="For a change request, say what to change.">
        <Textarea rows={2} value={note} onChange={setNote} disabled={busy} />
      </Field>
      {!access.ok && <span className="text-[11.5px] text-warn">{access.reason}</span>}
      {error && (
        <Banner tone="err" title="The review was refused">
          {error}
        </Banner>
      )}
      <FormFoot onCancel={onCancel} busy={busy}>
        <Button
          size="sm"
          variant="solid"
          tone="ink"
          permission="approve"
          disabled={!access.ok || !digest}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              const r = await submitReview(agent, { digest, verdict, note: note.trim() });
              setNote("");
              onDone(`${verdictLabel(r.verdict)} by ${r.by}, version ${r.version ?? "?"}.`);
            } catch (e) {
              setError(e instanceof DoorError ? reviewRefusalText(e) : (e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Sign review
        </Button>
      </FormFoot>
    </div>
  );
}

function RollbackForm({ agent, list, onDone, onCancel }: { agent: string; list: DeploymentList; onDone: (r: RollbackResult) => void; onCancel: () => void }) {
  const targets = rollbackTargets(list);
  const [to, setTo] = useState<number | null>(targets[0]?.version ?? null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [gate, setGate] = useState<GateRefusal | null>(null);
  const [tried, setTried] = useState(false);
  if (!targets.length) return <p className="p-4 text-[12px] text-faint">Nothing to roll back to: no other version has run in production.</p>;
  const problem = rollbackProblem(to, reason);
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Reinstate">
          <Pick
            value={to === null ? "" : String(to)}
            onChange={(v) => setTo(v ? Number(v) : null)}
            options={targets.map((t) => ({ value: String(t.version), label: `version ${t.version} · ${shortDigest(t.digest)} · ${t.how} ${whenText(t.at)}` }))}
          />
        </Field>
        <Field label="Reason" error={tried && !reason.trim() ? "A rollback needs a reason." : undefined}>
          <Input value={reason} onChange={setReason} placeholder="What the version rolled back from got wrong" />
        </Field>
      </div>
      {tried && problem && <span className="text-[11px] text-err">{problem}</span>}
      {error && (<span className="text-[11.5px] text-err">{error}</span>)}
      {gate && <GateConditions refusal={gate} agent={agent} />}
      <FormFoot onCancel={onCancel} busy={busy}>
        <Button
          size="sm"
          variant="solid"
          tone="warn"
          permission="deploy"
          loading={busy}
          onClick={async () => {
            setTried(true);
            if (problem || to === null) return;
            setBusy(true);
            setError("");
            setGate(null);
            try {
              onDone(await rollback(agent, { to_version: to, reason: reason.trim() }));
              setReason("");
              setTried(false);
            } catch (e) {
              const gone = retiredRefusalOf(e);
              const held = gateRefusalOf(e);
              if (held && !gone) setGate(held);
              setError(gone ? retiredLine(gone) : held ? `Version ${to} is not reinstated: ${held.unmet.map((u) => u.condition.replace(/_/g, " ")).join(", ")} ${held.unmet.length === 1 ? "does" : "do"} not hold.` : (e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Roll back
        </Button>
      </FormFoot>
    </div>
  );
}

function RetireForm({ agent, others, onDone, onCancel }: { agent: string; others: string[]; onDone: (r: Retirement) => void; onCancel: () => void }) {
  // Retiring is offered only while its address is built (GET /api/doors); unknown leaves the form, and a press hears the answer.
  const retireDoor = useDoorOff("POST", "/api/agents/{agent}/retire");
  const [reason, setReason] = useState("");
  const [replacement, setReplacement] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tried, setTried] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const problem = retireProblem(agent, reason, replacement, others);
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Reason" error={tried && !reason.trim() ? "A retirement needs a reason." : undefined}>
          <Input value={reason} onChange={setReason} placeholder="Why it no longer runs" />
        </Field>
        <Field label="Replacement (optional)">
          <Pick value={replacement} onChange={setReplacement} options={[{ value: "", label: "No replacement" }, ...others.map((o) => ({ value: o, label: o }))]} />
        </Field>
      </div>
      {tried && problem && <span className="text-[11px] text-err">{problem}</span>}
      {error && (<span className="text-[11.5px] text-err">{error}</span>)}
      <FormFoot onCancel={onCancel} busy={busy}>
        <Button
          size="sm"
          variant="solid"
          tone="err"
          permission="deploy"
          loading={busy}
          disabled={retireDoor.off}
          title={retireDoor.why}
          onClick={async () => {
            setTried(true);
            if (problem) return;
            // One click asks; the second, within three seconds, retires.
            if (!confirm) {
              setConfirm(true);
              setTimeout(() => setConfirm(false), 3000);
              return;
            }
            setBusy(true);
            setError("");
            try {
              onDone(await retire(agent, { reason: reason.trim(), ...(replacement ? { replacement } : {}) }));
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
              setConfirm(false);
            }
          }}
        >
          {confirm ? "Click again to retire" : "Retire"}
        </Button>
      </FormFoot>
    </div>
  );
}

/* ═══════════════════ one agent ═══════════════════ */

function Section({ id, title, meta, children }: { id?: string; title: string; meta?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="flex scroll-mt-4 flex-col overflow-hidden rounded-md border border-line bg-surface">
      <div data-hue={hueFor(title.toLowerCase())} className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-4 py-2">
        <span className="text-[12.5px] font-semibold text-fg">{title}</span>
        {meta && <span className="text-[11px] text-faint">{meta}</span>}
      </div>
      <div className="flex flex-col gap-3 p-4">{children}</div>
    </section>
  );
}

interface Loaded {
  detail: AgentLifecycleDetail | null;
  lifecycle: Lifecycle | null;
  reviews: ReviewList | null;
  deployments: DeploymentList | null;
  benchmark: Benchmark | null;
  versions: VersionView[];
  /** An agent cut from a template: its lineage and drift; null for one made by hand. */
  lineage: Lineage | null;
  error: string;
  /** Why the reviews, the deployments, the benchmark, the versions and the lineage were not read, when they were not: each is shown in its own section, never as an empty one. */
  failed: { reviews: string; deployments: string; benchmark: string; versions: string; lineage: string };
}

function AgentLifecycle({ agent, digest }: { agent: string; digest: string | null }) {
  const router = useRouter();
  const { session } = useSession();
  const [data, setData] = useState<Loaded | null>(null);
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [deployAsk, setDeployAsk] = useState(false);
  const [deployed, setDeployed] = useState<Deployed | null>(null);
  const [rolled, setRolled] = useState<RollbackResult | null>(null);
  const [retirement, setRetirement] = useState<Retirement | null>(null);
  /** The action open in a dialog over the page: sign a review, roll back, or retire. */
  const [ask, setAsk] = useState<"review" | "rollback" | "retire" | null>(null);
  /** What the last review signed here recorded, in a line. */
  const [reviewed, setReviewed] = useState("");

  const load = useCallback(async () => {
    const [detail, lifecycle, reviews, deployments, benchmark, versions] = await Promise.allSettled([
      getAgentDetail(agent),
      getLifecycle(agent, digest ?? undefined),
      listReviews(agent),
      listDeployments(agent),
      getBenchmark(agent),
      listVersions(agent),
    ]);
    const val = <T,>(r: PromiseSettledResult<T>): T | null => (r.status === "fulfilled" ? r.value : null);
    const why = <T,>(r: PromiseSettledResult<T>): string => (r.status === "rejected" ? (r.reason as Error).message : "");
    const firstError = [detail, lifecycle].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    // Only an agent cut from a template has a lineage to read; a lineage that could not be read says so, never "made by hand".
    let lineage: Lineage | null = null;
    let lineageFailed = "";
    if (val(detail)?.lineage) {
      try {
        lineage = await getLineage(agent);
      } catch (e) {
        lineageFailed = (e as Error).message;
      }
    }
    setData({
      detail: val(detail),
      lifecycle: val(lifecycle),
      reviews: val(reviews),
      deployments: val(deployments),
      benchmark: val(benchmark),
      versions: val(versions)?.versions ?? [],
      lineage,
      error: firstError ? (firstError.reason as Error).message : "",
      failed: { reviews: why(reviews), deployments: why(deployments), benchmark: why(benchmark), versions: why(versions), lineage: lineageFailed },
    });
  }, [agent, digest]);

  useEffect(() => soon(load), [load]);
  /** Why the other agents were not read: the retirement form then offers no replacement, and says why. */
  const [agentsError, setAgentsError] = useState("");
  useEffect(() => {
    listAgents()
      .then((a) => {
        setAgents(a);
        setAgentsError("");
      })
      .catch((e) => {
        setAgents([]);
        setAgentsError((e as Error).message);
      });
  }, []);

  const who: Reviewer | null = session ? { name: session.name, email: session.email, sub: session.sub, roles: session.roles, appRoles: session.appRoles, groups: session.groups } : null;
  const retired = data?.lifecycle?.retired ?? data?.detail?.retired ?? null;
  const spineDigest = data?.lifecycle?.digest ?? "";
  const versionOptions = useMemo(() => versionChoices(data?.versions ?? []), [data?.versions]);
  const others = agents.filter((a) => a.id !== agent && !retiredOf(a.retired)).map((a) => a.id);
  const latest = data?.detail?.version ?? null;
  const unsupported = data?.detail?.unsupported ?? [];
  // A review is offered only while its address is built (GET /api/doors); unknown leaves the form, and a press hears the answer.
  const reviewBuilt = useDoorBuilt("POST", "/api/agents/{agent}/reviews");
  // Retiring is offered only while its address is built; the dialog's own button says the same.
  const retireDoor = useDoorOff("POST", "/api/agents/{agent}/retire");
  const closeAsk = () => setAsk(null);
  const retireOpener = (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-[12px] text-dim">Refuses new runs, versions and deploys; running ones finish.</span>
      <span className="grow" />
      <Button size="sm" variant="solid" tone="err" permission="deploy" disabled={retireDoor.off} title={retireDoor.why} onClick={() => setAsk("retire")}>
        Retire {agent}…
      </Button>
    </span>
  );

  return (
    <div className="flex flex-col gap-4">
      <AgentHeader
        tab="versions"
        id={agent}
        agent={data?.detail ? { ...data.detail, retired } : null}
        actions={
          <Button size="sm" variant="solid" tone="ink" permission="deploy" disabled={Boolean(retired) || latest === null} title={unsupported.length ? `${unsupportedReason(unsupported)}; staging takes it` : undefined} onClick={() => setDeployAsk(true)}>
            Deploy version {latest ?? "?"}…
          </Button>
        }
      >
        Stages, reviews, deployments, rollback and retirement.
      </AgentHeader>

      {unsupported.length > 0 && <UnsupportedParts parts={unsupported} heading={unsupportedHeading(data?.detail?.version, data?.detail?.deployed_version)} />}

      {/* What the header's buttons were: the pages that hold this agent's other records. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {data?.detail && (
          <span className="text-[11.5px] text-dim">
            Latest save version {data.detail.version ?? "?"} ({shortDigest(data.detail.digest)}) ·{" "}
            {data.detail.deployed_version !== null ? `production runs version ${data.detail.deployed_version} (${shortDigest(data.detail.deployed_digest)})` : "nothing deployed to production"}
          </span>
        )}
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" href={`/evals?agent=${encodeURIComponent(agent)}`}>
          Evaluations
        </Button>
        <Button size="sm" variant="solid" tone="neutral" href={`/attestations?agent=${encodeURIComponent(agent)}`}>
          Attestations
        </Button>
        <Button size="sm" variant="solid" tone="neutral" href={`/policy?simulate=${encodeURIComponent(agent)}#simulate`}>
          Simulate policy
        </Button>
      </div>

      {deployAsk && latest !== null && (
        <DeployDialog
          agent={agent}
          version={latest}
          label={`version ${latest} of ${agent}`}
          unsupported={unsupported}
          onClose={() => setDeployAsk(false)}
          onDeployed={(d) => {
            setDeployed(d);
            load();
          }}
        />
      )}
      {data?.error && (
        <Banner tone="err" title={`Could not read the lifecycle of ${agent}`}>
          {data.error}
        </Banner>
      )}
      {retired && <RetiredView retired={retired} cancelled={retirement?.cancelled_jobs ?? []} />}
      {deployed && !deployAsk && <DeployedReceipt d={deployed} />}

      {/* With the agent unread, the failure above is said once and no panel calls an unread record empty. */}
      {data?.error && !data.detail && !data.lifecycle ? <>
        {[
          { title: "Spine", meta: "each stage lit only by its own record" },
          { title: "Autonomy tier", meta: "its tier and the controls it lacks" },
          { title: "Benchmark", meta: "the latest eval of what production runs" },
          { title: "Policy reviews", meta: "a reviewer never reviews a version they saved" },
          { title: "Deployments", meta: "per environment; production is what runs" },
        ].map((x) => (
          <Section key={x.title} title={x.title} meta={x.meta}>
            <p className="text-[12px] text-faint">Not read.</p>
          </Section>
        ))}
        <Section title="Retirement" meta="refuses new work everywhere; its records stay">
          {retireOpener}
        </Section>
      </> : <>
      <Section title="Spine" meta="each stage lit only by its own record">
        {data?.failed.versions && <Failure what="The versions could not be read" message={data.failed.versions} />}
        {versionOptions.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-faint">Drawn for</span>
            <div className="w-full sm:w-80">
              <Pick
                value={spineDigest}
                onChange={(d) => router.push(`/lifecycle?agent=${encodeURIComponent(agent)}${d ? `&digest=${encodeURIComponent(d)}` : ""}`, { scroll: false })}
                options={versionOptions}
              />
            </div>
          </div>
        )}
        {data?.lifecycle ? <SpineView lifecycle={data.lifecycle} /> : <p className="text-[12px] text-faint">{data ? "No spine to draw." : "Reading the lifecycle…"}</p>}
      </Section>

      <Section id="autonomy" title="Autonomy tier" meta="its tier and the controls it lacks">
        <AutonomyPanel agent={agent} tick={deployed ? 1 : 0} />
      </Section>

      <Section title="Benchmark" meta="the latest eval of what production runs">
        {data?.failed.benchmark ? <Failure what="The benchmark could not be read" message={data.failed.benchmark} /> : data ? <BenchmarkView benchmark={data.benchmark} agent={agent} /> : <p className="text-[12px] text-faint">Reading…</p>}
      </Section>

      <Section id="reviews" title="Reviews" meta={data?.reviews ? `${data.reviews.count} on record · role "${data.reviews.role}", never the author` : undefined}>
        {data?.failed.reviews && <Failure what="The reviews could not be read" message={data.failed.reviews} />}
        {reviewed && <span className="text-[11.5px] text-ok">{reviewed}</span>}
        {data?.reviews && <ReviewsView list={data.reviews} />}
        {data && !retired && !notBuiltDoorOf(data.failed.reviews) && reviewBuilt !== false && (
          <span className="flex justify-end">
            <Button size="sm" variant="solid" tone="ink" permission="approve" onClick={() => setAsk("review")}>
              Sign a review…
            </Button>
          </span>
        )}
      </Section>

      <Section id="deployments" title="Deployments" meta="per environment; production is what runs">
        {data?.deployments ? <DeploymentsView list={data.deployments} /> : data?.failed.deployments ? <Failure what="The deployments could not be read" message={data.failed.deployments} /> : <p className="text-[12px] text-faint">{data ? "No deployments on record." : "Reading…"}</p>}
        {rolled && <RollbackReceipt r={rolled} />}
        {data?.deployments && !retired && (rollbackTargets(data.deployments).length ? (
          <span className="flex justify-end">
            <Button size="sm" variant="solid" tone="warn" permission="deploy" onClick={() => setAsk("rollback")}>
              Roll back production…
            </Button>
          </span>
        ) : (
          <p className="text-[12px] text-faint">Nothing to roll back to: no other version has run in production.</p>
        ))}
      </Section>

      <Section id="canary" title="Canary and shadow" meta="a share of starts, or a shadow mirror">
        {data ? (
          <CanaryPanel agent={agent} versions={data.versions} production={data.detail?.deployed_version ?? null} retired={Boolean(retired)} onChanged={load} />
        ) : (
          <p className="text-[12px] text-faint">Reading…</p>
        )}
      </Section>

      {(data?.lineage || data?.failed.lineage) && (
        <Section id="lineage" title="Lineage" meta="the certified template it was cut from, and the drift since">
          {data.lineage ? <LineageView lineage={data.lineage} /> : <Failure what="The lineage could not be read" message={data.failed.lineage} />}
        </Section>
      )}

      <Section title="Retirement" meta="refuses new work everywhere; its records stay">
        {agentsError && !retired && <Failure what="The other agents could not be read" message={agentsError} />}
        {retired ? (
          <p className="text-[12px] text-faint">Retired {whenText(retired.at)}; save its document as a new agent to continue.</p>
        ) : (
          retireOpener
        )}
      </Section>
      </>}

      {ask === "review" && data && (
        <DrillModal title="Sign a review" subtitle={`${agent} · never by an author of the version`} size="md" onClose={closeAsk}>
          <ReviewForm
            agent={agent}
            versions={data.versions}
            defaultDigest={spineDigest || data.detail?.digest || ""}
            role={data.reviews?.role ?? "policy-reviewer"}
            who={who}
            onCancel={closeAsk}
            onDone={(said) => {
              setReviewed(said);
              setAsk(null);
              load();
            }}
          />
        </DrillModal>
      )}
      {ask === "rollback" && data?.deployments && (
        <DrillModal title="Roll back production" subtitle="Reinstates an earlier production version; every condition is checked again." size="lg" onClose={closeAsk}>
          <RollbackForm
            agent={agent}
            list={data.deployments}
            onCancel={closeAsk}
            onDone={(r) => {
              setRolled(r);
              setAsk(null);
              load();
            }}
          />
        </DrillModal>
      )}
      {ask === "retire" && (
        <DrillModal title={`Retire ${agent}`} subtitle="Refuses new runs, versions and deploys; running ones finish." size="md" onClose={closeAsk}>
          <RetireForm
            agent={agent}
            others={others}
            onCancel={closeAsk}
            onDone={(r) => {
              setRetirement(r);
              setAsk(null);
              load();
            }}
          />
        </DrillModal>
      )}
    </div>
  );
}

/* ═══════════════════ every agent ═══════════════════ */

/** One agent's standing, from the registry row the list already holds; "Go to page" opens its versions. */
function IndexPeek({ a }: { a: AgentSummary }) {
  const retired = retiredOf(a.retired);
  const deployedV = a.deployed_version ?? null;
  const cell = "flex min-w-0 flex-col gap-1 bg-surface px-4 py-2.5";
  return (
    <div className="flex flex-col gap-3 p-4">
      {a.description && <p className="max-w-[100ch] text-[12.5px] leading-[1.6] text-dim">{a.description}</p>}
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-3">
        <div className={cell}>
          <span className="text-[10.5px] text-faint">Production runs</span>
          <span className="flex flex-wrap items-center gap-2 text-[12.5px] text-fg">
            {deployedV !== null ? `Version ${deployedV}` : <span className="text-dim">Nothing deployed</span>}
            {deployedV !== null && a.deployed_digest && <Mono className="text-[10.5px] text-faint">{shortDigest(a.deployed_digest)}</Mono>}
          </span>
        </div>
        <div className={cell}>
          <span className="text-[10.5px] text-faint">Latest save</span>
          <span className="flex flex-wrap items-center gap-2 text-[12.5px] text-fg">
            {typeof a.version === "number" ? `Version ${a.version}` : <span className="text-dim">—</span>}
            {a.digest && <Mono className="text-[10.5px] text-faint">{shortDigest(a.digest)}</Mono>}
          </span>
        </div>
        <div className={cell}>
          <span className="text-[10.5px] text-faint">State</span>
          <span className="flex flex-wrap items-center gap-2">
            {retired ? <Status tone="neutral">Retired</Status> : deployedV !== null ? <Status tone="ok">Deployed</Status> : <Status tone="neutral">Not deployed</Status>}
            {!retired && <Tag>{a.autonomy ? `declares ${a.autonomy}` : "declares no tier"}</Tag>}
          </span>
        </div>
      </div>
      {!retired && typeof a.version === "number" && deployedV !== null && a.version !== deployedV && <p className="text-[11.5px] text-warn">Draft version {a.version} saved since production&rsquo;s version {deployedV}.</p>}
      {retired && <p className="text-[11.5px] leading-[1.55] text-faint">{retiredLine(retired)}</p>}
    </div>
  );
}

/** Every agent, with where it stands: the latest save, what production runs, retired. */
export function LifecycleIndexView({ agents }: { agents: AgentSummary[] }) {
  if (!agents.length) return <p className="text-[12px] text-faint">No agent is saved yet.</p>;
  return (
    <ul className="af-list af-list-tall flex flex-col rounded-md border border-line bg-surface">
      {agents.map((a) => {
        const retired = retiredOf(a.retired);
        const deployedV = a.deployed_version ?? null;
        return (
          <li key={a.id} className="border-b border-line last:border-b-0">
            <DrillLink
              href={`/lifecycle?agent=${encodeURIComponent(a.id)}`}
              title={a.name}
              subtitle={<span className="font-mono">{a.id}</span>}
              size="lg"
              modal={() => <IndexPeek a={a} />}
              className="focusable flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5 hover:bg-raise/40"
            >
              <span className={`text-[13px] font-semibold ${retired ? "text-dim" : "text-fg"}`}>{a.name}</span>
              <Mono className="text-[10.5px] text-faint">{a.id}</Mono>
              {retired ? (
                <Status tone="neutral">Retired</Status>
              ) : deployedV !== null ? (
                <Status tone="ok">Production runs version {deployedV}</Status>
              ) : (
                <Status tone="neutral">Not deployed</Status>
              )}
              {!retired && a.version !== null && a.version !== undefined && deployedV !== null && a.version !== deployedV && <Tag tone="warn">draft version {a.version}</Tag>}
              {!retired && <Tag>{a.autonomy ? `declares ${a.autonomy}` : "declares no tier"}</Tag>}
              <span className="grow" />
              {retired && <span className="text-[11px] text-faint">{retired.reason}{retired.replacement ? ` · replaced by ${retired.replacement}` : ""}</span>}
            </DrillLink>
          </li>
        );
      })}
    </ul>
  );
}

function LifecycleIndex() {
  const [agents, setAgents] = useState<AgentSummary[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    listAgents()
      .then(setAgents)
      .catch((e: Error) => {
        setAgents([]);
        setError(e.message);
      });
  }, []);
  return (
    <div className="flex flex-col gap-4">
      <ChooseAgentHeader title="Versions">
        Choose an agent to open its versions.
      </ChooseAgentHeader>
      {error && (
        <Banner tone="err" title="Could not read the registry">
          {error}
        </Banner>
      )}
      {agents === null && !error ? <p className="text-[12px] text-faint">Reading the registry…</p> : error ? (
        <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface">
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-4 py-2">
            <span className="text-[12.5px] font-semibold text-fg">Agents</span>
            <span className="text-[11px] text-faint">the latest save, what production runs, retired</span>
          </div>
          <p className="px-4 py-5 text-[12px] leading-[1.55] text-faint">Not read.</p>
        </section>
      ) : <LifecycleIndexView agents={agents ?? []} />}
    </div>
  );
}

function LifecyclePage() {
  const params = useSearchParams();
  const agent = params.get("agent");
  const digest = params.get("digest");
  return (
    <div className="mx-auto w-full max-w-[1520px] px-5 py-7" data-hue="blue">
      {agent ? <AgentLifecycle key={`${agent}:${digest ?? ""}`} agent={agent} digest={digest} /> : <LifecycleIndex />}
    </div>
  );
}

export function LifecycleView() {
  return (
    <Suspense>
      <LifecyclePage />
    </Suspense>
  );
}
