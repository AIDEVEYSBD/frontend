"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Status, TableScroll, Tag } from "../ui";
import { Banner, EmptyState } from "../overlays";
import { Checkbox } from "../forms";
import { Pick } from "../select";
import { Chips, FilterBar, SearchBox, type Chip } from "../filters";
import { Figures, PageHeader, Section } from "../section";
import { WindowPick, winMs, type Win } from "../window-pick";
import { ApproveDialog } from "../approve";
import { Deadline, useNow } from "../gate-form";
import { readInbox, type InboxRead } from "@/lib/api/approvals-ui";
import type { Gate } from "@/lib/api/l5";
import type { BudgetHold } from "@/lib/api/pending";
import { isAbort } from "@/lib/api/http";
import { stamp } from "@/lib/when";
import { BatchDialog, Eligibility, GovernanceDialog, HoldDialog, MissingDialog, Needs, RequestFormDialog, WorkloadHoldDialog } from "./answer-dialog";
import { batchCheck, byUrgency, counts, itemKey as key, kindLabel, matches, pageHref, personLabel, sameKind, viewOf, type InboxItem, type Kind, type View } from "./model";

/**
 * Approvals: one inbox for everything waiting for a person, as the service's `GET /api/inbox` lists it, ordered by
 * what runs out first.
 *
 * Three views: mine to answer (the service says you may, or did not say), waiting on others (the service says you may
 * not, with its reason on the row), and answered. A row opens its answer over the page (rows never navigate); several
 * rows can be answered together where each takes a plain yes or no, once one of them was opened. Every read and answer
 * goes through lib/api/approvals-ui.ts.
 *
 * Stable hooks for browser journeys: each waiting row is a `tr` with `data-inbox-kind` and `data-inbox-id` and shows
 * the item id as text; its button is named "Answer" or "Open"; the filters sit in a region with `role="search"`.
 */

/** How often the inbox is read while the tab is visible (the inbox's polling interval); the lists behind it follow their own 30 s (lib/api/approvals-ui.ts). */
const EVERY_MS = 10_000;

/**
 * The item being answered, with the run gate or budget hold it was opened on, kept here rather than looked up in the
 * polled read: once answered, the item leaves the next read, and the dialog must stay to show what the answer did.
 */
export interface Opened {
  item: InboxItem;
  gate?: Gate;
  hold?: BudgetHold;
  /** Why a run gate's or hold's own record is missing from the read, when it is. */
  missing?: string;
}

/**
 * What a row opens, taken from the read at the moment it is opened and then kept in the page's state: a run gate with
 * its full record, a budget hold with its record, or, when the gate's record is not in the read, why (the failed
 * list's sentence, or that the gate may have been answered or timed out).
 */
