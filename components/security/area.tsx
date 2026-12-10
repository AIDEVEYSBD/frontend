"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { serve, type Door, type SecurityDoorId, type Served } from "@/lib/api/security-ui";
import { Failure } from "../pending";
import { GroupHeader } from "../page-tabs";
import { usePoll } from "./poll";

export { LIST_POLL_MS, usePoll } from "./poll";

/**
 * What every Security page shares: its title row, the "not available on this service yet" state, and a hook that
 * reads one door, again on demand and on a poll.
 *
 * The area's tabs are the shell's (board api/console-ia.md: the shell draws them; a page draws only its title row).
 * Until the shell's navigation map lists these pages, the title row is GroupHeader on the Controls group, which the
 * shell stops drawing tabs for once it takes over.
 */

export const SECURITY_PAGES = {
  screening: { title: "Screening modes", href: "/guardrails/screening" },
  detections: { title: "Detections", href: "/guardrails/detections" },
  alerts: { title: "Alerts", href: "/guardrails/alerts" },
  watch: { title: "Guardrail watch", href: "/guardrails/watch" },
  enforcement: { title: "Controls in force", href: "/guardrails/in-force" },
} as const;

export type SecurityPageId = keyof typeof SECURITY_PAGES;

export function SecurityHeader({ page, actions, children }: { page: SecurityPageId; actions?: ReactNode; children?: ReactNode }) {
  return (
    <GroupHeader group="controls" tab={page} title={SECURITY_PAGES[page].title} actions={actions}>
      {children}
    </GroupHeader>
  );
}

/** The page frame every Security page draws inside. */
export function SecurityPage({ children }: { children: ReactNode }) {
  return <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-5 py-7" data-hue="indigo">{children}</div>;
}

/** A feature this service does not serve yet, as the service's own 404/405/501 said: the plain state and the address. */
export function Unavailable({ door, status, what, compact = false }: { door: Door; status: number; what: string; compact?: boolean }) {
  return (
    <div className={`flex flex-col gap-1.5 rounded-lg border border-dashed border-line-strong bg-surface ${compact ? "px-4 py-3" : "px-6 py-8"}`} data-unavailable={door.path}>
      <span className="flex items-center gap-2">
        <span className="size-1.5 shrink-0 rounded-[2px] bg-faint" />
        <span className="text-[13px] font-semibold text-fg">{what}: not available on this service yet</span>
      </span>
      <span className="font-mono text-[11px] text-faint">
        {door.method} {door.path} answered {status}
      </span>
    </div>
  );
}

/** Any answer that is not ok: the unavailable state, or the failure in red with the service's sentence. */
export function ServedFailure({ served, what, compact = true }: { served: Served<unknown>; what: string; compact?: boolean }) {
  if (served.state === "ok") return null;
  if (served.state === "unavailable") return <Unavailable door={served.door} status={served.status} what={what} compact={compact} />;
  return <Failure message={served.message} what={`${what} could not be read`} />;
}

/** One line for an action whose door is not served: inline, beside the control that would use it. */
export function UnavailableNote({ door, status }: { door: Door; status: number }) {
  return (
    <span className="text-[11.5px] text-faint" data-unavailable={door.path}>
      Not available on this service yet <span className="font-mono text-[11px]">({door.method} {door.path} answered {status})</span>
    </span>
  );
}

/**
 * Read one door, again whenever `reload` is called or the query changes, and every `pollMs` while the tab is visible
 * (0: no polling; stopped once the door answers unavailable). Null while the first read is out.
 */
export function useServed<T>(
  id: SecurityDoorId,
  query: Record<string, string | number | undefined | null> = {},
  params: Record<string, string> = {},
  pollMs = 0,
): { served: Served<T> | null; reload: () => void } {
  const [served, setServed] = useState<{ key: string; got: Served<T> } | null>(null);
  const [tick, setTick] = useState(0);
  const key = JSON.stringify([id, query, params, tick]);
  useEffect(() => {
    let live = true;
    const [, q, p] = JSON.parse(key) as [string, Record<string, string>, Record<string, string>];
    void serve<T>(id, { query: q, params: p }).then((got) => live && setServed({ key, got }));
    return () => {
      live = false;
    };
  }, [id, key]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  // An address this service does not serve is not asked again on the clock (console-ia section 4); a reload still asks.
  usePoll(served?.got.state === "unavailable" ? 0 : pollMs, reload);
  // A reload keeps the last answer on screen until the new one lands, so a table does not flash empty.
  return { served: served?.got ?? null, reload };
}
