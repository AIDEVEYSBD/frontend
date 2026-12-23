"use client";

import { RowOf } from "@/components/block-boundary";
import { useEffect, useState } from "react";
import { Button, Mono, TableScroll, Tag } from "./ui";
import { Pick } from "./select";
import { Chips, type Chip } from "./filters";
import { PageHeader, Section } from "./section";
import { WindowPick, winMs, type Win } from "./window-pick";
import { NotConnected, NotBuiltValue } from "./pending";
import { notBuilt, notBuiltOf } from "@/lib/not-built";
import { ask, type AccessEvent, type AccessLog, type Answer } from "@/lib/api/pending";
import { readUsers } from "@/lib/api/l2";
import { DrillLink, useDrill } from "./drill";
import { stamp } from "@/lib/when";
import { useSession } from "@/lib/use-session";

/**
 * The access log: who opened which record, and when (`GET /api/access-log`).
 *
 * Reads, not changes: a record viewed, downloaded or exported. The person,
 * kind and time filters are sent to the platform (`subject`, `kind`, `since`,
 * `limit`); `total` counts every match. A field the answer names in
 * `not_built` (a person's team) says so. No row is ever made up.
 *
 * Wave 2 (api/observability.md section 8.3): each event carries `data_class`
 * (null for rows written before migration 0183: "unknown"), and reads of a
 * record's content through Runs, model calls and Activity are rows of kind
 * `run`, `call` and `explore` (`identity.access.record_read`).
 */

/** An access event as authz's `GET /api/access-log` answers it after 0183 (ahead of `lib/api/pending.ts`'s type). */
export type Event = Omit<AccessEvent, "kind"> & { kind: AccessEvent["kind"] | "call" | "explore"; data_class?: string | null };
type Kind = Event["kind"];

const KINDS: { id: Kind; label: string }[] = [
  { id: "run", label: "Run" },
  { id: "evidence", label: "Evidence pack" },
  { id: "deliverable", label: "Deliverable" },
  { id: "document", label: "Document" },
  { id: "dataset", label: "Dataset" },
  { id: "finding", label: "Finding" },
  { id: "call", label: "Model call" },
  { id: "explore", label: "Activity page" },
];
const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.id, k.label])) as Record<Kind, string>;
const ACTION_LABEL: Record<AccessEvent["action"], string> = { viewed: "Viewed", downloaded: "Downloaded", exported: "Exported" };
const PAGE = 200;

/** The record's data class as the log holds it; a row written before the class was recorded reads "unknown". */
export function dataClassText(e: Pick<Event, "data_class">): string {
  return typeof e.data_class === "string" && e.data_class ? e.data_class : "unknown";
}

/** Where a record opens in this console; null where no page takes the record by its id. */
function recordHref(e: Event): string | null {
  switch (e.kind) {
    case "run":
      return `/runs?id=${encodeURIComponent(e.id)}`;
    case "explore":
      // The id of an Activity read is the page's own query, so the same filters open again.
      return `/explore${e.id ? `?${e.id.replace(/^\?/, "")}` : ""}`;
    case "deliverable":
      return `/deliverables?id=${encodeURIComponent(e.id)}`;
    case "evidence":
      return "/evidence";
    case "document":
      return "/knowledge";
    default:
      return null;
  }
}

/** The console's one date format (lib/when.ts), in UTC; an unreadable stamp is shown as it came. */
function when(iso: string): string {
  return stamp(iso) || iso;
}

const sinceOf = (w: Win): string | undefined => (w === "all" ? undefined : new Date(Date.now() - winMs(w)).toISOString());

const HEADERS = ["When", "Person", "Action", "Kind", "Class", "Record", "Run"];

const whoOf = (e: Event) => e.who?.name || e.who?.email || e.who?.sub || "not recorded";

/** The modal's header for an access: the record, who did what and when, and the record's page when one takes it. */
function accessModal(e: Event) {
  return {
    title: e.label || e.id,
    subtitle: `${ACTION_LABEL[e.action] ?? e.action} by ${whoOf(e)} · ${when(e.at)}`,
    href: recordHref(e) ?? undefined,
    size: "md" as const,
  };
}

/** A click on a control inside a row (a link, a button) is the control's; a drag that selected text is not a click. */
function rowClick(ev: React.MouseEvent): boolean {
  if (ev.target instanceof Element && ev.target.closest("a, button, input, select, textarea, label")) return false;
  return !window.getSelection()?.toString();
}

