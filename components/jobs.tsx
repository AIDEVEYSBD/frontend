"use client";

import { useCallback, useEffect, useState } from "react";
import { Named } from "./named";
import { Mono, Status, Tag } from "./ui";
import { DrillLink, DrillModal } from "./drill";
import { Pick } from "./select";
import { soon } from "@/lib/soon";
import type { JobList, JobQuery, JobView } from "@/lib/api/l2";
import { doorUrl, readDoor, type Read } from "@/lib/api/access-ui";
import { NotAvailable } from "./access/parts";
import { JOB_STATUSES, JOB_STATUS_META, canaryArmOf, taintOf } from "@/lib/queue";
import { whenText } from "@/lib/lifecycle";

/**
 * The trigger queue's jobs themselves (phase L8, second round: `GET
 * /api/queue/jobs`), under the queue's counts on the Control page: newest
 * first, by status and agent. A cancelled job says why (`cancel_reason`: its
 * A2A caller withdrew it, its agent was retired, its canary ended), never as
 * an error; a dead letter says it failed for good; a shadow job says which
 * production job it mirrors; a job claimed while a canary stood says which
 * arm it ran on; a job an A2A caller sent says its input is untrusted. Read
 * through the access data layer (`readJobs`): no route serves the queue's jobs
 * on the rebuilt service yet (REQ-385), and its no-address 404 reads as not
 * available, with no polling, never as an error.
 */

const JOBS = "/api/queue/jobs";

/** `GET /api/queue/jobs`: the newest jobs matching the query, or why there are none to show. */
export function readJobs(query: JobQuery = {}): Promise<Read<JobList>> {
  return readDoor(JOBS, doorUrl({ method: "GET", path: JOBS }, {}, { status: query.status, agent: query.agent, limit: query.limit }), (b) => {
    const d = (b ?? {}) as { jobs?: JobView[]; count?: number };
    if (!Array.isArray(d.jobs)) throw new Error("no jobs list");
    return { jobs: d.jobs, count: typeof d.count === "number" ? d.count : d.jobs.length };
  });
}

const TONE: Record<string, "warn" | "run" | "ok" | "err" | "neutral"> = { warn: "warn", run: "run", ok: "ok", err: "err", neutral: "neutral" };

/** A click on a control inside a row (a link, a button) is the control's; a drag that selected text is not a click. */
function rowClick(ev: React.MouseEvent): boolean {
  if (ev.target instanceof Element && ev.target.closest("a, button, input, select, textarea, label")) return false;
  return !window.getSelection()?.toString();
}

const runLink = (run: string, text: string = run) => (
  <DrillLink href={`/runs?id=${encodeURIComponent(run)}`} className="font-mono text-[11px] break-all underline decoration-line-strong underline-offset-2">
    {text}
  </DrillLink>
);

