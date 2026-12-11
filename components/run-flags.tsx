"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Banner } from "./overlays";
import { Mono, Tag } from "./ui";
import { DrillLink } from "./drill";
import { Failure } from "./pending";
import { CanaryReport } from "./canary";
import { DeploymentsView } from "./lifecycle";
import { api, type Schemas } from "@/lib/api/client";
import { listDeployments } from "@/lib/api/l8";
import { getCanary, getEvalSet, listAgentEvalSets, type EvalSetDocument } from "@/lib/api/l8b";
import { hasRunFlags, inboundLine, runFlagLine, whenText, type CanaryAssignment, type RunFlags } from "@/lib/lifecycle";
import { jobLine } from "@/lib/queue";
import { runMarkersOf, shareText, type MarkedRun } from "@/lib/canary";

/** A canary arm in one line of data: the canary, the share, the other arm, or why a shadow could not mirror the run. */
function canaryLine(c: CanaryAssignment): string {
  const ver = (p: { version: number | null } | null) => (p ? `version ${p.version ?? "?"}` : "nothing deployed");
  if (c.variant === "candidate") return `Canary ${c.id}${c.share !== null ? ` · ${shareText(c.share)} of new starts` : ""} · production ${ver(c.production)}.`;
  if (c.mode === "shadow" && c.shadow_refused) return `Shadow ${c.id} could not mirror it: ${c.shadow_refused}.`;
  if (c.mode === "shadow") return `Mirrored by canary ${c.id}${!c.shadow_run && c.shadow_job ? ` (job ${c.shadow_job})` : ""}.`;
  return `Canary ${c.id} · candidate ${ver(c.candidate)}.`;
}

