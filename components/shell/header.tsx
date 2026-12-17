"use client";

import type { ReactNode } from "react";
import { useEmbedded } from "./views";

/**
 * The one page header: the page's title, a status or count beside it, the page's own actions at the right, and at
 * most one short line under it. The breadcrumb and the area's tabs are the shell's (components/shell/app-shell.tsx),
 * above it; a page draws this and no other `<h1>`. `PageHeader` (components/section.tsx) and `GroupHeader`
 * (components/page-tabs.tsx) both render it.
 */
export function ShellPageHeader({ title, meta, actions, children, srOnly }: { title: ReactNode; meta?: ReactNode; actions?: ReactNode; children?: ReactNode; srOnly?: boolean }) {
  // A screen shown as one view of another page: that page has the title; only this screen's own actions are drawn.
  const embedded = useEmbedded();
  if (embedded) return actions ? <div className="flex flex-wrap items-center justify-end gap-2" data-view-actions="">{actions}</div> : null;
  return (
    // srOnly: a full-height page (the assistant) whose own toolbar names it visibly; the heading is still this one.
    <header className={srOnly ? "sr-only" : "flex flex-col gap-1.5"} data-page-header="">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="min-w-0 text-[22px] leading-tight font-semibold tracking-[-0.02em] break-words text-fg sm:text-[26px]">{title}</h1>
        {meta}
        {actions && (
          <>
            <span className="grow" />
            <span className="flex max-w-full min-w-0 flex-wrap items-center gap-2">{actions}</span>
          </>
        )}
      </div>
      {children && <p className="max-w-[92ch] text-[13px] leading-[1.5] text-faint">{children}</p>}
    </header>
  );
}