/** One job in full, from the list the page holds (re-read every few seconds); "—" where the queue recorded nothing. */
function JobModal({ job: j, onClose }: { job: JobView; onClose: () => void }) {
  const meta = JOB_STATUS_META[j.dead ? "dead" : j.status] ?? { label: j.status, tone: "neutral" };
  const arm = canaryArmOf(j);
  const taint = taintOf(j.taint);
  const facts: [string, React.ReactNode][] = [
    ["Job", <Mono key="job" className="text-[11px] break-all">{j.job}</Mono>],
    ["Agent", <Mono key="agent" className="text-[11px]"><Named id={j.agent} /></Mono>],
    ["Status", <Status key="status" tone={TONE[meta.tone] ?? "neutral"}>{meta.label}</Status>],
    ["Source", j.source || "an unnamed source"],
    ["Attempts", `${j.attempts} of ${j.max_attempts}`],
    ["Created", whenText(j.created_at) || "—"],
    ["Started", whenText(j.started_at) || "—"],
    ["Finished", whenText(j.finished_at) || "—"],
    ["Claimed by", j.claimed_by || "—"],
    ["Run", j.run_id ? runLink(j.run_id) : "—"],
    ["Called from run", j.parent_run ? runLink(j.parent_run) : "—"],
    ["External id", j.external_id ? <Mono key="ext" className="text-[11px] break-all">{j.external_id}</Mono> : "—"],
    ["Data class", j.data_class || "—"],
    ["Mirror", j.shadow ? "a shadow job: it mirrors a production job" : "—"],
    ["Canary", arm || "—"],
    ["Input", taint ? <span key="taint" className="text-warn">untrusted: {j.taint}</span> : "—"],
  ];
  return (
    <DrillModal title={`Job ${j.job.slice(0, 8)}`} subtitle={`${j.agent} · ${meta.label}`} href={j.run_id ? `/runs?id=${encodeURIComponent(j.run_id)}` : undefined} size="md" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        {j.status === "cancelled" && j.cancel_reason && <p className="text-[12px] text-dim">Withdrawn: {j.cancel_reason}</p>}
        {j.status !== "cancelled" && j.error && <p className={`text-[12px] break-words ${j.dead ? "text-err" : "text-dim"}`}>{j.error}</p>}
        <dl className="grid grid-cols-[minmax(110px,auto)_1fr] gap-x-4 gap-y-1.5 text-[12px]">
          {facts.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-faint">{k}</dt>
              <dd className="min-w-0 break-words text-fg">{v}</dd>
            </div>
          ))}
        </dl>
        {j.result !== undefined && j.result !== null && (
          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-faint">Result</span>
            <pre className="max-h-64 overflow-auto rounded-md border border-line bg-raise/40 p-2 font-mono text-[10.5px] leading-[1.5] text-mist">{JSON.stringify(j.result, null, 2)}</pre>
          </div>
        )}
      </div>
    </DrillModal>
  );
}

