"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { PAGE_GROUPS, type PageGroup, type PageGroupId } from "@/lib/page-groups";

/**
 * The header of a page that is one tab of a group (lib/page-groups.ts): the
 * group's name, what the person can do here, the tabs, then at most one short
 * line on the tab that is open (about 12 words, never a paragraph). Every member page draws this in place of a header of
 * its own, so moving between tabs changes the body and nothing above it.
 *
 *   <GroupHeader group="results" tab="findings" actions={<Button…/>}>
 *     What a person does here, in one short line.
 *   </GroupHeader>
 *
 * `subject` is carried to every tab that names a parameter for it; `title`
 * replaces the group's name (an agent's own name on an agent's pages).
 */
export function GroupHeader({
  group,
  tab,
  title,
  subject,
  meta,
  actions,
  children,
}: {
  group: PageGroupId;
  tab: string;
  title?: ReactNode;
  subject?: string;
  /** Beside the title: a status, a count. */
  meta?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const g: PageGroup = PAGE_GROUPS[group];
  const strip = useRef<HTMLElement>(null);
  // On a narrow screen the tabs scroll sideways in one row: bring the open one into view, by the strip's own
  // scroll only (scrollIntoView would move the page too).
  useEffect(() => {
    const nav = strip.current;
    const on = nav?.querySelector<HTMLElement>('a[aria-current="page"]');
    if (!nav || !on) return;
    const left = on.offsetLeft - nav.offsetLeft;
    if (left < nav.scrollLeft || left + on.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = Math.max(0, left - 16);
  }, [tab]);
  return (
    <header className="flex flex-col gap-3" data-page-group={group}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="min-w-0 text-[20px] font-semibold tracking-[-0.02em] break-words text-fg sm:text-[22px]">{title ?? g.title}</h1>
        {meta}
        <span className="grow" />
        {actions && <span className="flex max-w-full min-w-0 flex-wrap items-center gap-2">{actions}</span>}
      </div>
      {/* One row that scrolls sideways when the tabs outgrow it. The rule under the row is an inset shadow, not a
          border: a scrolling strip would clip the active tab's underline where it overlapped a border. */}
      <nav
        ref={strip}
        aria-label={`${g.title} sections`}
        className="af-no-scrollbar flex flex-nowrap gap-x-1 overflow-x-auto overflow-y-hidden overscroll-x-contain shadow-[inset_0_-1px_0_var(--color-line)]"
      >
        {g.tabs.map((t) => {
          const on = t.id === tab;
          const href = subject && t.param ? `${t.href}?${t.param}=${encodeURIComponent(subject)}` : t.href;
          return (
            <Link
              key={t.id}
              href={href}
              aria-current={on ? "page" : undefined}
              className={`focusable shrink-0 border-b-2 px-3 py-2 text-[13px] font-medium whitespace-nowrap transition-colors ${
                on ? "border-brand text-fg" : "border-transparent text-dim hover:border-line-strong hover:text-fg"
              }`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      {children && <p className="max-w-[92ch] text-[12.5px] leading-[1.5] text-dim">{children}</p>}
    </header>
  );
}
