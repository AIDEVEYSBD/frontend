"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { ApiError } from "@/lib/api/shell";
import type { Resource } from "@/components/shell/resource";
import { Button } from "../ui";

/**
 * The four states every read of the service is drawn in, the same on every page:
 *
 *   LoadingBlock      a skeleton in the content's shape, so nothing jumps when the answer lands
 *   EmptyBlock        one sentence that says there are none, and an action when one fits
 *   ErrorBlock        the service's own sentence and what a person can do (contracts/12-console.md section 7):
 *                       403 no retry (the sentence names the permission); 404 Go back; 409 Reload; 429/503 with
 *                       Retry-After a visible "Busy, retrying in N s" while the one automatic retry is due
 *                       (components/shell/resource.ts), then Try again; anything else Try again
 *   UnavailableBlock  "Not available on this service yet", with the address that answered 404 or 501
 *
 * A re-ask that fails over rows already shown keeps the rows, marked out of date, under the failure line. An empty
 * list the service filtered to what this person may see (`scoped: true`) reads "None you can see".
 *
 *   <DataState resource={r} empty="No workloads are registered.">{(rows) => <Table rows={rows} />}</DataState>
 *
 * `isEmpty` decides emptiness; the default treats only an empty array as empty, so pass it for any other shape.
 */

export function LoadingBlock({ rows = 4, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-live="polite" aria-label={label} className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4" data-state="loading">
      {Array.from({ length: rows }).map((_, i) => (
        <span key={i} aria-hidden className="af-pulse block h-3 rounded-[3px] bg-hover" style={{ width: `${[100, 88, 72, 94, 64][i % 5]}%`, animationDelay: `${i * 110}ms` }} />
      ))}
    </div>
  );
}

export function EmptyBlock({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-6" data-state="empty">
      <span className="text-[13px] text-faint">{children}</span>
      {action && <span className="ml-auto">{action}</span>}
    </div>
  );
}

/**
 * What a failure offers: nothing (refused), Go back (not found), Reload (conflict), a visible countdown (busy, while
 * the one automatic retry is due) or Try again. A busy answer whose automatic retry is spent offers Try again.
 */
export function errorAction(error: Pick<ApiError, "status">, retryDue = false): "none" | "back" | "reload" | "countdown" | "retry" {
  if (error.status === 401 || error.status === 403) return "none";
  if (error.status === 404) return "back";
  if (error.status === 409) return "reload";
  if ((error.status === 429 || error.status === 503) && retryDue) return "countdown";
  return "retry";
}

/** "Busy, retrying in N s", counting down on screen to the retry the read holds. It asks nothing itself. */
function Countdown({ at }: { at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const left = Math.max(0, Math.ceil((at - now) / 1000));
  return <span className="tnum shrink-0 text-[12.5px] text-dim">{left > 0 ? `Busy, retrying in ${left} s` : "Busy, retrying now"}</span>;
}

/**
 * Back where the person came from, or to the overview when this page was opened directly. A page opened directly has
 * no client-side state to keep, so a full load of the overview costs nothing a router push would save, and the block
 * needs no router context (it is drawn inside dialogs and in tests too).
 */
function goBack() {
  if (window.history.length > 1) window.history.back();
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- opened directly: a full load is the same, and needs no router
  else window.location.assign("/overview");
}

export function ErrorBlock({ error, onRetry, retryAt = null, asking = false }: { error: Pick<ApiError, "text" | "status">; onRetry?: () => void; retryAt?: number | null; /** The read is asking again (a poll, a retry): the failure stays and the action shows it is under way. */ asking?: boolean }) {
  // Without onRetry (a failed action inside a dialog) the block only states the failure; the dialog offers the rest.
  const action = onRetry ? errorAction(error, retryAt !== null) : "none";
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-err-line bg-err-bg px-4 py-4" data-state="error">
      <span className="min-w-0 grow text-[13px] leading-[1.5] [overflow-wrap:anywhere] text-err">{error.text}</span>
      {action === "countdown" && retryAt !== null && <Countdown at={retryAt} />}
      {asking && action !== "retry" && action !== "reload" && <span className="shrink-0 text-[12.5px] text-dim">Asking again</span>}
      {action === "back" && (
        <Button size="sm" tone="ink" onClick={goBack}>
          Go back
        </Button>
      )}
      {(action === "retry" || action === "reload") && onRetry && (
        <Button size="sm" tone="ink" onClick={onRetry} loading={asking}>
          {action === "reload" ? "Reload" : "Try again"}
        </Button>
      )}
    </div>
  );
}

export function UnavailableBlock({ error, what }: { error: Pick<ApiError, "method" | "path" | "status">; what?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-line bg-surface px-4 py-4" data-state="unavailable">
      <span className="text-[13px] font-medium text-fg">{what ? `${what}: not available on this service yet` : "Not available on this service yet"}</span>
      <span className="font-mono text-[11.5px] text-faint">
        {error.method} {error.path.split("?")[0]} answers {error.status}
      </span>
    </div>
  );
}

const plainEmpty = (data: unknown): boolean => Array.isArray(data) && data.length === 0;

/** What an empty list the service filtered by the person's scopes says: there may be others, not visible to them. */
export const NONE_YOU_CAN_SEE = "None you can see.";

/** The one line a live view shows once its stream went quiet and it fell back to asking on an interval. */
export function LiveLine({ pollMs }: { pollMs: number }) {
  return (
    <span role="status" className="text-[12px] text-dim" data-live="polling">
      Live updates stopped; checking every {Math.round(pollMs / 1000)} s.
    </span>
  );
}

export function DataState<T>({
  resource,
  empty,
  emptyAction,
  isEmpty = plainEmpty,
  what,
  rows,
  children,
}: {
  resource: Resource<T>;
  /** The sentence for "there are none". */
  empty?: ReactNode;
  emptyAction?: ReactNode;
  isEmpty?: (data: T) => boolean;
  /** What this block is, for the unavailable line ("Detections: not available on this service yet"). */
  what?: string;
  /** Skeleton lines while loading. */
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  const { status, data, error, reload, retryAt = null, refreshing, scoped } = resource;
  if (status === "loading") return <LoadingBlock rows={rows} />;
  if (status === "unavailable" && error) return <UnavailableBlock error={error} what={what} />;
  if (status === "error" && error && data === undefined) return <ErrorBlock error={error} onRetry={reload} retryAt={retryAt} asking={refreshing} />;
  if (data === undefined) return <LoadingBlock rows={rows} />;
  const shown = empty !== undefined && isEmpty(data) ? <EmptyBlock action={emptyAction}>{scoped === true ? NONE_YOU_CAN_SEE : empty}</EmptyBlock> : children(data);
  if (status === "error" && error) {
    // A failed re-ask: the failure line, then the rows it held, marked out of date.
    return (
      <div className="flex flex-col gap-2" data-state="stale">
        <ErrorBlock error={error} onRetry={reload} retryAt={retryAt} asking={refreshing} />
        <div data-stale="" className="opacity-60">
          <span className="sr-only">Out of date: the last answer before this failure.</span>
          {shown}
        </div>
      </div>
    );
  }
  return <>{shown}</>;
}
