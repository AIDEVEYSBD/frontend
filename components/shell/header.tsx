import type { ReactNode } from "react";

/**
 * The one page header: the page's title, a status or count beside it, the page's own actions at the right, and at
 * most one short line under it. The breadcrumb and the area's tabs are the shell's (components/shell/app-shell.tsx),
 * above it; a page draws this and no other `<h1>`. `PageHeader` (components/section.tsx) and `GroupHeader`
 * (components/page-tabs.tsx) both render it.
 */
export function ShellPageHeader({ title, meta, actions, children, srOnly }: { title: ReactNode; meta?: ReactNode; actions?: ReactNode; children?: ReactNode; srOnly?: boolean }) {
  return (
    // srOnly: a full-height page (the assistant) whose own toolbar names it visibly; the heading is still this one.
    <header className={srOnly ? "sr-only" : "flex flex-col gap-1.5"} data-page-header="">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="min-w-0 text-[20px] leading-tight font-semibold tracking-[-0.02em] break-words text-fg sm:text-[22px]">{title}</h1>
        {meta}
        {actions && (
          <>
            <span className="grow" />
            <span className="flex max-w-full min-w-0 flex-wrap items-center gap-2">{actions}</span>
          </>
        )}
      </div>
      {children && <p className="max-w-[92ch] text-[12.5px] leading-[1.5] text-dim">{children}</p>}
    </header>
  );
}
