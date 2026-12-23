"use client";

import { RowOf } from "@/components/block-boundary";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, TableScroll, Tag } from "../ui";
import { Banner, EmptyState } from "../overlays";
import { Checkbox } from "../forms";
import { Pick } from "../select";
import { Chips, FilterBar, SearchBox, type Chip } from "../filters";
import { Figures, PageHeader, Section } from "../section";
import { WindowPick, winMs, type Win } from "../window-pick";
import { ApproveDialog } from "../approve";
import { Deadline, useNow } from "../gate-form";
import { ANSWERED_PATH, answeredReadOf, openItem, type Opened } from "@/lib/api/approvals-ui";
import { inboxOf } from "@/lib/api/l5";
import { useInboxLive } from "./live";
import { isAbort } from "@/lib/api/http";
import { stamp } from "@/lib/when";
import { DrillModal } from "../drill";
import { useResource } from "../shell/resource";
import { DataState } from "../shell/states";
import { sampleGates } from "@/lib/gates";
import { BatchDialog, Eligibility, GovernanceDialog, HoldDialog, MissingDialog, Needs, RequestFormDialog, WorkloadHoldDialog } from "./answer-dialog";
import { AnsweredTable, RunPathDialog } from "./answered";
import { ExceptionsView } from "./exceptions";
import { RequestDialog } from "../add/request-view";
import { DecidedHolds } from "./decided-holds";
import { groupsFor, overdueGroups, type Group } from "./groups";
import { GroupApproveDialog } from "./group-dialog";
import { answeredKindLabel, batchCheck, byUrgency, counts, gateName, overdueFigure, itemKey as key, kindLabel, matches, pageHref, personLabel, sameKind, type InboxItem, type Kind, type View, type Waiting } from "./model";

/**
 * Approvals: one inbox for everything waiting for a person, as the service's `GET /api/inbox` lists it, ordered by
 * what runs out first.
 *
 * Views: mine to answer (the service says you may, or did not say), waiting on others (the service says you may
 * not, with its reason on the row), overdue (either, past its deadline), answered and exceptions. A row opens its answer over the page (rows never navigate); several
 * rows can be answered together where each takes a plain yes or no, once one of them was opened. Every read and answer
 * goes through lib/api/approvals-ui.ts.
 *
 * Stable hooks for browser journeys: each waiting row is a `tr` with `data-inbox-kind` and `data-inbox-id` and shows
 * the item id as text; its button is named "Answer" or "Open"; the filters sit in a region with `role="search"`.
 */

export type { Opened };

/** The runs whose kept answers could not be read: the answered list leaves them out, so this says it does. "" for none. */
export const notReadableLine = (runs: readonly string[]): string =>
  runs.length ? `The answers kept on ${runs.length === 1 ? "1 run" : `${runs.length} runs`} could not be read, so they are not listed: ${runs.slice(0, 5).join(", ")}${runs.length > 5 ? ` and ${runs.length - 5} more` : ""}.` : "";

/** The line shown while no worker is alive (`deadlines_paused`): nothing expires, escalates or warns until one runs again. */
export const DEADLINES_PAUSED_LINE = "Deadlines are paused: no worker is running, so nothing expires, escalates or warns until one is.";

/** One short line while the service says deadlines are paused; nothing otherwise. */
export function DeadlinesPausedLine({ paused }: { paused: boolean }) {
  return paused ? <p className="text-[11.5px] text-warn" data-deadlines-paused="">{DEADLINES_PAUSED_LINE}</p> : null;
}

/** The ticks still standing after a read: an item that left the inbox (answered elsewhere, timed out) is no longer ticked. The same set comes back when nothing left. */
export function keptTicks(picked: ReadonlySet<string>, items: readonly Pick<InboxItem, "kind" | "id">[]): Set<string> {
  const present = new Set(items.map(key));
  const kept = new Set([...picked].filter((k) => present.has(k)));
  return kept.size === picked.size ? (picked as Set<string>) : kept;
}

