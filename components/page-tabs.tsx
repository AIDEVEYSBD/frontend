"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { PAGE_GROUPS, type PageGroup, type PageGroupId } from "@/lib/page-groups";
import { useShellHere } from "./shell/context";
import { ShellPageHeader } from "./shell/header";

/**
 * The header of a page that is one tab of a group (lib/page-groups.ts).
 *
 * On a page in the navigation's areas (components/shell/nav.ts) the shell already draws the breadcrumb and the area's pages as
 * tabs, so this is the shell's one page header (components/shell/header.tsx): the page's name from the navigation
 * (or `title`), the actions, and at most one short line. On a page outside the navigation (the native agent pages)
 * there are no area tabs, and this draws the group's own tabs under the title as before.
 *
 *   <GroupHeader group="results" tab="findings" actions={<Button…/>}>
 *     What a person does here, in one short line.
 *   </GroupHeader>
 *
 * `subject` is carried to every tab that names a parameter for it; `title` replaces the default name (an agent's
 * own name on an agent's pages).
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
  const here = useShellHere();
  const g: PageGroup = PAGE_GROUPS[group];
  if (here.kind === "area") {
    return (
      <ShellPageHeader title={title ?? here.page.label} meta={meta} actions={actions}>
        {children}
      </ShellPageHeader>
    );
  }
  return (
    <div className="flex flex-col gap-3" data-page-group={group}>
      <ShellPageHeader title={title ?? g.title} meta={meta} actions={actions} />
      <GroupTabs group={g} tab={tab} subject={subject} />
      {children && <p className="max-w-[92ch] text-[12.5px] leading-[1.5] text-dim">{children}</p>}
    </div>
  );
}

/** A group's own tabs, for a page outside the navigation's areas. One row that scrolls sideways when it outgrows the width. */
function GroupTabs({ group, tab, subject }: { group: PageGroup; tab: string; subject?: string }) {
  const strip = useRef<HTMLElement>(null);
  // On a narrow screen bring the open tab into view, by the strip's own scroll only (scrollIntoView would move the page too).
  useEffect(() => {
    const nav = strip.current;
    const on = nav?.querySelector<HTMLElement>('a[aria-current="page"]');
    if (!nav || !on) return;
    const left = on.offsetLeft - nav.offsetLeft;
    if (left < nav.scrollLeft || left + on.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = Math.max(0, left - 16);
  }, [tab]);
  return (
    <nav
      ref={strip}
      aria-label={`${group.title} sections`}
      className="af-no-scrollbar flex flex-nowrap gap-x-1 overflow-x-auto overflow-y-hidden overscroll-x-contain shadow-[inset_0_-1px_0_var(--color-line)]"
    >
      {group.tabs.map((t) => {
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
  );
}
