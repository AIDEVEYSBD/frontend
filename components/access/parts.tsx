"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Mono, Status, Tag } from "../ui";
import { PageHeader } from "../section";
import { ReasonProvider } from "./editor/reason";
import { pendingOf, readUsers, unavailableText, type Failed, type Grant, type Read, type User } from "@/lib/api/access-ui";
import { isAbort } from "@/lib/api/http";
import { NOT_A_USER, STATE_TONE, WAITING_LINE, sentText, day, grantState, whoIs } from "./logic";

/**
 * What every access screen shares: the page frame, the "not available" state, the read hook,
 * and the grant table.
 */

/* ═══════════════════ page ═══════════════════ */

/**
 * A screen of the Identity and access area: the console's page header (title, at most one short line, actions),
 * then the body. The area's tabs and breadcrumb are the shell's (api/console-ia.md section 4), never drawn here.
 */
export function AccessPage({ title, line, actions, children }: { title: string; line?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 px-5 py-7">
      <ReasonProvider>
        <PageHeader title={title} action={actions}>
          {line}
        </PageHeader>
        {children}
      </ReasonProvider>
    </div>
  );
}

/* ═══════════════════ reading ═══════════════════ */

/** How often the decision log and the reviews list ask again (contract 12 section 5). */
export const LIST_POLL_MS = 30_000;

interface Visibility {
  visibilityState: string;
  addEventListener: (type: "visibilitychange", fn: () => void) => void;
  removeEventListener: (type: "visibilitychange", fn: () => void) => void;
}

/**
 * Ask again every `ms` while the tab is visible; while it is hidden nothing is asked, and coming back asks once.
 * Returns the stop function (an effect's cleanup).
 */
export function startPoll(ask: () => void, ms: number, doc: Visibility): () => void {
  const timer = setInterval(() => {
    if (doc.visibilityState === "visible") ask();
  }, ms);
  const back = () => {
    if (doc.visibilityState === "visible") ask();
  };
  doc.addEventListener("visibilitychange", back);
  return () => {
    clearInterval(timer);
    doc.removeEventListener("visibilitychange", back);
  };
}

/** What a polled list shows: the answer, and the failure of a later read of the same list while the answer is kept. */
export type Shown<T> = {
  read: Read<T> | null;
  /** When the answer on screen was read (ISO), null before any success. */
  at: string | null;
  /** The failure of a later read of the same list, and since when (`at`) the list shown is the last good one. */
  stale: { failed: Failed; since: string } | null;
};

/**
 * The next state of a list after a read answers. A success replaces everything. A failure of a poll tick of the same
 * list (`sameList`, see `keepsLastGood`) after a success keeps the last good answer on screen and marks it stale, with
 * when it was last good: a transient 502 does not blank a polled list. Any other failure (an explicit reload after a
 * write, another filter, or before any success) shows the failure.
 */
export function nextShown<T>(prev: Shown<T>, answer: Read<T>, sameList: boolean, now: number): Shown<T> {
  if (answer.state === "ok") return { read: answer, at: new Date(now).toISOString(), stale: null };
  if (sameList && prev.read?.state === "ok") return { read: prev.read, at: prev.at, stale: { failed: answer, since: prev.at ?? new Date(now).toISOString() } };
  return { read: answer, at: null, stale: null };
}

/** Why a list is read again: a poll tick, or an explicit reload (after a write, or a Reload button). */
export type ReadCause = "poll" | "reload";

/**
 * Whether a failed read may keep the last good list on screen (as stale): only when a poll tick asked for the same list.
 * An explicit reload is asked because the list changed (a write) or the person wants it fresh, so its failure must show:
 * keeping the pre-write list would read a revoked grant as live.
 */
export function keepsLastGood(cause: ReadCause | null, was: unknown[] | null, deps: unknown[]): boolean {
  return cause === "poll" && was !== null && was.length === deps.length && deps.every((d, i) => Object.is(d, was[i]));
}

/**
 * Read a door on mount and on `reload` (and every `pollMs` while visible, when given); null until the first answer.
 * A failed poll tick of the same list keeps the last good answer and reports it as `stale` (`nextShown`); a failed
 * reload shows the failure in place of the list.
 */
