"use client";

import { Button } from "./ui";
import { DrillLink } from "./drill";
import { NotConnected, useDoor, Failure } from "./pending";
import { notBuilt, notBuiltOf } from "@/lib/not-built";
import { FindingStatusMark, SEVERITIES, SEVERITY_META, SeverityTag, bySeverityThenRecent, count, severityMeta } from "./finding-marks";
import type { Finding, FindingList, Severity } from "@/lib/api/pending";
import { NONE_YOU_CAN_SEE } from "./shell/states";
import { scopedOf } from "@/lib/api/access-ui";

/**
 * The results workspace of one run (feature 2.5): the findings it reported,
 * grouped by severity, each with its status and opening the finding over the
 * run, and a link to the Findings page filtered to this run. Compact, for the run page.
 * It reads `GET /api/findings?run=`; until that door answers it says so in
 * one small panel and shows no row.
 */

const LIMIT = 200;

/** The agent inside the app that filed a finding, and the one that started it, as the filing call named them. Shared with the Findings page. */
export function filedByWords(finding: unknown): string {
  const f = (finding && typeof finding === "object" ? finding : {}) as { run?: unknown; runs_hidden?: unknown; subagent?: unknown; subagent_parent?: unknown };
  if (!f.run && f.runs_hidden !== true) return "Filed outside a run";
  if (typeof f.subagent !== "string" || !f.subagent) return "Agent inside the app: not reported";
  const parent = typeof f.subagent_parent === "string" && f.subagent_parent ? (f.subagent_parent === "." ? "the run" : f.subagent_parent) : "";
  return `By ${f.subagent}${parent ? `, under ${parent}` : ""}`;
}

export function FiledBy({ finding }: { finding: unknown }) {
  return <span className="text-[11px] text-faint" data-filed-by>{filedByWords(finding)}</span>;
}

export function RunFindings({ run }: { run: string }) {
  const { answer } = useDoor<FindingList>("findings", { query: { run, limit: LIMIT }, skip: !run });
  const all = `/findings?run=${encodeURIComponent(run)}`;

  if (answer?.state === "pending") return <NotConnected compact door={answer.door} />;

  const rows: Finding[] = answer?.state === "ok" && Array.isArray(answer.data?.findings) ? [...answer.data.findings].sort(bySeverityThenRecent) : [];
  const total = answer?.state === "ok" && typeof answer.data?.total === "number" ? answer.data.total : rows.length;
  // Counted by the service over every finding of the run, not only the rows read here.
  const perSeverity = (s: string): number | undefined => (answer?.state === "ok" ? answer.data?.by_severity?.[s as Severity] : undefined);
  // Known severities in their order, then any the vocabulary does not know.
  const groups = [...SEVERITIES, ...[...new Set(rows.map((f) => f.severity as string))].filter((s) => !(s in SEVERITY_META))]
    .map((s) => ({ severity: s, items: rows.filter((f) => f.severity === s) }))
    .filter((g) => g.items.length > 0);

  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-md border border-line bg-surface" data-run-findings={run}>
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-raise/55 px-3 py-1.5">
        <span className="text-[12px] font-semibold text-fg">Findings</span>
        {answer?.state === "ok" && (
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="tnum text-[11px] text-faint">{rows.length === 0 && notBuilt(notBuiltOf(answer.data), "producer") ? "not built" : `${count(total)} reported`}</span>
            {groups.map((g) => (
              <span key={g.severity} className="flex items-center gap-1 text-[11px] text-dim">
                <span className="tnum font-semibold text-fg">{count(perSeverity(g.severity) ?? g.items.length)}</span>
                {severityMeta(g.severity).label.toLowerCase()}
              </span>
            ))}
          </span>
        )}
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" href={all}>
          Open in Findings
        </Button>
      </div>

      {answer === null && <p className="px-3 py-2.5 text-[11.5px] text-faint">Reading the findings…</p>}
      {answer?.state === "error" && <Failure className="m-3" what="This run's findings could not be read" message={answer.message} />}
      {answer?.state === "ok" && rows.length === 0 && (
        <p className="px-3 py-2.5 text-[11.5px] text-faint">
          {notBuilt(notBuiltOf(answer.data), "producer") ? "Not built" : scopedOf(answer.data) ? NONE_YOU_CAN_SEE : "No finding is recorded for this run."}
        </p>
      )}

      {groups.map((g) => (
        <div key={g.severity} className="flex flex-col border-b border-line last:border-b-0">
          <div className="flex items-center gap-2 bg-canvas px-3 py-1.5">
            <SeverityTag severity={g.severity} />
            <span className="tnum text-[11px] text-faint">{count(perSeverity(g.severity) ?? g.items.length)}</span>
          </div>
          <ul className="flex flex-col">
            {g.items.map((f) => (
              <li key={f.id} className="border-t border-line">
                {/* The finding opens over the run; its card's Open page goes to it on Findings. */}
                <DrillLink href={`${all}&id=${encodeURIComponent(f.id)}`} className="focusable flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5 hover:bg-raise/50">
                  <span className="min-w-0 grow basis-[60%] text-[12px] font-medium break-words text-fg">{f.title || f.id}</span>
                  <FiledBy finding={f} />
                  <FindingStatusMark status={f.status} />
                </DrillLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {answer?.state === "ok" && total > rows.length && (
        <p className="border-t border-line px-3 py-1.5 text-[11px] text-faint">
          First {count(rows.length)} of {count(total)}; the rest are in Findings.
        </p>
      )}
    </section>
  );
}
