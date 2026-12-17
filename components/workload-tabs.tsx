"use client";

import { notBuilt, notBuiltOf } from "@/lib/not-built";
import { useEffect, useState, type ReactNode } from "react";
import { Button, Status } from "./ui";
import { Banner } from "./overlays";
import { Figures } from "./section";
import { NotConnected, useDoor, Failure } from "./pending";
import { FindingDetail, hasFindingDetail } from "./finding-detail";
import { FindingStatusMark, RunLink, SEVERITY_META, SeverityBar, SeverityTag, acceptanceStatusMeta, count, countBySeverity, shortWhen } from "./finding-marks";
import { DeliverableDetailView, DeliverablesListView } from "./deliverables";
import { DrillLink, DrillModal, DrillTable, useDrill } from "./drill";
import { AgentLink, Card, Note, OfferMark, TakeLinkClicks } from "./workload-parts";
import { getDeliverable, listDeliverables, type DeliverableList, type DeliverableView } from "@/lib/api/l8b";
import { soon } from "@/lib/soon";
import { SEVERITIES, type AcceptanceList, type Finding, type FindingList, type Severity, type WorkloadList } from "@/lib/api/pending";
import { profileOf, readOffer, workloadHref, type OfferReading, type WorkloadProfile } from "@/lib/workloads";

/**
 * The three tabs beside the set-up: this workload's findings, where its
 * reports are, and its acceptance record, each in brief with a link to the
 * page that holds the whole of it. A finding, a severity's findings and a
 * report open in a modal over the tab; `WorkloadDetail` is the three tabs as
 * a workload's modal (`WorkloadLink`, and the cards on /workloads).
 *
 * Findings and acceptance read their doors (lib/api/pending.ts). The report
 * tab reads the
 * deliverables of the agent the workloads door names, through the door the
 * Deliverables page reads.
 */

const FINDINGS_LIMIT = 500;
const RECENT = 10;

function Block({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-[11px] font-semibold text-dim">{title}</span>
        {meta !== undefined && <span className="tnum text-[11px] text-faint">{meta}</span>}
      </span>
      {children}
    </div>
  );
}

function Prose({ children }: { children: ReactNode }) {
  return <p className="max-w-[86ch] text-[12.5px] leading-[1.55] break-words whitespace-pre-wrap text-mist">{children}</p>;
}

const recentFirst = (a: Finding, b: Finding): number => (b.updated_at || b.created_at || "").localeCompare(a.updated_at || a.created_at || "");

/* ═══════════════════ findings ═══════════════════ */

const findingHref = (id: string) => `/findings?id=${encodeURIComponent(id)}`;

/** One finding in a modal, from the row the list already holds; "Go to page" opens it on Findings. */
function FindingBody({ finding }: { finding: Finding }) {
  const f = finding;
  return (
    <div className="flex min-w-0 flex-col gap-4 p-4" data-finding={f.id}>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <SeverityTag severity={f.severity} />
        <FindingStatusMark status={f.status} />
        <span className="font-mono text-[10.5px] break-all text-faint">{f.id}</span>
        {f.run && (
          <span className="text-[11px] text-faint">
            run <RunLink run={f.run} />
          </span>
        )}
        {f.created_at && (
          <span className="tnum text-[11px] text-faint" title={f.created_at}>
            reported {shortWhen(f.created_at)}
          </span>
        )}
      </span>
      {f.summary && (
        <Block title="Summary">
          <Prose>{f.summary}</Prose>
        </Block>
      )}
      {f.recommendation && (
        <Block title="Recommendation">
          <Prose>{f.recommendation}</Prose>
        </Block>
      )}
      {hasFindingDetail(f) ? <FindingDetail finding={f} /> : <Note>The finding carries no further detail.</Note>}
    </div>
  );
}