export function useRead<T>(
  read: () => Promise<Read<T>>,
  deps: unknown[] = [],
  opts: { pollMs?: number } = {},
): { read: Read<T> | null; stale: Shown<T>["stale"]; reload: () => void } {
  const [shown, setShown] = useState<Shown<T>>({ read: null, at: null, stale: null });
  const [tick, setTick] = useState(0);
  const lastDeps = useRef<unknown[] | null>(null);
  /* Why `tick` last moved; an explicit reload wins over a poll tick that lands in the same render. */
  const cause = useRef<ReadCause | null>(null);
  const pollMs = opts.pollMs;
  useEffect(() => {
    if (!pollMs || typeof document === "undefined") return;
    return startPoll(() => {
      if (cause.current !== "reload") cause.current = "poll";
      setTick((t) => t + 1);
    }, pollMs, document);
  }, [pollMs]);
  useEffect(() => {
    let live = true;
    const sameList = keepsLastGood(cause.current, lastDeps.current, deps);
    cause.current = null;
    lastDeps.current = deps;
    const settle = (a: Read<T>) => live && setShown((prev) => nextShown(prev, a, sameList, Date.now()));
    read().then(
      settle,
      // A page change cancels the read (the shell's client); anything else is a fault in a reader, shown, never swallowed.
      (e: unknown) => !isAbort(e) && settle({ state: "error", status: null, message: (e as Error)?.message || String(e) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, ...deps]);
  const reload = useCallback(() => {
    cause.current = "reload";
    setTick((t) => t + 1);
  }, []);
  return { read: shown.read, stale: shown.stale, reload };
}

/** One line over a list kept on screen after a later read of it failed: since when it is shown, and the failure. */
export function StaleLine({ stale }: { stale: Shown<unknown>["stale"] }) {
  if (!stale) return null;
  const why = stale.failed.state === "unavailable" ? unavailableText(stale.failed) : stale.failed.message;
  return (
    <p className="px-4 py-2 text-[11.5px] text-warn" role="status" data-stale>
      Stopped answering; shown as of {new Date(stale.since).toLocaleTimeString("en-GB")}: {why}
    </p>
  );
}

/** The users, read once for naming actors; null until read or when the read fails (actors then stay raw). */
export function useUsers(): readonly User[] | null {
  const { read } = useRead(() => readUsers());
  return read?.state === "ok" ? read.data : null;
}

/** "on <day> by <person>": the actor resolved to a name (raw subject on hover), or raw with "not a Saros user". */
export function ByWho({ subject, users }: { subject: string; users: readonly User[] | null }) {
  const w = whoIs(subject, users);
  return (
    <span title={w.raw}>
      {w.text}
      {w.known === false && <span className="text-faint"> · {NOT_A_USER}</span>}
    </span>
  );
}

/** "<day> by <person>" for a grant fact, or "unknown" with no time. */
export function WhenBy({ at, by, users, tail }: { at: string | null; by: string | null; users: readonly User[] | null; tail?: string }) {
  if (!at) return <>unknown</>;
  return (
    <>
      {day(at)}
      {by && (
        <>
          {" by "}
          <ByWho subject={by} users={users} />
        </>
      )}
      {tail}
    </>
  );
}

/** The plain state for a door the service does not serve yet, from its actual answer. */
export function NotAvailable({ read, compact = false }: { read: Extract<Failed, { state: "unavailable" }>; compact?: boolean }) {
  return (
    <div className={`flex flex-col gap-1 rounded-lg border border-dashed border-line-strong bg-surface ${compact ? "px-4 py-3" : "px-6 py-8"}`} data-unavailable={read.path}>
      <span className="flex items-center gap-2">
        <span className="size-1.5 shrink-0 rounded-[2px] bg-faint" />
        <span className="text-[13px] font-semibold text-fg">Not available on this service yet</span>
      </span>
      <span className="font-mono text-[11px] text-faint">
        {read.method} {read.path} answered {read.status}
      </span>
    </div>
  );
}

/** One line under a control fed by a read: not available (plainly, with door and status) or the error; nothing otherwise. */
export function ReadNote({ read }: { read: Read<unknown> | null }) {
  if (read?.state === "unavailable")
    return (
      <p className="text-[11px] text-faint" data-unavailable={read.path}>
        {unavailableText(read)}
      </p>
    );
  if (read?.state === "error") return <p className="text-[11px] text-err">{read.message}</p>;
  return null;
}

/** A failed read or write in red, with the service's sentence. */
export function Problem({ message, what }: { message: string; what?: string }) {
  return (
    <p className="rounded-md border border-err/40 bg-surface px-3 py-2 text-[11.5px] leading-[1.5] text-err" role="alert">
      {what ? `${what}: ${message}` : message}
    </p>
  );
}

/**
 * The body for one read: "Reading…", the not-available state, the failure, or `children` with the data.
 * Never an empty list in place of a read that did not happen.
 */
export function Answered<T>({ read, what, children, compact }: { read: Read<T> | null; what: string; children: (data: T) => ReactNode; compact?: boolean }) {
  if (!read) return <p className="px-1 py-2 text-[12px] text-faint">Reading…</p>;
  if (read.state === "unavailable") return <NotAvailable read={read} compact={compact} />;
  if (read.state === "error") return <Problem what={what} message={read.message} />;
  return <>{children(read.data)}</>;
}

/** The outcome of a write, as one line over the screen; a not-served write says so. */
export function writeOutcome(r: Read<unknown>, ok: string): { tone: "ok" | "err"; text: string } {
  if (r.state === "ok") {
    const p = pendingOf(r.data);
    return { tone: "ok", text: p ? sentText(p) : ok };
  }
  if (r.state === "unavailable") return { tone: "err", text: unavailableText(r) };
  return { tone: "err", text: r.message };
}

export function Notice({ notice, onDismiss }: { notice: { tone: "ok" | "err"; text: string } | null; onDismiss: () => void }) {
  if (!notice) return null;
  return (
    <div className="relative flex flex-wrap items-center gap-3 overflow-hidden rounded-lg border border-line bg-surface py-2.5 pr-3 pl-4 elev-1" role={notice.tone === "err" ? "alert" : "status"}>
      <span className={`absolute inset-y-0 left-0 w-[3px] ${notice.tone === "err" ? "bg-err" : "bg-ok"}`} />
      <Status tone={notice.tone}>{notice.tone === "err" ? "Refused" : "Done"}</Status>
      <span className="min-w-0 grow text-[12.5px] text-fg">{notice.text}</span>
      <Button size="sm" variant="solid" tone="neutral" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}

/**
 * The keyboard way into a row's modal: a real button holding the row's name. The row itself stays clickable with the
 * mouse; the button stops the click from reaching the row so the modal opens once. Its accessible name is the text it
 * shows (WCAG 2.5.3, label in name), so speech input and the auditor walk (tests/journeys/walk.py, which finds a button
 * again by its text) name it the same way; `label`, what it opens, is its description (W3-access-ui-27).
 */
export function RowOpen({ label, onOpen, children }: { label: string; onOpen: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      className="focusable -mx-1 cursor-pointer rounded-sm px-1 text-left text-fg hover:underline"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
    >
      {children}
    </button>
  );
}

/* ═══════════════════ grants ═══════════════════ */

export function GrantStateTag({ grant, now }: { grant: Grant; now: number }) {
  const s = grantState(grant, now);
  return <Tag tone={STATE_TONE[s]}>{s === "pending" ? WAITING_LINE : s}</Tag>;
}

export function ScopeChips({ grant }: { grant: Grant }) {
  if (grant.global || !grant.scopes.length) return <span className="text-[11px] text-faint">global</span>;
  // One group per scope type, the groups joined by ×: the grant holds where every type's set matches (addenda/sso-broker.md §1, §7).
  const groups = scopeGroups(grant.scopes);
  return (
    <span className="flex flex-wrap items-center gap-1" data-scope-groups={groups.length}>
      {groups.map(([type, values], i) => (
        <span key={type} className="flex flex-wrap items-center gap-1" data-scope-type={type}>
          {i > 0 && <span className="text-[11px] text-faint">×</span>}
          {values.map((s) => (
            <Tag key={s.id}>{s.ref}</Tag>
          ))}
        </span>
      ))}
    </span>
  );
}

/** A grant's scope values by type, types in name order, values in the order the answer gives. */
export function scopeGroups<T extends { type: string }>(scopes: readonly T[]): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const s of scopes) m.set(s.type, [...(m.get(s.type) ?? []), s]);
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/** A one-line form of a failed read, for a picker or a field. */
export function Unserved({ read }: { read: Failed }) {
  if (read.state === "unavailable")
    return (
      <span className="text-[11.5px] text-faint" data-unavailable={read.path}>
        {unavailableText(read)}
      </span>
    );
  return <span className="text-[11.5px] text-err">{read.message}</span>;
}

/** Grants as a table; a row opens the grant. */
export function GrantTable({ grants, now, onOpen, showPrincipal = true, empty }: { grants: Grant[]; now: number; onOpen?: (g: Grant) => void; showPrincipal?: boolean; empty: string }) {
  if (!grants.length) return <p className="px-4 py-3 text-[12px] text-dim">{empty}</p>;
  return (
    <div className="af-scroll-x">
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="border-b border-line text-left text-[10.5px] text-faint">
            {showPrincipal && <th className="px-4 py-2 font-medium">Who</th>}
            <th className="px-4 py-2 font-medium">App</th>
            <th className="px-4 py-2 font-medium">Role</th>
            <th className="px-4 py-2 font-medium">Scopes</th>
            <th className="px-4 py-2 font-medium">Expires</th>
            <th className="px-4 py-2 font-medium">Review</th>
            <th className="px-4 py-2 font-medium">Ticket</th>
            <th className="px-4 py-2 font-medium">State</th>
          </tr>
        </thead>
        <tbody>
          {grants.map((g) => (
            <tr key={g.id} className={`border-b border-line last:border-0 ${onOpen ? "cursor-pointer hover:bg-raise/50" : ""}`} onClick={onOpen ? () => onOpen(g) : undefined}>
              {showPrincipal && (
                <td className="px-4 py-2">
                  <span className="flex flex-col">
                    {onOpen ? (
                      <RowOpen label={`Open the grant of ${g.role} to ${g.principal.label}`} onOpen={() => onOpen(g)}>
                        {g.principal.label}
                      </RowOpen>
                    ) : (
                      <span className="text-fg">{g.principal.label}</span>
                    )}
                    <span className="text-[10.5px] text-faint">{g.principal.kind}</span>
                  </span>
                </td>
              )}
              <td className="px-4 py-2 text-fg">
                {onOpen && !showPrincipal ? (
                  <RowOpen label={`Open the grant of ${g.role} on ${g.app}`} onOpen={() => onOpen(g)}>
                    {g.app}
                  </RowOpen>
                ) : (
                  g.app
                )}
              </td>
              <td className="px-4 py-2">
                <Mono className="text-[11.5px]">{g.role}</Mono>
              </td>
              <td className="px-4 py-2">
                <ScopeChips grant={g} />
              </td>
              <td className="tnum px-4 py-2 whitespace-nowrap text-dim">{g.expiresAt ? day(g.expiresAt) : "no expiry"}</td>
              <td className="tnum px-4 py-2 whitespace-nowrap text-dim">{g.reviewDueAt ? day(g.reviewDueAt) : "none set"}</td>
              <td className="px-4 py-2">{g.ticket ? <Mono className="text-[11px]">{g.ticket}</Mono> : <span className="text-[11px] text-faint">none recorded</span>}</td>
              <td className="px-4 py-2">
                <GrantStateTag grant={g} now={now} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A date field (yyyy-mm-dd), styled as the console's inputs. */
export function DateInput({ value, onChange, id, label }: { value: string; onChange: (v: string) => void; id?: string; label: string }) {
  return (
    <input
      id={id}
      type="date"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-9 w-full rounded-md border border-line-strong bg-field px-3 text-[13px] text-fg focus:outline-none focus-visible:border-fg focus-visible:ring-2 focus-visible:ring-fg/15"
    />
  );
}

/** One fact in a detail modal. */
export function Fact({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line py-1.5 last:border-0">
      <span className="w-[130px] shrink-0 text-[11px] text-faint">{k}</span>
      <span className="min-w-0 grow text-[12.5px] break-words text-fg">{children}</span>
    </div>
  );
}