/** Where focus goes after a dialog closes when the control that opened it has gone: the first row's Answer, else the list itself; null when focus is still somewhere real. */
export function focusFallback(active: { isConnected: boolean } | null, body: unknown, list: { querySelector: (sel: string) => unknown } | null): unknown {
  if (active && active !== body && active.isConnected) return null;
  return list?.querySelector(".af-inbox-open") ?? list;
}

/** How long ago, short: `40s`, `12m`, `3h 5m`, `2d 4h`. */
function span(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

/** The empty line: "None you can see" when the service filtered the inbox to your scope and nothing is left (contracts/16 section 6). */
export function emptyTitle(view: Waiting | "overdue", scoped: boolean | null, anyWaiting: boolean): string {
  if (scoped === true && !anyWaiting) return "None you can see";
  return view === "mine" ? "Nothing is waiting for you" : view === "others" ? "Nothing is waiting on others" : "Nothing is overdue";
}

export function InboxView() {
  // The inbox kept current: the service's stream, counts polling as the fallback, nothing while the tab is hidden.
  const { read, error, reload: load } = useInboxLive();

  const now = useNow(15_000);
  const [view, setView] = useState<View>("mine");
  const [kind, setKind] = useState<Kind | "">("");
  const [q, setQ] = useState("");
  const [win, setWin] = useState<Win>("30d");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState<Opened | null>(null);
  // The row being opened while the record its dialog answers on is read (a run gate, a hold, a tool server, a policy change).
  const [opening, setOpening] = useState<InboxItem | null>(null);
  const [pathOf, setPathOf] = useState("");
  const openSeq = useRef(0);
  // Every item opened on this page: answering several together needs one of the ticked items read first.
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const open = opened?.item ?? null;
  // A dialog gives focus back to the control that opened it; when that row has left the list (answered), focus goes to
  // the first row's Answer, or the list itself, instead of falling to the page body.
  const list = useRef<HTMLDivElement | null>(null);
  const refocus = () =>
    requestAnimationFrame(() => {
      const next = focusFallback(document.activeElement, document.body, list.current) as HTMLElement | null;
      next?.focus({ preventScroll: true });
    });
  const setOpen = (i: InboxItem | null) => {
    const mine = ++openSeq.current;
    if (!i || !read) {
      setOpened(null);
      setOpening(null);
      return refocus();
    }
    setSeen((s) => (s.has(key(i)) ? s : new Set(s).add(key(i))));
    setOpening(i);
    void openItem(i)
      .then((o) => {
        if (mine === openSeq.current) setOpened(o);
      })
      .catch((e) => {
        if (!isAbort(e) && mine === openSeq.current) setOpened({ item: i, missing: (e as Error).message });
      })
      .finally(() => {
        if (mine === openSeq.current) setOpening(null);
      });
  };
  const [batch, setBatch] = useState<InboxItem[] | null>(null);
  /** The batch's items picked at random when it opened, read before a shared yes. */
  const [sample, setSample] = useState<string[]>([]);
  /** One onboarding's approvals, approved as one. */
  const [group, setGroup] = useState<Group | null>(null);

  const items = useMemo(() => [...(read?.items ?? [])].sort(byUrgency), [read]);
  const c = counts(items, now);
  const waitingView: Waiting | null = view === "mine" || view === "others" ? view : null;
  // The views that list waiting items: mine, others, and overdue (yours or others', each row saying which).
  const listed: Waiting | "overdue" | null = view === "overdue" ? "overdue" : waitingView;
  const keep = (i: InboxItem) => sameKind(i.kind, kind) && matches(i, q);
  // One onboarding is one row: grouped over every waiting item before the view is chosen, so its parts stay together.
  const shownGroups = listed === "overdue" ? overdueGroups(items, now, keep) : waitingView === null ? [] : groupsFor(items, waitingView, keep);
  const from = win === "all" ? 0 : now - winMs(win);
  // The answered listing is read once the inbox itself is on the page: its figure stands beside the others, and it never holds the inbox up.
  const answeredRes = useResource(read || view === "answered" ? ANSWERED_PATH : null, answeredReadOf);
  const gatesRes = useResource(view === "answered" ? "/api/approvals" : null, inboxOf);
  const lost = notReadableLine(gatesRes.data?.closed_not_readable ?? []);
  const answered = (answeredRes.data?.items ?? []).filter((a) => (Date.parse(a.at) || 0) >= from);
  const answeredShown = answered.filter((a) => sameKind(a.kind, kind) && (!q.trim() || [a.subject, a.title, a.id, a.by, answeredKindLabel(a.kind)].some((x) => x.toLowerCase().includes(q.trim().toLowerCase()))));
  const answeredCount = answeredRes.data ? answered.length : undefined;
  const pickedItems = items.filter((i) => picked.has(key(i)));
  // A ticked item that has left the inbox (answered elsewhere, timed out) is no longer ticked.
  useEffect(() => {
    if (!read) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the ticks follow each new read of the inbox
    setPicked((p) => keptTicks(p, read.items));
  }, [read]);
  const can = batchCheck(pickedItems, seen);

  const failed = error || read?.failure || "";
  const kindsShown = read?.kinds ?? [];
  // Counted only from a read that succeeded: a failed read shows no figure on the chip, never a zero.
  const overdueCount = overdueFigure(read, error, now);

  const views: Chip[] = [
    { value: "mine", label: "Mine to answer", count: read ? c.mine : undefined, active: view === "mine" },
    { value: "others", label: "Waiting on others", count: read ? c.others : undefined, active: view === "others" },
    { value: "overdue", label: "Overdue", count: overdueCount, active: view === "overdue", tone: overdueCount ? "err" : undefined },
    { value: "answered", label: "Answered", count: answeredCount, active: view === "answered" },
    { value: "exceptions", label: "Exceptions", active: view === "exceptions" },
  ];
  const dash = "—";
  const answeredDone = () => {
    setPicked(new Set());
    void load();
  };
  // What every answer dialog is given: closing, a taken answer (read everything again), a 409 (read everything again, keep the ticks).
  const props = { onClose: () => setOpen(null), onAnswered: answeredDone, onReload: () => void load() };

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <PageHeader title="Approvals">Everything waiting for a person, in one list.</PageHeader>

      {failed && (
        <Banner tone="err" title="Could not read the inbox">
          {failed}
        </Banner>
      )}

      <Figures
        items={[
          { k: "Mine to answer", v: read ? c.mine : dash },
          { k: "Waiting on others", v: read ? c.others : dash },
          { k: "Overdue", v: read ? c.overdue : dash },
          { k: "Due within the hour", v: read ? c.soon : dash },
          { k: `Answered · ${win === "all" ? "all time" : win}`, v: answeredCount ?? dash },
        ]}
      />

      <div ref={list} tabIndex={-1} className="focus:outline-none">
      <Section
        title="Inbox"
        hue="approvals"
        meta={read && !read.failure ? (read.scoped ? "What you may see" : undefined) : undefined}
        action={
          listed !== null && pickedItems.length > 0 ? (
            <span className="flex flex-wrap items-center gap-1.5">
              {!can.ok && <span className="max-w-[52ch] text-[11px] leading-[1.4] text-warn">{can.reason}</span>}
              <Button size="sm" variant="solid" tone="warn" disabled={!can.ok} onClick={() => (setSample(sampleGates(pickedItems.map(key))), setBatch(pickedItems))}>
                Answer {pickedItems.length} together
              </Button>
              <Button size="sm" variant="solid" tone="neutral" onClick={() => setPicked(new Set())}>
                Clear
              </Button>
            </span>
          ) : view === "answered" ? (
            <WindowPick value={win} onChange={setWin} />
          ) : undefined
        }
      >
        <div role="search" aria-label="Filter the inbox">
        <FilterBar
          count={(kind ? 1 : 0) + (q.trim() ? 1 : 0)}
          onClear={() => {
            setKind("");
            setQ("");
          }}
        >
          <Chips items={views} onToggle={(v) => setView(v as View)} />
          <span className="w-full sm:w-56">
            <Pick aria-label="Kind" value={kind} onChange={(v) => setKind(v as Kind | "")} options={[{ value: "", label: "Every kind" }, ...kindsShown.map((k) => ({ value: k, label: kindLabel(k) }))]} />
          </span>
          <SearchBox value={q} onChange={setQ} placeholder="What, who asked, id" width="w-full sm:w-[260px]" />
        </FilterBar>
        </div>

        <DeadlinesPausedLine paused={read?.deadlinesPaused === true} />

        {!read && !error && <p className="text-[12px] text-faint">Reading the inbox…</p>}

        {read && !failed && listed !== null && shownGroups.length === 0 && (
          <EmptyState
            title={emptyTitle(listed, read.scoped, items.length > 0)}
            action={
              // The next place something waits, when this view is empty and another is not.
              !kind && !q.trim() && listed !== "others" && c.others > 0 ? (
                <Button size="sm" variant="solid" tone="neutral" onClick={() => setView("others")}>
                  See what waits on others ({c.others})
                </Button>
              ) : !kind && !q.trim() && listed !== "mine" && c.mine > 0 ? (
                <Button size="sm" variant="solid" tone="neutral" onClick={() => setView("mine")}>
                  See what is yours to answer ({c.mine})
                </Button>
              ) : undefined
            }
          />
        )}

        {read && !failed && listed !== null && shownGroups.length > 0 && (
          <TableScroll stack className="-mx-4 -mb-4 af-list af-list-tall max-w-none! border-t border-line max-sm:max-h-none!">
            <table className="w-full min-w-[1020px] border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-line text-left text-[10.5px] text-faint">
                  <th className="w-9 py-2 pr-0 pl-4" />
                  <th className="px-3 py-2 font-medium">What is asked</th>
                  <th className="px-3 py-2 font-medium">Asked by</th>
                  <th className="px-3 py-2 font-medium">Who may answer</th>
                  <th className="px-3 py-2 font-medium">Waiting</th>
                  <th className="px-3 py-2 font-medium">Deadline</th>
                  <th className="py-2 pr-4 pl-3" />
                </tr>
              </thead>
              <tbody>
                {shownGroups.map((g) => (
<RowOf key={g.key} what="This approval" table draw={() => {
                  if (g.items.length > 1) {
                    const first = g.items.reduce((a, b) => ((Date.parse(a.asked_at ?? "") || Infinity) <= (Date.parse(b.asked_at ?? "") || Infinity) ? a : b));
                    const since = first.asked_at ? Date.parse(first.asked_at) : NaN;
                    const deadline = g.items.map((x) => x.deadline).filter((x): x is string => Boolean(x)).sort()[0] ?? null;
                    const mine = g.items.filter((x) => x.can_answer !== false).length;
                    return (
                      <tr key={g.key} data-inbox-group={g.workload ?? g.key} onClick={() => setGroup(g)} className="cursor-pointer border-b border-line align-top transition-colors last:border-b-0 hover:bg-raise/40">
                        <td className="py-2.5 pr-0 pl-4" />
                        <td className="max-w-[420px] min-w-[260px] px-3 py-2.5 max-sm:max-w-none max-sm:min-w-0">
                          <span className="flex flex-col gap-1">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <Tag tone="neutral">Onboarding</Tag>
                              <span className="text-[11px] text-dim">{g.items.length} approvals</span>
                            </span>
                            <span className="leading-[1.45] text-fg">{g.name}</span>
                            <span className="text-[11px] text-dim">{g.items.map((x) => kindLabel(x.kind)).join(" · ")}</span>
                          </span>
                        </td>
                        <td className="max-w-[200px] px-3 py-2.5 break-words text-dim max-sm:max-w-none">{personLabel(first.asked_by) || "not recorded"}</td>
                        <td className="max-w-[300px] px-3 py-2.5 text-[11.5px] text-dim max-sm:max-w-none">{mine === g.items.length ? "You can approve every part" : mine ? `You can approve ${mine} of ${g.items.length} parts` : "Others approve these parts"}</td>
                        <td className="tnum px-3 py-2.5 whitespace-nowrap text-dim">{Number.isNaN(since) ? "not recorded" : span(now - since)}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{deadline ? <Deadline deadline={deadline} now={now} /> : <span className="text-faint" title="No deadline">—</span>}</td>
                        <td className="py-2.5 pr-4 pl-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <Button size="sm" variant="solid" tone={mine ? "warn" : "neutral"} onClick={() => setGroup(g)}>
                            {mine ? "Approve" : "Open"}
                          </Button>
                        </td>
                      </tr>
                    );
                  }
                  const i = g.items[0];
                  const since = i.asked_at ? Date.parse(i.asked_at) : NaN;
                  const k = key(i);
                  return (
                    <tr
                      key={k}
                      data-inbox-kind={i.kind}
                      data-inbox-id={i.id}
                      onClick={() => setOpen(i)}
                      className={`cursor-pointer border-b border-line align-top transition-colors last:border-b-0 hover:bg-raise/40 max-sm:flex-row! max-sm:flex-wrap max-sm:items-center max-sm:gap-x-3! ${picked.has(k) ? "bg-raise/40" : ""}`}
                    >
                      <td data-label="" className="py-2.5 pr-0 pl-4 max-sm:order-last max-sm:flex! max-sm:w-auto! max-sm:items-center" onClick={(e) => e.stopPropagation()}>
                        <Checkbox
                          aria-label={`Tick ${i.title}`}
                          checked={picked.has(k)}
                          onChange={(on) =>
                            setPicked((s) => {
                              const n = new Set(s);
                              if (on) n.add(k);
                              else n.delete(k);
                              return n;
                            })
                          }
                        />
                      </td>
                      <td data-label="" className="max-w-[420px] min-w-[260px] px-3 py-2.5 max-sm:order-first max-sm:max-w-none max-sm:min-w-0">
                        <span className="flex flex-col gap-1">
                          <span className="flex flex-wrap items-center gap-1.5">
                            <Tag tone={i.kind === "run_gate" || i.kind === "budget_hold" ? "warn" : "neutral"}>{kindLabel(i.kind)}</Tag>
                            <span className="text-[11px] text-dim">{i.subject.name}</span>
                          </span>
                          {gateName(i.detail) && <span className="text-[11px] text-dim">{gateName(i.detail)}</span>}
                          <span className="line-clamp-2 leading-[1.45] text-fg">{i.title}</span>
                          <span className="font-mono text-[10.5px] break-all text-faint">{i.id}</span>
                        </span>
                      </td>
                      <td className="max-w-[200px] px-3 py-2.5 break-words text-dim max-sm:max-w-none">{personLabel(i.asked_by) || "not recorded"}</td>
                      <td className="max-w-[300px] px-3 py-2.5 max-sm:max-w-none">
                        <span className="flex flex-col gap-0.5">
                          <Eligibility item={i} />
                          <Needs permission={i.permission} />
                        </span>
                      </td>
                      <td className="tnum px-3 py-2.5 whitespace-nowrap text-dim" title={i.asked_at ? stamp(i.asked_at) : undefined}>
                        {Number.isNaN(since) ? "not recorded" : span(now - since)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{i.deadline ? <Deadline deadline={i.deadline} now={now} /> : <span className="text-faint" title="No deadline">—</span>}</td>
                      <td data-label="" className="py-2.5 pr-4 pl-3 text-right whitespace-nowrap max-sm:order-last max-sm:w-auto!" onClick={(e) => e.stopPropagation()}>
                        <span className="inline-flex gap-1.5">
                          {i.kind === "run_gate" && (
                            <Button size="sm" variant="solid" tone="neutral" onClick={() => setPathOf(i.id)}>
                              Path
                            </Button>
                          )}
                          <Button size="sm" variant="solid" tone={i.can_answer === false ? "neutral" : "warn"} className="af-inbox-open" onClick={() => setOpen(i)}>
                            {i.can_answer === false ? "Open" : "Answer"}
                          </Button>
                        </span>
                      </td>
                    </tr>
                  );
                }} />
))}
              </tbody>
            </table>
          </TableScroll>
        )}

        {view === "exceptions" && <ExceptionsView />}
        {view === "answered" && lost && <p role="alert" data-answers-unreadable="" className="m-0 text-[12px] break-words text-err">{lost}</p>}
        {view === "answered" && (
          <DataState resource={answeredRes} what="Answered approvals" empty="Nothing was answered yet" isEmpty={(d) => d.items.length === 0}>
            {() => (answeredShown.length === 0 ? <EmptyState title="Nothing was answered in this window" /> : <AnsweredTable items={answeredShown} />)}
          </DataState>
        )}
      </Section>
      </div>

      {/* A run's budget hold, once decided, is kept apart from the answered listing (GET /api/budget/holds): shown beside it. */}
      {view === "answered" && <DecidedHolds from={from} kind={kind} q={q} />}

      {opening && !opened && (
        <DrillModal title={opening.title} subtitle={kindLabel(opening.kind)} size="md" onClose={() => setOpen(null)}>
          <p className="p-4 text-[12px] text-faint">Reading what it answers on…</p>
        </DrillModal>
      )}
      {pathOf && <RunPathDialog run={pathOf} onClose={() => setPathOf("")} />}
      {open && opened?.gate && (
        <ApproveDialog
          gates={[opened.gate]}
          readings={{ [open.id]: { can_answer: open.can_answer, why_not: open.why_not, nobody_can_answer: open.nobody_can_answer, nobody_why: open.nobody_why } }}
          href={pageHref(open)}
          onClose={() => setOpen(null)}
          onAnswered={answeredDone}
        />
      )}
      {open && opened?.missing !== undefined && open.kind === "run_gate" && <MissingDialog item={open} why={opened.missing} onClose={() => setOpen(null)} />}
      {open && read && open.kind === "budget_hold" && <HoldDialog item={open} hold={opened?.hold} why={opened?.missing} {...props} />}
      {open && read && open.kind === "workload_budget_hold" && <WorkloadHoldDialog item={open} {...props} />}
      {open && read && open.kind === "approval_request" && open.detail.shape !== "decision" && <RequestFormDialog item={open} {...props} />}
      {open && read && open.kind === "add_request" && <RequestDialog id={open.id} onClose={() => setOpen(null)} onChanged={answeredDone} />}
      {open && read && !["run_gate", "budget_hold", "workload_budget_hold", "add_request"].includes(open.kind) && !(open.kind === "approval_request" && open.detail.shape !== "decision") && <GovernanceDialog item={open} {...props} />}
      {group && (
        <GroupApproveDialog
          group={group}
          onClose={() => setGroup(null)}
          onAnswered={() => void load()}
          onOpenPart={(i) => {
            setGroup(null);
            setOpen(i);
          }}
        />
      )}
      {/* A picked item's own dialog takes the batch's place while it is read. */}
      {batch && read && !open && !opening && (
        <BatchDialog
          items={batch}
          sample={sample}
          seen={seen}
          onRead={setOpen}
          onClose={() => {
            setBatch(null);
            refocus();
          }}
          onAnswered={answeredDone}
        />
      )}
    </div>
  );
}
