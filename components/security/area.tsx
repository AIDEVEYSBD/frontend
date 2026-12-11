"use client";

import type { ReactNode } from "react";
import type { ApiError } from "@/lib/api/shell";
import { failureLine } from "@/lib/api/security-ui";
import type { Resource } from "@/components/shell/resource";
import { ErrorBlock, LoadingBlock, UnavailableBlock } from "@/components/shell/states";
import { GroupHeader } from "../page-tabs";
import { SECURITY_PAGES } from "./pages";

/**
 * What every Security page shares: its title row, the frame, and how a read that is not ready is drawn. Reads go
 * through the shell's `useResource` (components/shell/resource.ts), which polls only while the tab is visible and
 * stops for good once an address answers that it is not served; the states are the shell's own blocks
 * (components/shell/states.tsx), so "not available on this service yet" is drawn one way on every page.
 *
 * The area's tabs are the shell's (board api/console-ia.md: the shell draws them; a page draws only its title row).
 * Until the shell's navigation map lists these pages, the title row is GroupHeader on the Controls group, which the
 * shell stops drawing tabs for once it takes over.
 */

/** How often a Security list asks again while the tab is visible (contracts/12-console.md section 5: lists 30 s). */
export const LIST_POLL_MS = 30_000;

/* The pages and the /observability/controls redirect live in ./pages (no "use client": a server route calls them). */
export { SECURITY_PAGES, inForceDestination } from "./pages";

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

/**
 * A read that is not ready, in the shell's blocks: loading, not available on this service yet (with the address), or
 * the service's own sentence with the action that fits (Try again, Reload, Go back). Nothing once it is ready.
 */
export function ReadState({ resource, what, rows = 3 }: { resource: Pick<Resource<unknown>, "status" | "error" | "reload" | "retryAt" | "refreshing">; what: string; rows?: number }) {
  if (resource.status === "loading") return <LoadingBlock rows={rows} label={`Reading ${what.toLowerCase()}`} />;
  if (resource.status === "unavailable" && resource.error) return <UnavailableBlock error={resource.error} what={what} />;
  if (resource.status === "error" && resource.error) return <ErrorBlock error={{ ...resource.error, text: `${what} could not be read: ${resource.error.text}` }} onRetry={resource.reload} retryAt={resource.retryAt ?? null} asking={resource.refreshing} />;
  return null;
}

/** A failed write, one line inside the dialog that made it: the unavailable state names the address, any other failure is the service's sentence. */
export function FailureLine({ error }: { error: ApiError | null }) {
  if (!error) return null;
  return (
    <span className={`text-[11.5px] leading-[1.5] ${error.unavailable ? "text-faint" : "text-err"}`} role="alert" data-unavailable={error.unavailable ? error.path.split("?")[0] : undefined}>
      {failureLine(error)}
    </span>
  );
}
