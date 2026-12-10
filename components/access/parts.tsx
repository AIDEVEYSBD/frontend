"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button, Mono, Status, Tag } from "../ui";
import { PageHeader } from "../section";
import { unavailableText, type Failed, type Grant, type Read } from "@/lib/api/access-ui";
import { STATE_TONE, day, grantState } from "./logic";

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
      <PageHeader title={title} action={actions}>
        {line}
      </PageHeader>
      {children}
    </div>
  );
}

/* ═══════════════════ reading ═══════════════════ */

/** Read a door on mount and on `reload`; null until the first answer. */
export function useRead<T>(read: () => Promise<Read<T>>, deps: unknown[] = []): { read: Read<T> | null; reload: () => void } {
  const [answer, setAnswer] = useState<Read<T> | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    read().then((a) => live && setAnswer(a));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, ...deps]);
  return { read: answer, reload: useCallback(() => setTick((t) => t + 1), []) };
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
  if (r.state === "ok") return { tone: "ok", text: ok };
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
 * mouse; the button stops the click from reaching the row so the modal opens once.
 */
export function RowOpen({ label, onOpen, children }: { label: string; onOpen: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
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
  return <Tag tone={STATE_TONE[s]}>{s}</Tag>;
}

export function ScopeChips({ grant }: { grant: Grant }) {
  if (grant.global || !grant.scopes.length) return <span className="text-[11px] text-faint">global</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {grant.scopes.map((s) => (
        <Tag key={s.id}>{s.ref}</Tag>
      ))}
    </span>
  );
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