/** One read for a drill-down's body: reading, the reader's own failure, or what it answered. */
function useRead<T>(load: () => Promise<T>, key: string): { data: T | undefined; error: string } {
  const [got, setGot] = useState<{ key: string; data?: T; error: string } | null>(null);
  useEffect(() => {
    let live = true;
    load()
      .then((data) => live && setGot({ key, data, error: "" }))
      .catch((e: Error) => live && setGot({ key, error: e.message }));
    return () => {
      live = false;
    };
    // The key names the read; `load` is a fresh closure on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return got && got.key === key ? { data: got.data, error: got.error } : { data: undefined, error: "" };
}

function Reading({ what }: { what: string }) {
  return <p className="text-[12px] text-faint">Reading {what}…</p>;
}

/** The canary a run's banner names, over the run: its report as the lifecycle page draws it. */
function CanaryBody({ agent, id }: { agent: string; id: string }) {
  const { data, error } = useRead(() => getCanary(agent, id || undefined), `${agent}:${id}`);
  let body: ReactNode;
  if (error) body = <Failure what="The canary could not be read" message={error} />;
  else if (data === undefined) body = <Reading what="the canary" />;
  else if (data === null) body = <p className="text-[12px] text-faint">No canary is on record for {agent}.</p>;
  else body = <CanaryReport canary={data} />;
  return <div className="p-4">{body}</div>;
}

/** The agent's deployments, over the run: per environment, what runs in each now first. */
function DeploymentsBody({ agent }: { agent: string }) {
  const { data, error } = useRead(() => listDeployments(agent), agent);
  return (
    <div className="p-4">
      {error ? <Failure what="The deployments could not be read" message={error} /> : data === undefined ? <Reading what="the deployments" /> : <DeploymentsView list={data} />}
    </div>
  );
}

/** The set a run names, by id or by name: the agent's sets are read to find it, then the set itself. Null when the agent has no such set. */
async function findEvalSet(agent: string, set: string): Promise<EvalSetDocument | null> {
  if (!agent) return getEvalSet(set);
  const list = await listAgentEvalSets(agent);
  const hit = list.sets.find((x) => x.id === set) ?? list.sets.find((x) => x.name === set);
  return hit ? getEvalSet(hit.id) : null;
}

/** The eval set a run is a case of, over the run: the set's facts and the case as the set holds it now. */
function EvalSetBody({ agent, set, caseId }: { agent: string; set: string; caseId: string }) {
  const { data, error } = useRead(() => findEvalSet(agent, set), `${agent}:${set}`);
  if (error) return <div className="p-4"><Failure what="The eval set could not be read" message={error} /></div>;
  if (data === undefined) return <div className="p-4"><Reading what="the eval set" /></div>;
  if (data === null) return <p className="p-4 text-[12px] text-faint">{agent} has no eval set {set} on record now.</p>;
  const one = data.cases.find((c) => c.id === caseId || c.name === caseId) ?? null;
  return (
    <div className="flex flex-col gap-3 p-4">
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-[12px]">
        <dt className="text-faint">Agent</dt>
        <dd className="font-mono text-[11.5px] text-fg">{data.agent || "—"}</dd>
        <dt className="text-faint">Cases</dt>
        <dd className="tnum text-fg">{data.count}</dd>
        <dt className="text-faint">Model</dt>
        <dd className="font-mono text-[11.5px] text-fg">{data.model || "the deployment's default"}</dd>
        <dt className="text-faint">Updated</dt>
        <dd className="text-fg">{data.updated_at ? whenText(data.updated_at) : "—"}</dd>
        {data.suite && (
          <>
            <dt className="text-faint">Suite</dt>
            <dd className="text-fg">Its agent&rsquo;s own suite: its threshold gates a deploy</dd>
          </>
        )}
      </dl>
      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-medium text-faint">
          Case <Mono className="text-[11px] text-fg">{caseId || "—"}</Mono>
        </span>
        {one ? (
          <pre className="max-h-[360px] overflow-auto rounded-md border border-line bg-sunken/40 p-2.5 font-mono text-[10.5px] leading-[1.6] whitespace-pre-wrap text-mist">{JSON.stringify(one, null, 2)}</pre>
        ) : (
          <p className="text-[12px] text-faint">This case is not in the set as it stands now.</p>
        )}
      </div>
    </div>
  );
}

/**
 * A run's marks wherever runs are listed (phase L8, second round, from the
 * backend's RunRow): a shadow run (a canary's mirror, counted in no
 * production figure), the canary arm it ran on, a rollback's review flag,
 * untrusted input, an eval's case. Each says itself in its title.
 */
export function RunMarkers({ run }: { run: MarkedRun }) {
  const marks = runMarkersOf(run);
  if (!marks.length) return null;
  return (
    <span className="inline-flex shrink-0 flex-wrap items-center gap-1">
      {marks.map((m) => (
        <span key={m.kind} title={m.title} className="inline-flex">
          <Tag tone={m.tone}>{m.label}</Tag>
        </span>
      ))}
    </span>
  );
}

/**
 * What a run's record says about it beyond its journal (phase L8), above
 * the transcript:
 *
 * - a rollback's flag (`review: {flag: "rolled_back", from, to, reason, by,
 *   at}`): the run is of a version someone rolled back from, and wants a
 *   person's review;
 * - the taint of its input (`taint: {source, input}`): an A2A task's text,
 *   untrusted, with the message the task brought in as the journal records
 *   it, and the job it ran for (`GET /api/trigger/{agent}/jobs/{job}`: its
 *   source, attempts, and its own `taint`);
 * - the eval it is a case of (`eval: {id, case, set}`), which drift leaves
 *   out of production's windows;
 * - (L8, second round) a shadow run (`shadow: true`): a canary's candidate
 *   mirroring a production run, whose calls at or above write and calls
 *   that act outside were recorded, not made; and the canary arm a run used
 *   (`canary`).
 */
export function RunFlagsBanner({ flags, agent }: { flags: RunFlags; agent: string }) {
  const [job, setJob] = useState<Schemas["JobView"] | null>(null);
  useEffect(() => {
    if (!flags.job || !agent || !flags.taint) return;
    let stop = false;
    api
      .GET("/api/trigger/{agent}/jobs/{job_id}", { params: { path: { agent, job_id: flags.job } } })
      .then(({ data }) => {
        if (!stop && data) setJob(data);
      })
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [flags.job, flags.taint, agent]);

  if (!hasRunFlags(flags)) return null;
  return (
    <div className="flex shrink-0 flex-col gap-2 border-b border-line bg-canvas px-4 py-2.5">
      {flags.shadow && (
        <Banner tone="neutral" title="A shadow run: nothing at or above write was carried out">
          {flags.canary ? `${flags.canary.version !== null ? `Version ${flags.canary.version}` : "The candidate"}${flags.canary.id ? ` · canary ${flags.canary.id}` : ""}.` : null}
          {flags.canary?.of && (
            <>
              {" "}
              <DrillLink href={`/runs?id=${encodeURIComponent(flags.canary.of)}`} className="focusable rounded-sm font-medium text-fg underline">
                The production run it mirrors
              </DrillLink>
            </>
          )}
          {agent && (
            <>
              {flags.canary ? " · " : null}
              <DrillLink
                href={`/lifecycle?agent=${encodeURIComponent(agent)}#canary`}
                title={flags.canary?.id ? `Canary ${flags.canary.id}` : `The canary of ${agent}`}
                subtitle={agent}
                size="lg"
                modal={() => <CanaryBody agent={agent} id={flags.canary?.id ?? ""} />}
                className="focusable rounded-sm font-medium text-fg underline"
              >
                The canary
              </DrillLink>
            </>
          )}
        </Banner>
      )}
      {!flags.shadow && flags.canary && (
        <Banner tone="neutral" title={flags.canary.variant === "candidate" ? `Canary: version ${flags.canary.version ?? "?"} ran this` : "Production, beside a canary"}>
          {canaryLine(flags.canary)}
          {flags.canary.shadow_run && (
            <>
              {" "}
              <DrillLink href={`/runs?id=${encodeURIComponent(flags.canary.shadow_run)}`} className="focusable rounded-sm font-medium text-fg underline">
                Its shadow run
              </DrillLink>
            </>
          )}
        </Banner>
      )}
      {flags.review && (
        <Banner tone="warn" title={flags.review.flag === "rolled_back" ? "Flagged for review: its version was rolled back" : "Flagged for review"}>
          {flags.review.flag === "rolled_back"
            ? `Version ${flags.review.from.version ?? "?"} rolled back to ${flags.review.to.version ?? "?"} by ${flags.review.by || "someone"}${flags.review.at ? ` ${whenText(flags.review.at)}` : ""}${flags.review.reason ? `: ${flags.review.reason}` : ""}.`
            : runFlagLine(flags.review)}
          {agent && (
            <>
              {" "}
              <DrillLink
                href={`/lifecycle?agent=${encodeURIComponent(agent)}#deployments`}
                title={`Deployments of ${agent}`}
                size="lg"
                modal={() => <DeploymentsBody agent={agent} />}
                className="focusable rounded-sm font-medium text-fg underline"
              >
                The deployments
              </DrillLink>
            </>
          )}
        </Banner>
      )}
      {flags.taint && (
        <Banner tone="warn" title="Untrusted input">
          {flags.taint.kind === "a2a" ? `From an A2A task${flags.taint.from ? ` sent by ${flags.taint.from}` : ""} (taint ${flags.taint.source}).` : `Taint ${flags.taint.source}.`}
          {flags.inbound && <span className="mt-0.5 block font-mono text-[11px] text-faint">{inboundLine(flags.inbound)}</span>}
          {job && <span className="mt-0.5 block font-mono text-[11px] text-faint">Job {job.job}: {jobLine(job)}</span>}
        </Banner>
      )}
      {flags.eval && (
        <Banner tone="neutral" title={`A case of eval ${flags.eval.id}`}>
          Case <span className="font-mono">{flags.eval.case}</span> of the set{" "}
          <DrillLink
            href={`/evals?set=${encodeURIComponent(flags.eval.set)}`}
            title={`Eval set ${flags.eval.set}`}
            subtitle={`Eval ${flags.eval.id} · case ${flags.eval.case}`}
            size="lg"
            modal={() => <EvalSetBody agent={agent} set={flags.eval!.set} caseId={flags.eval!.case} />}
            className="focusable rounded-sm font-mono text-fg underline"
          >
            {flags.eval.set}
          </DrillLink>
          . Drift leaves an eval&rsquo;s runs out of production&rsquo;s windows.
        </Banner>
      )}
    </div>
  );
}