/** A finding's row: a plain click opens it in a modal; the link opens it on Findings in a new tab. */
function FindingRow({ finding: f }: { finding: Finding }) {
  return (
    <li className="border-b border-line last:border-b-0">
      <DrillLink
        href={findingHref(f.id)}
        title={f.title || f.id}
        size="lg"
        modal={() => <FindingBody finding={f} />}
        className="focusable flex min-w-0 items-center gap-x-3 gap-y-1 py-2 pr-4 pl-4 hover:bg-raise/40 sm:flex-wrap"
      >
        <span className="flex w-16 shrink-0">
          <SeverityTag severity={f.severity} />
        </span>
        <span className="flex min-w-0 grow basis-[50%] flex-col gap-0.5">
          <span className="text-[12px] font-medium break-words text-fg">{f.title || f.id}</span>
          {/* On a phone the status sits under the title with the date, so the title keeps the width. */}
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
            <span className="tnum text-[10.5px] text-faint" title={f.updated_at || f.created_at}>
              {shortWhen(f.updated_at || f.created_at)}
            </span>
            <span className="sm:hidden">
              <FindingStatusMark status={f.status} />
            </span>
          </span>
        </span>
        <span className="max-sm:hidden">
          <FindingStatusMark status={f.status} />
        </span>
      </DrillLink>
    </li>
  );
}

/** The findings of one severity, from the rows already read; a row opens its finding above. */
function SeverityFindings({ rows }: { rows: Finding[] }) {
  const drill = useDrill();
  return (
    <>
      <DrillTable
        rows={rows}
        keyOf={(f) => f.id}
        onRow={(f) => drill.open(<FindingBody finding={f} />, { title: f.title || f.id, href: findingHref(f.id), size: "lg" })}
        empty="No finding of this severity among those read."
        stack
        columns={[
          { label: "Finding", cell: (f) => <span className="font-medium break-words text-fg">{f.title || f.id}</span> },
          { label: "Status", cell: (f) => <FindingStatusMark status={f.status} /> },
          { label: "Updated", cell: (f) => <span className="tnum text-faint">{shortWhen(f.updated_at || f.created_at)}</span>, className: "whitespace-nowrap" },
        ]}
      />
      {drill.element}
    </>
  );
}

const severityOf = (href: string): Severity | null => {
  try {
    const s = new URL(href, window.location.origin).searchParams.get("severity");
    return SEVERITIES.find((x) => x === s) ?? null;
  } catch {
    return null;
  }
};