/** The jobs, newest first. Presentational, so tests render it from a captured list; `onOpen` makes a row open its job. */
export function JobsListView({ jobs, onOpen }: { jobs: JobView[]; onOpen?: (job: JobView) => void }) {
  if (!jobs.length) return <p className="px-3 py-3 text-[11.5px] text-faint">No job matches.</p>;
  return (
    <ul className="flex flex-col">
      {jobs.map((j) => {
        const meta = JOB_STATUS_META[j.dead ? "dead" : j.status] ?? { label: j.status, tone: "neutral" };
        const arm = canaryArmOf(j);
        const taint = taintOf(j.taint);
        return (
          <li
            key={j.job}
            tabIndex={onOpen ? 0 : undefined}
            aria-label={onOpen ? `Job ${j.job.slice(0, 8)} of ${j.agent}` : undefined}
            onClick={onOpen ? (ev) => rowClick(ev) && onOpen(j) : undefined}
            onKeyDown={onOpen ? (ev) => ev.key === "Enter" && ev.target === ev.currentTarget && onOpen(j) : undefined}
            className={`flex flex-col gap-0.5 border-b border-line px-3 py-1.5 text-[11px] last:border-b-0 ${onOpen ? "focusable cursor-pointer hover:bg-raise/40" : ""}`}
          >
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-fg"><Named id={j.agent} /></span>
              {j.run_id ? (
                <span title={j.job}>
                  <DrillLink href={`/runs?id=${encodeURIComponent(j.run_id)}`} className="focusable rounded-sm font-mono text-dim hover:underline">
                    {j.job.slice(0, 8)}
                  </DrillLink>
                </span>
              ) : (
                <span className="font-mono text-ghost" title={j.job}>{j.job.slice(0, 8)}</span>
              )}
              <Status tone={TONE[meta.tone] ?? "neutral"}>{meta.label}</Status>
              {j.shadow && <Tag tone="queue">shadow</Tag>}
              {!j.shadow && j.canary && <Tag tone={j.canary.variant === "candidate" ? "run" : "neutral"}>{j.canary.variant === "candidate" ? "canary" : "production arm"}</Tag>}
              {taint && <Tag tone="warn">untrusted input</Tag>}
              <span className="grow" />
              <span className="text-[10px] text-faint">{whenText(j.finished_at ?? j.created_at)}</span>
            </span>
            <span className="text-[10.5px] text-faint">
              from {j.source || "an unnamed source"} · attempt {j.attempts} of {j.max_attempts}
            </span>
            {j.status === "cancelled" && j.cancel_reason && <span className="text-[10.5px] text-dim">Withdrawn: {j.cancel_reason}</span>}
            {j.status !== "cancelled" && j.error && <span className={`text-[10.5px] ${j.dead ? "text-err" : "text-dim"}`}>{j.error}</span>}
            {arm && <span className="text-[10.5px] text-faint">{arm}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** The jobs read's state as the list shows it: reading, not available, the error, or the jobs. */
export function JobsAnswer({ read, onOpen }: { read: Read<JobList> | null; onOpen?: (job: JobView) => void }) {
  if (!read) return <p className="px-3 pb-2 text-[11px] text-faint">Reading the jobs…</p>;
  if (read.state === "unavailable") return <div className="px-3 pb-2"><NotAvailable read={read} compact /></div>;
  if (read.state === "error") return <p className="px-3 pb-2 text-[11px] text-err">{read.message}</p>;
  return <JobsListView jobs={read.data.jobs} onOpen={onOpen} />;
}

/** The jobs list with its filters, re-read on each change and every `everyMs` while the service serves it. */
export function JobsList({ agents, everyMs = 8000 }: { agents: string[]; everyMs?: number }) {
  const [status, setStatus] = useState<string>("");
  const [agent, setAgent] = useState("");
  const [read, setRead] = useState<Read<JobList> | null>(null);
  const list = read?.state === "ok" ? read.data : null;
  /** The job open in a modal: drawn from the latest read while the list still holds it, else as it was last read. */
  const [opened, setOpened] = useState<JobView | null>(null);
  const shown = opened ? (list?.jobs.find((j) => j.job === opened.job) ?? opened) : null;
  const load = useCallback(async () => {
    const q: JobQuery = { limit: 50 };
    if (status) q.status = status as JobQuery["status"];
    if (agent) q.agent = agent;
    setRead(await readJobs(q));
  }, [status, agent]);
  useEffect(() => soon(load), [load]);
  const unserved = read?.state === "unavailable";
  useEffect(() => {
    // A door the service does not serve is not asked again every few seconds.
    if (unserved) return;
    const id = setInterval(() => void load(), everyMs);
    return () => clearInterval(id);
  }, [load, everyMs, unserved]);
  return (
    <div className="flex flex-col border-t border-line">
      <div className="flex flex-wrap items-center gap-2 px-3 pt-2 pb-1.5">
        <span className="text-[10px] text-faint">jobs{list ? ` · ${list.count} shown` : ""}</span>
        <span className="grow" />
        <span className="flex flex-wrap items-center gap-1">
          {["", ...JOB_STATUSES].map((s) => (
            <button
              key={s || "all"}
              type="button"
              onClick={() => setStatus(s)}
              disabled={unserved}
              aria-pressed={status === s}
              title={s ? JOB_STATUS_META[s as keyof typeof JOB_STATUS_META]?.means : "every status"}
              className={`focusable cursor-pointer rounded-sm border px-1.5 disabled:cursor-not-allowed disabled:opacity-50 py-0.5 text-[10.5px] font-medium whitespace-nowrap transition-colors max-sm:min-h-8 max-sm:px-2.5 ${status === s ? "border-transparent bg-ink text-on-ink" : "border-line bg-surface text-dim hover:bg-raise hover:text-fg"}`}
            >
              {s ? (JOB_STATUS_META[s as keyof typeof JOB_STATUS_META]?.label ?? s) : "all"}
            </button>
          ))}
        </span>
        {agents.length > 0 && (
          <div className="w-36">
            <Pick value={agent} onChange={setAgent} disabled={unserved} options={[{ value: "", label: "every agent" }, ...agents.map((a) => ({ value: a, label: a }))]} />
          </div>
        )}
      </div>
      <JobsAnswer read={read} onOpen={setOpened} />
      {shown && <JobModal job={shown} onClose={() => setOpened(null)} />}
    </div>
  );
}
