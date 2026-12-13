"use client";

import Link from "next/link";
import { DrillLink } from "./drill";
import { agentHref } from "@/lib/agent-link";
import { Mono, Status, Tag } from "./ui";
import { Banner } from "./overlays";
import { type AgentSummary } from "@/lib/api/l2";
import { retiredOf, type Benchmark, type Deployment, type DeploymentList, type Lifecycle, type Retired, type ReviewList, type RollbackResult } from "@/lib/api/l8";
import { benchmarkLine, overrideLine, retiredLine, shortDigest, spineHeadline, spineOf, verdictLabel, whenText, type SpineStage } from "@/lib/lifecycle";

/**
 * The native lifecycle's presentational views (phase 8). The /lifecycle page and its forms left the console in Wave 3
 * (W3-shell-04: the address redirects to /workloads). What stays: `DeploymentsView`, which a run's flags draw
 * (components/run-flags.tsx), and the views the native contract tests render from captured records (the spine, the
 * benchmark, the reviews, a rollback's receipt, a retirement, the agents index). Every record is the backend's
 * (lib/api/l8.ts).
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