export function WorkloadFindings({ profile }: { profile: WorkloadProfile }) {
  const id = profile.id;
  const { answer, reload } = useDoor<FindingList>("findings", { query: { workload: id, limit: FINDINGS_LIMIT } });
  const drill = useDrill();
  const all = `/findings?workload=${encodeURIComponent(id)}`;
  const openAll = (
    <Button size="sm" variant="solid" tone="neutral" href={all}>
      Open the full list
    </Button>
  );

  const rows: Finding[] = answer?.state === "ok" && Array.isArray(answer.data?.findings) ? answer.data.findings : [];
  const total = answer?.state === "ok" && typeof answer.data?.total === "number" ? answer.data.total : rows.length;
  const recent = [...rows].sort(recentFirst).slice(0, RECENT);

  // A severity in the legend opens its findings over the tab; "Go to page" is the filtered Findings list.
  const takeSeverity = (href: string): boolean => {
    const s = severityOf(href);
    if (!s) return false;
    const of = rows.filter((f) => f.severity === s).sort(recentFirst);
    drill.open(<SeverityFindings rows={of} />, {
      title: `${SEVERITY_META[s].label} findings`,
      subtitle: total > rows.length ? `${profile.name}: from the ${count(rows.length)} most recent of ${count(total)} findings read` : profile.name,
      href,
      count: of.length,
      size: "lg",
    });
    return true;
  };

  return (
    <div className="flex flex-col gap-4">
      {answer?.state === "error" && (
        <Banner
          tone="err"
          title="Could not read this workload's findings"
          action={
            <Button size="sm" variant="solid" tone="neutral" onClick={reload}>
              Try again
            </Button>
          }
        >
          {answer.message}
        </Banner>
      )}

      <Card title="Findings by severity" meta={answer?.state === "ok" ? `${count(total)} reported for ${profile.name.toLowerCase()}` : undefined} action={openAll}>
        {answer === null && <p className="text-[12px] text-faint">Reading the findings&hellip;</p>}
        {answer?.state === "pending" && <NotConnected compact door={answer.door} />}
        {answer?.state === "error" && <Failure what="The findings could not be read" message={answer.message} />}
        {answer?.state === "ok" &&
          (rows.length === 0 ? (
            <p className="text-[12.5px] leading-[1.6] text-dim">
              {answer?.state === "ok" && notBuilt(notBuiltOf(answer.data), "producer") ? "Not built" : "No finding is on record for this workload."}
            </p>
          ) : (
            <>
              <TakeLinkClicks take={takeSeverity}>
                <SeverityBar counts={countBySeverity(rows)} href={(s) => `${all}&severity=${s}`} />
              </TakeLinkClicks>
              {total > rows.length && (
                <Note>
                  Counts cover {count(rows.length)} of {count(total)} findings.
                </Note>
              )}
            </>
          ))}
      </Card>
      {drill.element}

      <Card title="Most recent" hue="finding" meta={answer?.state === "ok" && rows.length ? `${count(recent.length)} of ${count(total)}` : undefined} pad={false}>
        {answer?.state !== "ok" && <p className="px-4 py-3 text-[12px] text-faint">{answer === null ? "Reading…" : answer.state === "pending" ? "Not built" : "Not read."}</p>}
        {answer?.state === "ok" && rows.length === 0 && <p className="px-4 py-3 text-[12px] text-faint">Nothing to list yet.</p>}
        {recent.length > 0 && (
          <ul className="flex flex-col">
            {recent.map((f) => (
              <FindingRow key={f.id} finding={f} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

/* ═══════════════════ report ═══════════════════ */

/** One deliverable, read through the door the Deliverables page reads. */
function DeliverableBody({ id }: { id: string }) {
  const [got, setGot] = useState<{ view: DeliverableView | null; error: string } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let stop = false;
    const cancel = soon(() =>
      getDeliverable(id)
        .then((view) => !stop && setGot({ view, error: "" }))
        .catch((e: Error) => !stop && setGot({ view: null, error: e.message })),
    );
    return () => {
      stop = true;
      cancel();
    };
  }, [id, tick]);
  return (
    <div className="flex flex-col gap-3 p-4">
      {!got && <p className="text-[12px] text-faint">Reading the deliverable&hellip;</p>}
      {got?.error && (
        <Banner
          tone="err"
          title="Could not read the deliverable"
          action={
            <Button size="sm" variant="solid" tone="neutral" onClick={() => setTick((t) => t + 1)}>
              Try again
            </Button>
          }
        >
          {got.error}
        </Banner>
      )}
      {got?.view && <DeliverableDetailView deliverable={got.view} />}
    </div>
  );
}

export function WorkloadReport({ reading }: { reading: OfferReading }) {
  const drill = useDrill();
  // The agent whose deliverables are the workload's reports: the saved agent the door names, or the attached agent that runs it.
  const agent = reading.agent || reading.attached;
  const [got, setGot] = useState<{ agent: string; list: DeliverableList | null; error: string } | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!agent) return;
    let stop = false;
    const cancel = soon(() =>
      listDeliverables({ agent })
        .then((list) => !stop && setGot({ agent, list, error: "" }))
        .catch((e: Error) => !stop && setGot({ agent, list: null, error: e.message })),
    );
    return () => {
      stop = true;
      cancel();
    };
  }, [agent, tick]);

  const mine = got && got.agent === agent ? got : null;
  const allHref = agent ? `/deliverables?agent=${encodeURIComponent(agent)}` : "/deliverables";

  return (
    <Card
      title="Report"
      meta={agent ? "the deliverables of the agent that runs it" : undefined}
      action={
        <Button size="sm" variant="solid" tone="neutral" href={allHref}>
          Open Deliverables
        </Button>
      }
    >
      {!agent && (
        <div className="flex flex-col gap-1 rounded-md border border-line bg-canvas px-3 py-2.5">
          <span className="max-w-[86ch] text-[12px] leading-[1.55] text-dim">{reading.state === "reading" ? "Reading the workloads…" : reading.why}</span>
        </div>
      )}

      {agent && (
        <>
          {!mine && <p className="text-[12px] text-faint">Reading the deliverables&hellip;</p>}
          {mine?.error && (
            <Banner
              tone="err"
              title="Could not read the agent's deliverables"
              action={
                <Button size="sm" variant="solid" tone="neutral" onClick={() => setTick((t) => t + 1)}>
                  Try again
                </Button>
              }
            >
              {mine.error}
            </Banner>
          )}
          {mine?.list &&
            (mine.list.deliverables.length === 0 ? (
              <p className="rounded-md border border-line bg-canvas px-3 py-2.5 text-[12px] leading-[1.55] text-dim">No deliverable on record for this agent yet.</p>
            ) : (
              <DeliverablesListView
                list={mine.list}
                onSelect={(d) =>
                  drill.open(<DeliverableBody id={d} />, {
                    title: mine.list?.deliverables.find((x) => x.id === d)?.title || d,
                    subtitle: <span className="font-mono text-[10.5px]">{d}</span>,
                    href: `/deliverables?agent=${encodeURIComponent(agent)}&id=${encodeURIComponent(d)}`,
                    size: "lg",
                  })
                }
              />
            ))}
        </>
      )}
      {drill.element}
    </Card>
  );
}

/* ═══════════════════ acceptance ═══════════════════ */

export function WorkloadAcceptance({ profile }: { profile: WorkloadProfile }) {
  const id = profile.id;
  const { answer, reload } = useDoor<AcceptanceList>("acceptance");
  const record = answer?.state === "ok" && Array.isArray(answer.data?.use_cases) ? (answer.data.use_cases.find((u) => u && u.use_case === id) ?? null) : null;
  const href = `/workloads?open=${encodeURIComponent(id)}&rec=approvals`;

  const criteria = record && Array.isArray(record.criteria) ? record.criteria : [];
  const issues = record && Array.isArray(record.issues) ? record.issues : [];
  const signoffs = record && Array.isArray(record.signoffs) ? record.signoffs : [];
  const met = criteria.filter((c) => c.met === true).length;
  const open = issues.filter((i) => i.state === "open");
  // A signature given on an earlier version of the record (`stale`) does not count.
  const signed = signoffs.filter((s) => s.decision && !s.stale).length;
  const status = record ? acceptanceStatusMeta(record.status) : null;

  return (
    <Card
      title="Acceptance"
      hue="approval"
      meta={record?.agent ? <span className="font-mono text-[10.5px] break-all">{record.agent}</span> : undefined}
      action={
        <span className="flex flex-wrap items-center gap-3">
          {status && (
            <Status tone={status.tone} chip>
              {status.label}
            </Status>
          )}
          <Button size="sm" variant="solid" tone="neutral" href={record ? href : "/workloads?tab=acceptance"}>
            Open Acceptance
          </Button>
        </span>
      }
    >
      {answer === null && <p className="text-[12px] text-faint">Reading the acceptance record&hellip;</p>}

      {answer?.state === "pending" && <NotConnected compact door={answer.door} />}

      {answer?.state === "error" && (
        <Banner
          tone="err"
          title="Could not read the acceptance record"
          action={
            <Button size="sm" variant="solid" tone="neutral" onClick={reload}>
              Try again
            </Button>
          }
        >
          {answer.message}
        </Banner>
      )}

      {answer?.state === "ok" && !record && <p className="text-[12.5px] leading-[1.6] text-dim">No acceptance record has been opened for {profile.name.toLowerCase()}.</p>}

      {record && (
        <>
          <Figures
            items={[
              { k: "Criteria met", v: criteria.length ? `${count(met)} of ${count(criteria.length)}` : "none listed" },
              { k: "Issues open", v: issues.length ? `${count(open.length)} of ${count(issues.length)}` : "none listed" },
              { k: "Roles signed", v: signoffs.length ? `${count(signed)} of ${count(signoffs.length)}` : "none named" },
            ]}
          />

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Block title="Outstanding issues" meta={issues.length ? `${count(open.length)} open` : undefined}>
              {open.length === 0 ? (
                <Note>{issues.length ? "The record lists no open issue." : "The record lists no issues."}</Note>
              ) : (
                <ul className="flex flex-col overflow-hidden rounded-md border border-line">
                  {open.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-line px-3 py-2 last:border-b-0">
                      <span className="flex w-16 shrink-0">
                        <SeverityTag severity={i.severity} />
                      </span>
                      <span className="min-w-0 grow basis-[60%] text-[12px] break-words text-fg">{i.text}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Block>

            <Block title="Sign-offs" meta={signoffs.length ? `${count(signed)} of ${count(signoffs.length)} roles signed` : undefined}>
              {signoffs.length === 0 ? (
                <Note>The record names no sign-off roles.</Note>
              ) : (
                <ul className="flex flex-col overflow-hidden rounded-md border border-line">
                  {signoffs.map((s, i) => (
                    <li key={`${s.role}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-2 last:border-b-0">
                      <span className="min-w-0 grow basis-[40%] text-[12px] font-medium break-words text-fg">{s.role}</span>
                      {s.by && <span className="text-[11.5px] text-dim">{s.by}</span>}
                      {s.at && (
                        <span className="tnum text-[11px] text-faint" title={s.at}>
                          {shortWhen(s.at)}
                        </span>
                      )}
                      {s.decision && s.stale ? <Status tone="warn">Signed an earlier version; does not count</Status> : s.decision === "accepted" ? <Status tone="ok">Accepted</Status> : s.decision === "rejected" ? <Status tone="err">Rejected</Status> : <Status tone="neutral">Not signed</Status>}
                    </li>
                  ))}
                </ul>
              )}
            </Block>
          </div>
          <Note>Criteria results and signing are on the Acceptance page.</Note>
        </>
      )}
    </Card>
  );
}

/* ═══════════════════ a workload, in a modal ═══════════════════ */

const DETAIL_TABS = [
  { id: "findings", label: "Findings" },
  { id: "report", label: "Report" },
  { id: "acceptance", label: "Acceptance" },
] as const;
type DetailTab = (typeof DETAIL_TABS)[number]["id"];

/** A workload's findings, report and acceptance, as the body of a modal. Its set-up is on its page. */
export function WorkloadDetail({ id, tab: first = "findings" }: { id: string; tab?: DetailTab }) {
  const { answer } = useDoor<WorkloadList>("workloads");
  const reading = readOffer(answer, id);
  const profile = profileOf(id, reading.offer);
  const [tab, setTab] = useState<DetailTab>(first);
  return (
    <div className="flex min-w-0 flex-col gap-4 p-4" data-workload={id}>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-dim">
        <OfferMark reading={reading} chip />
        {reading.state === "available" ? (
          <span className="flex items-baseline gap-1.5">
            Run by <AgentLink agent={reading.agent} />
          </span>
        ) : (
          reading.why && <span className="min-w-0 break-words">{reading.why}</span>
        )}
      </span>
      <div role="tablist" aria-label="Workload sections" className="af-no-scrollbar flex items-center gap-5 overflow-x-auto border-b border-line">
        {DETAIL_TABS.map((t) => {
          const on = t.id === tab;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => setTab(t.id)}
              className={`focusable relative -mb-px shrink-0 cursor-pointer pb-2.5 text-[13px] whitespace-nowrap transition-colors max-sm:pt-2 duration-100 ${on ? "font-medium text-fg" : "text-faint hover:text-dim"}`}
            >
              {t.label}
              {on && <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-[2px] bg-fg" />}
            </button>
          );
        })}
      </div>
      {tab === "findings" && <WorkloadFindings profile={profile} />}
      {tab === "report" && <WorkloadReport reading={reading} />}
      {tab === "acceptance" && <WorkloadAcceptance profile={profile} />}
    </div>
  );
}

/** A workload's modal: its name, its line, the three tabs, and "Go to page" to the workload's page on the tab it opened on. */
export function WorkloadModal({ id, name, line, tab = "findings", onClose }: { id: string; name: string; line?: string; tab?: DetailTab; onClose: () => void }) {
  return (
    <DrillModal title={name} subtitle={line ? `${line}.` : undefined} href={workloadHref(id, { tab })} size="xl" onClose={onClose}>
      <WorkloadDetail id={id} tab={tab} />
    </DrillModal>
  );
}

/** A workload's name as a link: a plain click opens the workload in a modal; the link opens its page in a new tab. */
export function WorkloadLink({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  const profile = profileOf(id, undefined);
  return (
    <DrillLink
      href={workloadHref(id, { tab: "findings" })}
      title={typeof children === "string" ? children : profile.name}
      subtitle={profile.line ? `${profile.line}.` : undefined}
      size="xl"
      modal={() => <WorkloadDetail id={id} />}
      className={className}
    >
      {children}
    </DrillLink>
  );
}