/** One access in full, from the row the page holds; "—" where the log recorded nothing. */
function AccessDetail({ e, teamUnbuilt }: { e: Event; teamUnbuilt: boolean }) {
  const facts: [string, React.ReactNode][] = [
    ["When", when(e.at)],
    ["Person", whoOf(e)],
    ["Email", e.who?.email || "—"],
    ["Team", teamUnbuilt ? <NotBuiltValue key="team" field="events[].who.team" /> : e.who?.team || "—"],
    ["Subject", e.who?.sub ? <Mono key="sub" className="text-[11px] break-all">{e.who.sub}</Mono> : "—"],
    ["Action", ACTION_LABEL[e.action] ?? e.action],
    ["Kind", KIND_LABEL[e.kind] ?? e.kind],
    ["Data class", dataClassText(e)],
    ["Record", e.label || "—"],
    ["Record id", <Mono key="id" className="text-[11px] break-all">{e.id}</Mono>],
    [
      "Run",
      e.run ? (
        <DrillLink key="run" href={`/runs?id=${encodeURIComponent(e.run)}`} className="font-mono text-[11px] break-all underline decoration-line-strong underline-offset-2">
          {e.run}
        </DrillLink>
      ) : (
        "—"
      ),
    ],
  ];
  return (
    <dl className="grid grid-cols-[minmax(96px,auto)_1fr] gap-x-4 gap-y-1.5 p-4 text-[12px]">
      {facts.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-faint">{k}</dt>
          <dd className="min-w-0 break-words text-fg">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The log's rows: one per access, opening the access in a modal; the person's name filters the log to them. */
export function AccessRows({ events, teamUnbuilt, onOpen, onPerson }: { events: Event[]; teamUnbuilt: boolean; onOpen: (e: Event) => void; onPerson: (sub: string) => void }) {
  return (
    <tbody>
      {events.map((e, i) => (
<RowOf key={`${e.id}:${i}`} what="This entry" table draw={() => {
        const href = recordHref(e);
        const name = e.label || e.id;
        return (
          <tr
            key={`${e.at}:${e.who?.sub ?? ""}:${e.kind}:${e.id}:${i}`}
            tabIndex={0}
            aria-label={`${ACTION_LABEL[e.action] ?? e.action} ${name} by ${whoOf(e)}`}
            onClick={(ev) => rowClick(ev) && onOpen(e)}
            onKeyDown={(ev) => ev.key === "Enter" && ev.target === ev.currentTarget && onOpen(e)}
            className="focusable cursor-pointer border-b border-line align-top last:border-b-0 hover:bg-raise/40"
          >
            <td className="tnum w-[7.5rem] py-2.5 pr-3 pl-4 text-dim max-sm:w-auto" title={e.at}>{when(e.at)}</td>
            <td className="max-w-[180px] px-3 py-2.5 max-sm:max-w-none">
              <span className="flex flex-col gap-0.5">
                <button
                  type="button"
                  onClick={() => e.who?.sub && onPerson(e.who.sub)}
                  title="Show only this person"
                  className="focusable w-fit max-w-full cursor-pointer rounded-sm text-left font-medium text-fg hover:underline max-sm:min-h-8 max-sm:break-words sm:truncate"
                >
                  {e.who?.name || e.who?.email || e.who?.sub || "not recorded"}
                </button>
                {/* Email and team each on a line of their own, so a long one never hides the other. */}
                {e.who?.email && e.who.email !== (e.who.name || e.who.email) && <span className="text-[10.5px] text-faint max-sm:break-words sm:truncate" title={e.who.email}>{e.who.email}</span>}
                {e.who?.team && <span className="text-[10.5px] text-faint max-sm:break-words sm:truncate" title={e.who.team}>{e.who.team}</span>}
              </span>
            </td>
            <td className="px-3 py-2.5 whitespace-nowrap text-fg">{ACTION_LABEL[e.action] ?? e.action}</td>
            <td className="px-3 py-2.5 whitespace-nowrap">
              <Tag>{KIND_LABEL[e.kind] ?? e.kind}</Tag>
            </td>
            <td className={`px-3 py-2.5 whitespace-nowrap ${e.data_class ? "text-fg" : "text-faint"}`} data-class={dataClassText(e)}>
              {dataClassText(e).charAt(0).toUpperCase() + dataClassText(e).slice(1)}
            </td>
            {/* The record's id wraps whole, at its hyphens, never cut: it is what the person opened. */}
            <td className="max-w-[360px] min-w-[200px] px-3 py-2.5 break-words max-sm:max-w-none max-sm:min-w-0">
              <span className="flex min-w-0 flex-col gap-0.5" title={e.label ? `${e.label} · ${e.id}` : e.id}>
                {href ? (
                  e.kind === "run" ? (
                    <DrillLink href={href} className="focusable w-fit max-w-full rounded-sm text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg max-sm:inline-flex max-sm:min-h-8 max-sm:items-center">
                      {name}
                    </DrillLink>
                  ) : (
                    <DrillLink
                      href={href}
                      title={accessModal(e).title}
                      subtitle={accessModal(e).subtitle}
                      size="md"
                      modal={() => <AccessDetail e={e} teamUnbuilt={teamUnbuilt} />}
                      className="focusable w-fit max-w-full rounded-sm text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg max-sm:inline-flex max-sm:min-h-8 max-sm:items-center"
                    >
                      {name}
                    </DrillLink>
                  )
                ) : (
                  <span className="text-fg">{name}</span>
                )}
                {e.label && <Mono className="text-[10.5px]">{e.id}</Mono>}
              </span>
            </td>
            <td className="max-w-[220px] min-w-[130px] py-2.5 pr-4 pl-3 max-sm:max-w-none max-sm:min-w-0">
              {e.run && e.kind !== "run" ? (
                <span className="block min-w-0" title={e.run}>
                  <DrillLink href={`/runs?id=${encodeURIComponent(e.run)}`} className="focusable block rounded-sm font-mono text-[10.5px] text-dim break-words hover:underline max-sm:flex max-sm:min-h-8 max-sm:items-center">
                    {e.run}
                  </DrillLink>
                </span>
              ) : (
                <span className="text-faint">—</span>
              )}
            </td>
          </tr>
        );
      }} />
))}
    </tbody>
  );
}

/** The log's door answered 501: not available on this service, with the door, never an empty log. */
export function AccessLogUnserved({ door }: { door: Parameters<typeof NotConnected>[0]["door"] }) {
  return <NotConnected door={door} title="Not available on this service yet: answered 501" compact />;
}

export function AccessLogView() {
  const [subject, setSubject] = useState("");
  const [kind, setKind] = useState<Kind | "">("");
  const [win, setWin] = useState<Win>("7d");
  // The window's start is fixed when the window is picked, so a re-render does not move it.
  const [since, setSince] = useState<string | undefined>(() => sinceOf("7d"));
  const [limit, setLimit] = useState(PAGE);
  const [tick, setTick] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; a: Answer<AccessLog> } | null>(null);
  /** People to pick from: those the identity door lists, and whoever the log itself has named. */
  const [people, setPeople] = useState<Record<string, string>>({});

  const key = JSON.stringify([subject, kind, since ?? "", limit, tick]);
  useEffect(() => {
    let live = true;
    ask<AccessLog>("accessLog", { query: { subject, kind, since, limit } }).then((a) => {
      if (!live) return;
      setAnswer({ key, a });
      if (a.state === "ok") {
        setPeople((cur) => {
          const next = { ...cur };
          for (const e of a.data.events ?? []) if (e.who?.sub && !next[e.who.sub]) next[e.who.sub] = e.who.name || e.who.email || e.who.sub;
          return next;
        });
      }
    });
    return () => {
      live = false;
    };
  }, [key, subject, kind, since, limit]);

  const { can } = useSession();
  const namesPeople = can("identity") || can("audit.read");
  useEffect(() => {
    // The people the identity door knows, when this person may read it; the filter works without it.
    if (!namesPeople) return;
    readUsers()
      .then((u) => {
        setPeople((cur) => {
          const next = { ...cur };
          for (const p of u.users) if (p.sub && !next[p.sub]) next[p.sub] = p.name || p.email || p.sub;
          return next;
        });
      })
      .catch(() => undefined);
  }, [namesPeople]);

  const current = answer && answer.key === key ? answer.a : null;
  // While a new read is on its way the last answer stays on screen, unless nothing serves the door at all.
  const shown = current ?? answer?.a ?? null;
  const loading = current === null;
  const pending = shown?.state === "pending";
  const events: Event[] = shown?.state === "ok" ? (shown.data.events ?? []) : [];
  const total = shown?.state === "ok" ? (shown.data.total ?? events.length) : 0;
  /** A person's team, when the platform names it as not built: it is never shown as blank or filtered on. */
  const teamUnbuilt = shown?.state === "ok" && notBuilt(notBuiltOf(shown.data), "team");

  const kindChips: Chip[] = [{ value: "", label: "Every kind", active: kind === "" }, ...KINDS.map((k) => ({ value: k.id, label: k.label, active: kind === k.id }))];
  const personOptions = [{ value: "", label: "Everyone" }, ...Object.entries(people).sort((a, b) => a[1].localeCompare(b[1])).map(([sub, name]) => ({ value: sub, label: name }))];
  const filtered = Boolean(subject || kind || win !== "7d");
  const drill = useDrill();
  const openEvent = (e: Event) => drill.open(<AccessDetail e={e} teamUnbuilt={teamUnbuilt} />, accessModal(e));

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <PageHeader
        title="Access log"
        action={
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setTick((t) => t + 1)} loading={loading && !pending}>
            Read again
          </Button>
        }
      >
        Who opened which run, model call, activity page, evidence pack, deliverable or document, and when.
      </PageHeader>

      <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface px-4 py-3 elev-1">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <label className="flex w-full flex-col gap-1 sm:w-60">
            <span className="text-[11px] font-medium text-faint">Person</span>
            <Pick
              aria-label="Person"
              value={subject}
              onChange={(v) => {
                setSubject(v);
                setLimit(PAGE);
              }}
              options={personOptions}
            />
          </label>
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-faint">Time range</span>
            <span className="flex h-8 items-center">
              <WindowPick
                value={win}
                onChange={(w) => {
                  setWin(w);
                  setSince(sinceOf(w));
                  setLimit(PAGE);
                }}
              />
            </span>
          </div>
          {filtered && (
            <>
              <span className="grow" />
              <Button
                size="sm"
                variant="solid"
                tone="neutral"
                onClick={() => {
                  setSubject("");
                  setKind("");
                  setWin("7d");
                  setSince(sinceOf("7d"));
                  setLimit(PAGE);
                }}
              >
                Clear filters
              </Button>
            </>
          )}
        </div>
        <Chips
          label="Kind"
          items={kindChips}
          onToggle={(v) => {
            setKind(v as Kind | "");
            setLimit(PAGE);
          }}
        />
        {personOptions.length === 1 && <span className="text-[11px] text-faint">No people to filter by yet.</span>}
        {teamUnbuilt && (
          <span className="flex items-baseline gap-1.5 text-[11px] text-faint">
            Team: <NotBuiltValue field="events[].who.team" />
          </span>
        )}
      </div>

      <Section title="Access events" hue="audit" meta={shown?.state === "ok" ? `${events.length.toLocaleString("en-GB")} of ${total.toLocaleString("en-GB")}` : undefined}>
        <div className="-m-4">
          <TableScroll stack stickyFirst className="af-list af-list-tall">
          <table className="w-full min-w-[820px] border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-line text-left text-[10.5px] text-faint">
                {HEADERS.map((h, i) => (
                  <th key={h} className={`py-2 font-medium ${i === 0 ? "pr-3 pl-4" : i === HEADERS.length - 1 ? "pr-4 pl-3" : "px-3"}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <AccessRows
              events={events}
              teamUnbuilt={teamUnbuilt}
              onOpen={openEvent}
              onPerson={(sub) => {
                setSubject(sub);
                setLimit(PAGE);
              }}
            />
          </table>
          </TableScroll>
          <div className="px-4 py-4 empty:hidden">
            {shown === null && <p className="text-[12px] text-faint">Reading the access log…</p>}
            {pending && shown?.state === "pending" && <AccessLogUnserved door={shown.door} />}
            {shown?.state === "error" && <p className="rounded-md border border-err/40 bg-surface px-3 py-2 text-[11.5px] leading-[1.5] text-err">The access log could not be read: {shown.message}</p>}
            {shown?.state === "ok" && events.length === 0 && <p className="text-[12px] text-faint">{filtered ? "No access was recorded for these filters." : "No access has been recorded in this time range."}</p>}
            {shown?.state === "ok" && events.length > 0 && total > events.length && (
              <Button size="sm" variant="solid" tone="neutral" onClick={() => setLimit((l) => l + PAGE)} loading={loading}>
                Show {Math.min(PAGE, total - events.length).toLocaleString("en-GB")} more
              </Button>
            )}
          </div>
        </div>
      </Section>
      {drill.element}
    </div>
  );
}