export function openedFor(i: InboxItem, read: Pick<InboxRead, "gates" | "holds" | "sources">): Opened {
  if (i.kind === "run_gate") {
    const gate = read.gates[i.id];
    const failed = read.sources.find((s) => s.kinds.includes("run_gate") && s.state !== "ok");
    return gate ? { item: i, gate } : { item: i, missing: failed ? failed.message : "The run gates list did not include this run; it may have been answered or timed out. Read the inbox again." };
  }
  if (i.kind === "budget_hold") return { item: i, hold: read.holds[i.id] };
  return { item: i };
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
export function emptyTitle(view: Exclude<View, "answered">, scoped: boolean | null, anyWaiting: boolean): string {
  if (scoped === true && !anyWaiting) return "None you can see";
  return view === "mine" ? "Nothing is waiting for you" : "Nothing is waiting on others";
}

export function InboxView() {
  const [read, setRead] = useState<InboxRead | null>(null);
  const [error, setError] = useState("");
  // Reads never overlap, and an older read never lands over a newer one: each read takes a number, and only the latest is kept.
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The last read kept, so the next one skips addresses this service does not serve and reads the lists on their own interval.
  const last = useRef<InboxRead | null>(null);
  // A full read asked for after an answer stays asked for until a full read lands, even if a timed read overtakes it.
  const forced = useRef(false);
  const load = useCallback(async (force = false): Promise<number> => {
    if (force) forced.current = true;
    const full = forced.current;
    const mine = ++seq.current;
    try {
      const r = await readInbox(last.current, { force: full });
      if (mine === seq.current) {
        if (full) forced.current = false;
        last.current = r;
        setRead(r);
        setError("");
      }
      return r.retryAfterS;
    } catch (e) {
      // Leaving the page cancels its reads: that is not a failure anyone needs to read.
      if (!isAbort(e) && mine === seq.current) setError((e as Error).message);
      return 0;
    }
  }, []);
  // The next read is scheduled when the last one has finished, at least `Retry-After` later, and not while the tab is hidden.
  useEffect(() => {
    let stopped = false;
    const stop = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
    const hidden = () => document.visibilityState === "hidden";
    let running = false;
    const cycle = async () => {
      if (running) return;
      stop();
      if (stopped || hidden()) return;
      running = true;
      const wait = await load();
      running = false;
      if (!stopped && !hidden()) timer.current = setTimeout(cycle, Math.max(EVERY_MS, wait * 1000));
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void cycle();
      else stop();
    };
    void cycle();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      stop();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const now = useNow(15_000);
  const [view, setView] = useState<View>("mine");
  const [kind, setKind] = useState<Kind | "">("");
  const [q, setQ] = useState("");
  const [win, setWin] = useState<Win>("30d");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState<Opened | null>(null);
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
    if (!i || !read) {
      setOpened(null);
      return refocus();
    }
    setSeen((s) => (s.has(key(i)) ? s : new Set(s).add(key(i))));
    setOpened(openedFor(i, read));
  };
  const [batch, setBatch] = useState<InboxItem[] | null>(null);

  const items = useMemo(() => [...(read?.items ?? [])].sort(byUrgency), [read]);
  const c = counts(items, now);
  const waiting = items.filter((i) => view !== "answered" && viewOf(i) === view && sameKind(i.kind, kind) && matches(i, q));
  const from = win === "all" ? 0 : now - winMs(win);
  const answered = (read?.answered ?? []).filter((a) => (Date.parse(a.at) || 0) >= from);
  const answeredShown = answered.filter((a) => sameKind(a.kind, kind) && (!q.trim() || [a.subject, a.title, a.id, a.by, kindLabel(a.kind)].some((x) => x.toLowerCase().includes(q.trim().toLowerCase()))));
  const pickedItems = items.filter((i) => picked.has(key(i)));
  // A ticked item that has left the inbox (answered elsewhere, timed out) is no longer ticked.
  useEffect(() => {
    if (!read) return;
    setPicked((p) => keptTicks(p, read.items));
  }, [read]);
  const can = batchCheck(pickedItems, seen);

  // The facts lists only add detail to the service's items: one short line says which could not be read.
  const unread = read?.sources.filter((s) => s.state === "failed") ?? [];
  const notServed = read?.sources.filter((s) => s.state === "not_served") ?? [];
  const failed = error || read?.failure || "";
  const kindsShown = read?.kinds ?? [];

  const views: Chip[] = [
    { value: "mine", label: "Mine to answer", count: read ? c.mine : undefined, active: view === "mine" },
    { value: "others", label: "Waiting on others", count: read ? c.others : undefined, active: view === "others" },
    { value: "answered", label: "Answered", count: read ? answered.length : undefined, active: view === "answered" },
  ];
  const dash = "—";
  const answeredDone = () => {
    setPicked(new Set());
    void load(true);
  };
  // What every answer dialog is given: closing, a taken answer (read everything again), a 409 (read everything again, keep the ticks).
  const props = { onClose: () => setOpen(null), onAnswered: answeredDone, onReload: () => void load(true) };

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
          { k: `Answered · ${win === "all" ? "all time" : win}`, v: read ? answered.length : dash },
        ]}
      />

      <div ref={list} tabIndex={-1} className="focus:outline-none">
      <Section
        title="Inbox"
        hue="approvals"
        meta={read && !read.failure ? (read.scoped ? "What you may see" : undefined) : undefined}
        action={
          view !== "answered" && pickedItems.length > 0 ? (
            <span className="flex flex-wrap items-center gap-1.5">
              {!can.ok && <span className="max-w-[52ch] text-[11px] leading-[1.4] text-warn">{can.reason}</span>}
              <Button size="sm" variant="solid" tone="warn" disabled={!can.ok} onClick={() => setBatch(pickedItems)}>
                Answer {pickedItems.length} together
              </Button>
              <Button size="sm" variant="solid" tone="err" onClick={() => setPicked(new Set())}>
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

        {unread.length > 0 && (
          <p className="text-[11.5px] text-warn" title={unread.map((s) => `${s.path}: ${s.message}`).join("\n")}>
            Details not read: {unread.map((s) => s.label).join(", ")}.
          </p>
        )}
        {notServed.length > 0 && <p className="text-[11.5px] text-faint">Details not available on this service yet: {notServed.map((s) => s.label).join(", ")}.</p>}

        {!read && !error && <p className="text-[12px] text-faint">Reading the inbox…</p>}

        {read && !failed && view !== "answered" && waiting.length === 0 && <EmptyState title={emptyTitle(view, read.scoped, items.length > 0)} />}

        {read && !failed && view !== "answered" && waiting.length > 0 && (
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
                {waiting.map((i) => {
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
                      <td className="px-3 py-2.5 whitespace-nowrap">{i.deadline ? <Deadline deadline={i.deadline} now={now} /> : <span className="text-faint">None</span>}</td>
                      <td data-label="" className="py-2.5 pr-4 pl-3 text-right whitespace-nowrap max-sm:order-last max-sm:w-auto!" onClick={(e) => e.stopPropagation()}>
                        <Button size="sm" variant="solid" tone={i.can_answer === false ? "neutral" : "warn"} className="af-inbox-open" onClick={() => setOpen(i)}>
                          {i.can_answer === false ? "Open" : "Answer"}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        )}

        {read && view === "answered" && (
          <>
            {read.answeredCut && <p className="text-[11.5px] text-faint">Run gates: the service lists its last 100 answers only.</p>}
            {answeredShown.length === 0 ? (
              <EmptyState title="Nothing was answered in this window" />
            ) : (
              <TableScroll stack className="-mx-4 -mb-4 af-list af-list-tall max-w-none! border-t border-line max-sm:max-h-none!">
                <table className="w-full min-w-[900px] border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-line text-left text-[10.5px] text-faint">
                      <th className="py-2 pr-3 pl-4 font-medium">Answered</th>
                      <th className="px-3 py-2 font-medium">What</th>
                      <th className="px-3 py-2 font-medium">Answer</th>
                      <th className="px-3 py-2 font-medium">By</th>
                      <th className="py-2 pr-4 pl-3 font-medium">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {answeredShown.map((a) => (
                      <tr key={`${a.kind}:${a.id}:${a.at}`} className="border-b border-line align-top last:border-b-0">
                        <td className="tnum py-2.5 pr-3 pl-4 whitespace-nowrap text-dim">{stamp(a.at)}</td>
                        <td data-label="" className="max-w-[360px] px-3 py-2.5 max-sm:order-first max-sm:max-w-none">
                          <span className="flex flex-col gap-1">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <Tag>{kindLabel(a.kind)}</Tag>
                              <span className="font-medium break-words text-fg">{a.subject}</span>
                            </span>
                            <span className="font-mono text-[10.5px] break-all text-faint">{a.id}</span>
                          </span>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="flex flex-col items-start gap-1">
                            <Status tone={a.tone}>{a.outcome}</Status>
                            {a.override && <Tag tone="warn">Platform-admin override</Tag>}
                          </span>
                        </td>
                        <td className="max-w-[200px] px-3 py-2.5 break-words text-fg max-sm:max-w-none">{a.by || "not recorded"}</td>
                        <td className="max-w-[360px] py-2.5 pr-4 pl-3 leading-[1.45] text-dim max-sm:max-w-none">{a.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </>
        )}
      </Section>
      </div>

      {open && opened?.gate && (
        <ApproveDialog
          gates={[opened.gate]}
          readings={{ [open.id]: { can_answer: open.can_answer, why_not: open.why_not, nobody_can_answer: open.nobody_can_answer, nobody_why: open.nobody_why } }}
          href={pageHref(open)}
          onClose={() => setOpen(null)}
          onAnswered={answeredDone}
        />
      )}
      {open && opened?.missing !== undefined && <MissingDialog item={open} why={opened.missing} onClose={() => setOpen(null)} />}
      {open && read && open.kind === "budget_hold" && <HoldDialog item={open} hold={opened?.hold} {...props} />}
      {open && read && open.kind === "workload_budget_hold" && <WorkloadHoldDialog item={open} {...props} />}
      {open && read && open.kind === "approval_request" && open.detail.shape !== "decision" && <RequestFormDialog item={open} {...props} />}
      {open && read && !["run_gate", "budget_hold", "workload_budget_hold"].includes(open.kind) && !(open.kind === "approval_request" && open.detail.shape !== "decision") && <GovernanceDialog item={open} {...props} />}
      {batch && read && (
        <BatchDialog
          items={batch}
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
