"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { ShellPageHeader } from "@/components/shell/header";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import { goToSignIn, recheckSession, useSession, watchSession } from "@/lib/use-session";
import type { PageSession } from "@/lib/session-check";
import { claimTab } from "@/lib/tab-memory";
import { Opening, SignInScreen } from "../sign-in";
import { isOpenPage } from "@/lib/route-policy";
import { guardedFetch } from "@/lib/api/client";
import { getJson, startNavigation } from "@/lib/api/shell";
import { roleLabel as roleName, type Permission } from "@/lib/permissions";
import { areaHref, barredPage, mayAnswerAnything, resolve, TEAM_AREAS, visibleAreas, type Area, type Here, type NavPage } from "@/components/shell/nav";
import { Button } from "../ui";
import { Material } from "../material";
import { BrandLockup, ABBWordmark } from "../brand";
import { NavIcon } from "../nav-icons";
import { useDismiss } from "../dismiss";
import { HoldScroll } from "../scroll";
import { applyAccent } from "../appearance";
import { ShellHere } from "./context";
import { useResource } from "./resource";
import { LoadingBlock } from "./states";
import { NoAccessScreen } from "./no-access";
import { MyAccessModal } from "./my-access";
import { TeamHome } from "../connect/home";
import { readMine, type MyApp } from "@/lib/api/connect";
import { useArrival } from "../connect/own-apps";

/**
 * The application shell: the sidebar of areas with each area's pages beneath it, the header band with the breadcrumb (and
 * the open area's pages as tabs while the sidebar is the icon rail), the page's <main>, and the drawer that replaces the
 * sidebar below 1024 px. The map is components/shell/nav.ts.
 *
 * Performance: the assistant (a large part of the console's script) is loaded after the page is interactive, not
 * with every page; the "room for the launcher" check writes an attribute instead of re-rendering the shell; reads
 * the shell makes itself (the session, the approvals count) are made once per page load, not per navigation.
 */

/* The assistant's launcher and drawer, loaded once the browser is idle after the first paint. */
const Assistant = dynamic(() => import("../assistant").then((m) => m.Assistant), { ssr: false });

/**
 * A link of the shell (areas, tabs, breadcrumb, brand). It prefetches its page when the person shows intent (pointer
 * over it, keyboard focus, a touch), not when it scrolls into view: the shell shows every area at once, and fetching
 * all of their scripts on every page load would cost more than the navigation it saves.
 */
function NavLink({ href, onMouseEnter, onFocus, onTouchStart, ...rest }: ComponentProps<typeof Link> & { href: string }) {
  const router = useRouter();
  const intent = () => router.prefetch(href);
  return (
    <Link
      href={href}
      prefetch={false}
      onMouseEnter={(e) => {
        intent();
        onMouseEnter?.(e);
      }}
      onFocus={(e) => {
        intent();
        onFocus?.(e);
      }}
      onTouchStart={(e) => {
        intent();
        onTouchStart?.(e);
      }}
      {...rest}
    />
  );
}

/* ── Sidebar preference: collapsed to a rail or not, per browser ── */

interface Prefs { rail: boolean }
const PREF_KEY = "af.sidebar";
const DEFAULT_PREFS: Prefs = { rail: false };
let prefs: Prefs | null = null;
const watchers = new Set<() => void>();

function readPrefs(): Prefs {
  if (prefs === null) {
    try {
      const stored = JSON.parse(localStorage.getItem(PREF_KEY) ?? "{}") as Partial<Prefs>;
      prefs = { rail: Boolean(stored.rail) };
    } catch {
      prefs = DEFAULT_PREFS;
    }
  }
  return prefs;
}

function remember(next: Prefs) {
  prefs = next;
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: the choice holds for this page */
  }
  watchers.forEach((w) => w());
}

function watch(w: () => void) {
  watchers.add(w);
  return () => watchers.delete(w);
}

/** Server and first client render agree on the open sidebar; the stored choice takes over after. */
const usePrefs = () => useSyncExternalStore(watch, readPrefs, () => DEFAULT_PREFS);

/* ── The approvals count on the Approvals area (GET /api/inbox/counts) ── */

type Badge = { kind: "count"; n: number } | { kind: "failed"; text: string } | null;

/**
 * How many inbox items the person can answer. Asked once when the console opens and again every 10 s while the tab
 * is visible (CONTRACTS.md section 8; the inbox stream is wave 2), through useResource's poll: paused while the tab is
 * hidden, never sooner than a 429/503's Retry-After, and stopped once the address answers that it is not served (404
 * "no address" or 501), which shows no badge. A failure shows a marker carrying the service's sentence. Never a
 * guessed number. Only asked for a person who holds a write permission, everywhere or at some scope: someone who may
 * only read can answer nothing.
 */
export const BADGE_POLL_MS = 10_000;

/** The badge's number: `can_answer`, the items this person may answer. `total` counts items they cannot, so it is never shown. */
export const readCount = (b: unknown): number | null => {
  const o = (b ?? {}) as { can_answer?: unknown };
  return typeof o.can_answer === "number" ? o.can_answer : null;
};

export function useInboxBadge(enabled: boolean): Badge {
  const r = useResource<number | null>(enabled ? "/api/inbox/counts" : null, readCount, { scope: "app", pollMs: BADGE_POLL_MS });
  if (!enabled) return null;
  if (r.status === "error" && r.error) return { kind: "failed", text: r.error.text || "The approvals count could not be read." };
  if (r.status !== "ready" || r.data === undefined) return null;
  return r.data === null ? { kind: "failed", text: "The approvals count answer had no can_answer number in it." } : { kind: "count", n: r.data };
}

/**
 * The failed badge's sentence, drawn as a note beside the marker. It shows while the area link holds keyboard focus or
 * the pointer (a title alone never shows on focus), and Escape hides it until the link is left (`data-note-hidden`).
 * Screen readers get the sentence from the link's own text (the sr-only line), so the note is aria-hidden.
 */
export function BadgeNote({ text }: { text: string }) {
  return (
    <span
      aria-hidden
      data-badge-note=""
      className="pointer-events-none absolute top-full left-2 z-40 mt-1 hidden w-max max-w-[196px] rounded-md bg-ink px-2.5 py-1.5 text-[11.5px] leading-[1.4] font-medium whitespace-normal text-on-ink elev-3 group-hover:block group-focus-visible:block group-data-[note-hidden]:!hidden"
    >
      {text}
    </span>
  );
}

/** Escape on an area link hides the badge note; leaving the link shows it again next time. */
export function noteKeys(e: { key: string; currentTarget: { setAttribute(n: string, v: string): void } }): void {
  if (e.key === "Escape") e.currentTarget.setAttribute("data-note-hidden", "");
}
const noteReset = (e: { currentTarget: { removeAttribute(n: string): void } }) => e.currentTarget.removeAttribute("data-note-hidden");

function BadgeMark({ badge }: { badge: Badge }) {
  if (!badge) return null;
  if (badge.kind === "failed") {
    return (
      <span title={badge.text} className="grid size-4 shrink-0 place-items-center rounded-full bg-warn text-[10px] font-bold text-on-solid">
        <span aria-hidden>!</span>
        <span className="sr-only">Approvals count not read: {badge.text}</span>
      </span>
    );
  }
  if (badge.n === 0) return null;
  return (
    <span className="tnum min-w-5 shrink-0 rounded-full bg-brand-fill px-1.5 text-center text-[10.5px] leading-[18px] font-semibold text-white">
      <span aria-hidden>{badge.n > 99 ? "99+" : badge.n}</span>
      <span className="sr-only">{badge.n} waiting for you</span>
    </span>
  );
}

/* ── Sidebar ── */

const SIDE = "border-r border-[var(--t-side-line)] bg-[var(--t-side)] text-white";
// Keyboard focus on the dark sidebar: a solid white ring. `outline-none` alone sets the style to none, so the ring
// names its style; the full-width rows (the logo) draw it inside, where nothing clips it.
const SIDE_RING = "outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-white/70";
const GUIDE = "/guide";
const SIDE_FOCUS = `${SIDE_RING} focus-visible:outline-offset-2`;
const SIDE_FOCUS_INSET = `${SIDE_RING} focus-visible:-outline-offset-2`;
/** A button on the sidebar: an opaque fill a step lighter than the sidebar, a further step on hover (never transparent). */
const SIDE_RAISED = "bg-[color-mix(in_srgb,white_8%,var(--t-side))] hover:bg-[color-mix(in_srgb,white_14%,var(--t-side))]";
const ROW = "relative flex items-center gap-2.5 rounded-md px-2.5 py-[7px] text-left text-[13px] font-semibold transition-colors duration-100";

/**
 * The full sidebar's (and the drawer's) navigation: each area, and under an area of several pages its pages, so every page is one
 * click from the sidebar. An area of one page is a plain link. The open area starts expanded; any other opens and closes with its
 * row, and stays as the person left it while they move around.
 */
function AreaLinks({ areas, here, badge, onNavigate }: { areas: Area[]; here: Here; badge: Badge; onNavigate?: () => void }) {
  const current = here.kind === "area" ? here.area.id : null;
  // What the person chose per area; an area they have not touched is open when it is the one they are in.
  const [chosen, setChosen] = useState<Readonly<Record<string, boolean>>>({});
  const isOpen = (id: string) => chosen[id] ?? id === current;
  const toggle = (id: string) => setChosen((c) => ({ ...c, [id]: !(c[id] ?? id === current) }));
  return (
    <nav aria-label="Main" className="flex min-h-0 grow flex-col gap-0.5 overflow-y-auto px-2.5 py-3 [scrollbar-color:rgba(255,255,255,0.18)_transparent] [scrollbar-width:thin]">
      {areas.map((a) => {
        const active = current === a.id;
        if (a.pages.length < 2) {
          return (
            <NavLink
              key={a.id}
              href={areaHref(a)}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              onKeyDown={a.id === "approvals" ? noteKeys : undefined}
              onBlur={a.id === "approvals" ? noteReset : undefined}
              className={`group ${SIDE_FOCUS} ${ROW} ${active ? "bg-white/10 text-white" : "text-white/75 hover:bg-white/8 hover:text-white"}`}
            >
              {active && <span aria-hidden className="absolute inset-y-2 -left-2.5 w-[3px] rounded-r-[2px] bg-brand" />}
              <NavIcon name={a.icon} />
              <span className="grow truncate">{a.label}</span>
              {a.id === "approvals" && <BadgeMark badge={badge} />}
              {a.id === "approvals" && badge?.kind === "failed" && <BadgeNote text={badge.text} />}
            </NavLink>
          );
        }
        const expanded = isOpen(a.id);
        const list = `nav-pages-${a.id}`;
        return (
          <div key={a.id} className="flex flex-col">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={list}
              onClick={() => toggle(a.id)}
              className={`${SIDE_FOCUS} ${ROW} w-full cursor-pointer ${active ? (expanded ? "text-white" : "bg-white/10 text-white") : "text-white/75 hover:bg-white/8 hover:text-white"}`}
            >
              {active && !expanded && <span aria-hidden className="absolute inset-y-2 -left-2.5 w-[3px] rounded-r-[2px] bg-brand" />}
              <NavIcon name={a.icon} />
              <span className="grow truncate">{a.label}</span>
              <NavIcon name="chevron-right" size={13} className={`shrink-0 text-white/45 transition-transform duration-150 ${expanded ? "rotate-90" : ""}`} />
            </button>
            {expanded && (
              <ul id={list} aria-label={`${a.label} pages`} className="mt-0.5 mb-1.5 ml-[17px] flex flex-col gap-px border-l border-white/12 pl-2">
                {a.pages.map((pg) => {
                  const on = active && here.kind === "area" && here.page.id === pg.id;
                  return (
                    <li key={pg.id}>
                      <NavLink
                        href={pg.href}
                        onClick={onNavigate}
                        aria-current={on ? "page" : undefined}
                        className={`${SIDE_FOCUS} relative block truncate rounded-md px-2.5 py-[5px] text-[12.5px] transition-colors duration-100 ${on ? "bg-white/10 font-semibold text-white" : "font-medium text-white/65 hover:bg-white/8 hover:text-white"}`}
                      >
                        {on && <span aria-hidden className="absolute inset-y-1.5 -left-[9px] w-[2px] rounded-full bg-brand" />}
                        {pg.label}
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </nav>
  );
}

function RailLinks({ areas, here, badge }: { areas: Area[]; here: Here; badge: Badge }) {
  return (
    <nav aria-label="Main" className="flex w-full grow flex-col items-center gap-1.5 overflow-y-auto py-3">
      {areas.map((a) => {
        const active = here.kind === "area" && here.area.id === a.id;
        return (
          <NavLink
            key={a.id}
            href={areaHref(a)}
            title={a.label}
            aria-label={a.label}
            aria-current={active ? "page" : undefined}
            className={`${SIDE_FOCUS} relative grid size-9 shrink-0 place-items-center rounded-md transition-colors duration-100 ${active ? "bg-white/10 text-white" : "text-white/65 hover:bg-white/8 hover:text-white"}`}
          >
            {active && <span aria-hidden className="absolute inset-y-2 -left-[9px] w-[3px] rounded-full bg-brand" />}
            <NavIcon name={a.icon} size={17} />
            {a.id === "approvals" && badge && (
              <span className="absolute -top-1 -right-1">
                <BadgeMark badge={badge} />
              </span>
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}

/** The Guide (app/guide), at the foot of the menu for everybody, whatever their role. */
function GuideLink({ rail = false, onNavigate }: { rail?: boolean; onNavigate?: () => void }) {
  const current = usePathname() === GUIDE;
  const look = current ? "bg-white/10 text-white" : "text-white/75 hover:bg-white/8 hover:text-white";
  return (
    <NavLink
      href={GUIDE}
      onClick={onNavigate}
      aria-current={current ? "page" : undefined}
      {...(rail ? { title: "Guide", "aria-label": "Guide" } : {})}
      className={rail ? `${SIDE_FOCUS} grid size-9 shrink-0 place-items-center rounded-md transition-colors duration-100 ${look}` : `${SIDE_FOCUS} ${ROW} ${look}`}
    >
      <svg width={rail ? 17 : 16} height={rail ? 17 : 16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
        <circle cx="12" cy="12" r="10" />
        <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
        <path d="M12 17h.01" />
      </svg>
      {!rail && <span className="grow truncate">Guide</span>}
    </NavLink>
  );
}

function CollapseButton({ rail }: { rail: boolean }) {
  const label = rail ? "Expand the sidebar" : "Collapse the sidebar";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={rail}
      onClick={() => remember({ rail: !rail })}
      className={`${SIDE_FOCUS} flex cursor-pointer items-center gap-2.5 rounded-md ${SIDE_RAISED} text-[12.5px] font-medium text-white/75 transition-colors duration-100 hover:text-white ${rail ? "size-9 justify-center" : "w-full px-2.5 py-1.5"}`}
    >
      <NavIcon name="panel-left" size={16} />
      {!rail && "Collapse"}
    </button>
  );
}

/** Who is signed in, as the shell shows them. */
interface Who { name: string; initials: string; email: string; role: string; sso: boolean; signOut: () => void; /** Opens My access (absent while nobody is read). */ myAccess?: () => void }

/** A small button on the sidebar's own dark fill: the page's button tokens are for a light surface and vanish here. */
const SIDE_BUTTON = `${SIDE_FOCUS} grow cursor-pointer rounded-md ${SIDE_RAISED} px-2.5 py-1.5 text-center text-[12px] font-medium text-white transition-colors duration-100`;

function Person({ who }: { who: Who }) {
  return (
    <div className="flex flex-col gap-1.5">
    <div className="flex items-center gap-2.5 px-2.5 py-1.5" title={`${who.name}${who.email ? ` · ${who.email}` : ""} · ${who.role}`}>
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-white/15 text-[10px] font-semibold text-white">{who.initials}</span>
      <span className="flex min-w-0 grow flex-col leading-tight">
        <span className="truncate text-[12.5px] font-medium text-white">{who.name}</span>
        <span className="truncate text-[10.5px] text-white/65">{who.role}</span>
      </span>
    </div>
    {(who.myAccess || who.sso) && (
      <div className="flex gap-1.5">
        {who.myAccess && <button type="button" onClick={who.myAccess} className={SIDE_BUTTON}>My access</button>}
        {who.sso && <button type="button" onClick={who.signOut} className={SIDE_BUTTON}>Sign out</button>}
      </div>
    )}
    </div>
  );
}

function RailPerson({ who }: { who: Who }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss<HTMLDivElement>(open, close);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label={`${who.name}, ${who.role}`}
        title={`${who.name} · ${who.role}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`${SIDE_FOCUS} grid size-9 cursor-pointer place-items-center rounded-md ${SIDE_RAISED} transition-colors duration-100`}
      >
        <span className="grid size-7 place-items-center rounded-full bg-white/15 text-[10px] font-semibold text-white">{who.initials}</span>
      </button>
      {open && (
        <div role="dialog" aria-label="Signed in" className="af-fade-up absolute bottom-0 left-full z-40 ml-3 flex w-[232px] flex-col gap-2.5 rounded-lg border border-line bg-surface p-3 text-fg elev-3">
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="truncate text-[13px] font-semibold text-fg">{who.name}</span>
            {who.email && <span className="truncate text-[11.5px] text-faint">{who.email}</span>}
            <span className="mt-1 text-[11.5px] text-dim">{who.role}</span>
          </span>
          {who.myAccess && (
            <Button size="sm" tone="neutral" onClick={() => (setOpen(false), who.myAccess?.())}>My access</Button>
          )}
          {who.sso && (
            <Button size="sm" tone="neutral" onClick={who.signOut}>Sign out</Button>
          )}
        </div>
      )}
    </div>
  );
}

function Sidebar({ areas, here, badge, who }: { areas: Area[]; here: Here; badge: Badge; who: Who }) {
  const { rail } = usePrefs();
  if (rail) {
    return (
      <aside className={`relative z-30 hidden w-14 shrink-0 flex-col items-center lg:flex ${SIDE}`} data-sidebar="rail">
        <NavLink href="/overview" aria-label="Saros, overview" className={`${SIDE_FOCUS_INSET} flex h-14 w-full shrink-0 items-center justify-center border-b border-white/10`}>
          <ABBWordmark height={13} />
        </NavLink>
        <RailLinks areas={areas} here={here} badge={badge} />
        <div className="flex w-full shrink-0 flex-col items-center gap-1 border-t border-white/10 py-2">
          <GuideLink rail />
          <RailPerson who={who} />
          <CollapseButton rail />
        </div>
      </aside>
    );
  }
  return (
    <aside className={`relative z-30 hidden w-[232px] shrink-0 flex-col lg:flex ${SIDE}`} data-sidebar="full">
      <NavLink href="/overview" aria-label="Saros, overview" className={`${SIDE_FOCUS_INSET} flex h-14 shrink-0 items-center border-b border-white/10 px-4`}>
        <BrandLockup onDark />
      </NavLink>
      <AreaLinks areas={areas} here={here} badge={badge} />
      <div className="flex shrink-0 flex-col gap-1 border-t border-white/10 px-2.5 py-2">
        <GuideLink />
        <Person who={who} />
        <CollapseButton rail={false} />
      </div>
    </aside>
  );
}

/* ── Header band: breadcrumb and the area's pages ── */

function Breadcrumbs({ here }: { here: Here }) {
  const crumbs: { label: string; href?: string }[] = [{ label: "Saros", href: "/overview" }];
  if (here.kind === "area") {
    // An area of one page is that page: one crumb, the area's name.
    if (here.area.pages.length > 1) crumbs.push({ label: here.area.label, href: areaHref(here.area) }, { label: here.page.label });
    else crumbs.push({ label: here.area.label });
  } else if (here.kind === "outside") {
    crumbs.push({ label: here.label });
  }
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1.5 text-[12.5px]">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={`${i}-${c.label}`} className={`flex min-w-0 items-center gap-1.5 ${last ? "" : "max-sm:hidden"}`}>
              {i > 0 && <span aria-hidden className="text-ghost max-sm:hidden">›</span>}
              {last || !c.href ? (
                <span aria-current={last ? "page" : undefined} className={`truncate ${last ? "font-semibold text-fg" : "text-faint"}`}>{c.label}</span>
              ) : (
                <NavLink href={c.href} className="focusable truncate rounded-xs text-dim hover:text-fg">{c.label}</NavLink>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function AreaTabs({ area, page }: { area: Area; page: NavPage }) {
  const strip = useRef<HTMLElement>(null);
  // Bring the open tab into view inside the strip (never the page) when the strip scrolls sideways.
  useEffect(() => {
    const nav = strip.current;
    const on = nav?.querySelector<HTMLElement>('a[aria-current="page"]');
    if (!nav || !on) return;
    const left = on.offsetLeft - nav.offsetLeft;
    if (left < nav.scrollLeft || left + on.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = Math.max(0, left - 16);
  }, [page.id]);
  if (area.pages.length < 2) return null;
  return (
    <nav ref={strip} aria-label={`${area.label} pages`} className="af-no-scrollbar -mb-px -ml-3 flex flex-nowrap gap-x-1 overflow-x-auto overflow-y-hidden overscroll-x-contain">
      {area.pages.map((p) => {
        const on = p.id === page.id;
        return (
          <NavLink
            key={p.id}
            href={p.href}
            aria-current={on ? "page" : undefined}
            className={`focusable shrink-0 border-b-2 px-3 py-2 text-[13px] font-medium whitespace-nowrap transition-colors ${on ? "border-brand text-fg" : "border-transparent text-dim hover:border-line-strong hover:text-fg"}`}
          >
            {p.label}
          </NavLink>
        );
      })}
    </nav>
  );
}

/* ── Address: the hash the map needs (the query is read on the first render: every page is rendered per request) ── */

function useHash(pathname: string, search: string): string {
  const [hash, setHash] = useState("");
  useEffect(() => {
    const read = () => setHash(window.location.hash);
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [pathname, search]);
  return hash;
}

/* ── Refusals ── */

function NoPermission({ page, needs, roles }: { page: string; needs: Permission; roles: string[] }) {
  return (
    <div className="mx-auto flex max-w-[560px] flex-col gap-3 px-6 py-16">
      <span className="text-[11px] font-medium tracking-[0.08em] text-faint uppercase">Not available to you</span>
      <ShellPageHeader title={<>{page} needs the &ldquo;{needs}&rdquo; permission.</>} />
      <p className="text-[12.5px] leading-[1.6] text-faint">Your roles: {roles.length ? roles.map(roleName).join(", ") : "none assigned"}.</p>
    </div>
  );
}

/* ── Appearance ── */

/**
 * Appearance is a server-side setting, applied once the session is read. A session answer that carries `accent`
 * saves the separate GET /api/ui (contracts/11-performance.md P8: at most 6 requests on first load). Without it the
 * frame reads GET /api/ui once. If that read fails the console keeps its default look, and the failure is shown where
 * the setting lives: Configuration's Appearance panel (components/appearance.tsx) reads the same address and shows the
 * service's sentence. The frame only decorates, so it has nothing of its own to show.
 */
export function useAccent(ready: boolean, sessionAccent: boolean | undefined): void {
  useEffect(() => {
    if (!ready) return;
    if (sessionAccent !== undefined) {
      applyAccent(sessionAccent);
      return;
    }
    // The page was rendered with the setting already read on the server (app/layout.tsx): keep it, and mirror it.
    const html = document.documentElement;
    if (html.dataset.accentKnown === "server") {
      applyAccent(html.dataset.accent === "on");
      return;
    }
    getJson<{ accent?: unknown }>("/api/ui", { scope: "app" }).then(
      (d) => applyAccent(Boolean(d?.accent)),
      () => applyAccent(false),
    );
  }, [ready, sessionAccent]);
}

/* ── The shell ── */

/** True once the browser has been idle after the first paint (or two seconds have passed): when deferred parts load. */
function useIdle(): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(() => setIdle(true), { timeout: 2000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(() => setIdle(true), 300);
    return () => window.clearTimeout(t);
  }, []);
  return idle;
}

/**
 * `seed`: the person the service confirmed for this page request (proxy.ts), so the server draws their own frame at once.
 * `bare`: the sign-in page stands in for the page at this address (the service could not say who is asking): no frame.
 */
export function AppShell({ children, seed = null, bare = false }: { children: React.ReactNode; seed?: PageSession | null; bare?: boolean }) {
  const pathname = usePathname() || "/";
  const open = isOpenPage(pathname);
  // A new page aborts what the previous page still had in flight (lib/api/shell.ts). A layout effect: it runs before
  // the new page's own effects start their reads, and only for a render React commits.
  useLayoutEffect(() => { startNavigation(pathname); }, [pathname]);
  if (open || bare) return <>{children}</>;
  return <SignedIn pathname={pathname} seed={seed}>{children}</SignedIn>;
}

/**
 * The frame's own gate, behind the server's: no frame, menu or page is drawn until the service has said who this is, on the
 * server (`seed`) or in the browser, and none once it says otherwise, cannot say, or the person is leaving.
 */
function SignedIn({ pathname, seed, children }: { pathname: string; seed: PageSession | null; children: React.ReactNode }) {
  const { session: read, loaded, left, signOut } = useSession();
  // Before anything of the page reads what the tab kept: is it this person's?
  useState(() => (typeof window !== "undefined" && seed ? claimTab(seed.sub || seed.email) : undefined));
  // A page brought back whole by the Back button after the person left it is read again from the server.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted && left) window.location.reload();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [left]);
  // From the first read on, the session is watched: whoever is here leaves when it ends, without a click.
  const watched = loaded && Boolean(read);
  useEffect(() => (watched ? watchSession() : undefined), [watched]);
  const session: PageSession | null = left ? null : (read ?? (loaded ? null : seed));
  if (session) return <Frame pathname={pathname} session={session} loaded={loaded} signOut={signOut}>{children}</Frame>;
  return loaded ? <SessionUnread pathname={pathname} /> : <Opening />;
}

/** The service did not say who this is: the same page the server shows for it, and nothing of the console. */
function SessionUnread({ pathname }: { pathname: string }) {
  const search = useSearchParams()?.toString() ?? "";
  return <SignInScreen state="check-failed" next={`${pathname}${search ? `?${search}` : ""}`} />;
}

const NO_APPS: MyApp[] = [];

/** What a person with no role is, by their apps: the owner of one, or on its team. "" with no app. */
export function appsWords(apps: readonly Pick<MyApp, "name" | "owner">[]): string {
  const first = apps.find((a) => a.owner) ?? apps[0];
  if (!first) return "";
  return `${first.owner ? "Owner of" : "On the team of"} ${first.name}${apps.length > 1 ? ` and ${apps.length - 1} more` : ""}`;
}

/** The apps of a person with no role. Not asked for anybody else. */
function useTeamApps(asked: boolean): MyApp[] {
  const [mine, setMine] = useState<MyApp[]>([]);
  useEffect(() => {
    if (!asked) return;
    let live = true;
    // When it cannot be read, their apps' page is shown, which says so.
    readMine().then((apps) => live && setMine(apps), () => {});
    return () => {
      live = false;
    };
  }, [asked]);
  return asked ? mine : NO_APPS;
}

function Frame({ pathname, session, loaded, signOut, children }: { pathname: string; session: PageSession; loaded: boolean; signOut: () => Promise<void>; children: React.ReactNode }) {
  // As lib/use-session.ts answers it: a permission held, or one the person may only read by (an auditor's `reads`).
  const can = useCallback((p: Permission) => session.permissions.includes(p) || Boolean(session.reads?.includes(p)), [session]);
  // Read on the first render, on the server and in the browser alike (the root layout renders every page per request),
  // so the breadcrumb and tabs of a `?tab=` or `?view=` page are right on first paint and hydrate without a mismatch.
  const searchParams = useSearchParams();
  const search = searchParams?.toString() ?? "";
  const hash = useHash(pathname, search);
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const here = useMemo(() => resolve(pathname, params, hash), [pathname, params, hash]);
  const [denied, setDenied] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const idle = useIdle();

  const noRole = !can("view");
  const router = useRouter();
  useArrival(loaded && !noRole, can("configure"), pathname, router.replace);
  // The menu is always this person's own: drawn from the permissions the service gave them, never the whole map.
  // Somebody with no role who is on an app's team has three pages: their apps' own, and the runs and the limits of those apps.
  const teamApps = useTeamApps(loaded && noRole && !session.disabled);
  // The Guide is read by everybody who is signed in, also with no role yet; not by somebody whose access was ended.
  const guide = pathname === GUIDE && !session.disabled;
  // A sign-in app makes no runs.
  const teamRuns = (pathname === "/runs" || pathname === "/limits" || guide) && teamApps.some((a) => !a.ref.startsWith("app:"));
  const areas = teamRuns ? TEAM_AREAS : noRole ? [] : visibleAreas(can);
  const barred = loaded ? barredPage(pathname, params, hash, can) : null;
  const badge = useInboxBadge(loaded && !noRole && mayAnswerAnything(session.permissions, session.scopedPermissions));

  // A page that scrolls keeps room at its end for the assistant's launcher, so its last line scrolls clear of it.
  // Written as an attribute (no re-render of the shell), from observers that run after layout.
  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    let frame = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const pad = parseFloat(getComputedStyle(main).paddingBottom) || 0;
        main.toggleAttribute("data-roomy", main.scrollHeight - pad > main.clientHeight + 1);
      });
    };
    const sizes = new ResizeObserver(check);
    const watchChildren = () => {
      sizes.disconnect();
      sizes.observe(main);
      for (const child of Array.from(main.children)) sizes.observe(child);
      check();
    };
    watchChildren();
    const kids = new MutationObserver(watchChildren);
    kids.observe(main, { childList: true });
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      kids.disconnect();
    };
  }, []);

  // After a move to another page, keyboard and screen-reader focus starts at the page, not on the link that was used.
  const firstPath = useRef(pathname);
  useEffect(() => {
    if (pathname === firstPath.current) return;
    firstPath.current = "";
    const main = mainRef.current;
    if (main && !main.contains(document.activeElement)) main.focus({ preventScroll: true });
  }, [pathname]);

  // The drawer below 1024px: Escape closes it, focus moves into it and back to the menu button, and Tab stays inside.
  useEffect(() => {
    if (!drawer) return;
    const panel = drawerRef.current;
    panel?.querySelector<HTMLElement>("[data-drawer-close]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setDrawer(false);
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const f = Array.from(panel.querySelectorAll<HTMLElement>("a[href], button:not([disabled])"));
      if (!f.length) return;
      const first = f[0]!;
      const last = f[f.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    const menu = menuRef.current;
    return () => {
      document.removeEventListener("keydown", onKey);
      if (menu?.isConnected) menu.focus({ preventScroll: true });
    };
  }, [drawer]);

  // A page change by any route (a link in the page, the back button) shuts the drawer.
  const [drawerPath, setDrawerPath] = useState(pathname);
  if (drawerPath !== pathname) {
    setDrawerPath(pathname);
    if (drawer) setDrawer(false);
  }

  useAccent(loaded && !noRole, session.accent);

  // Role-based access, the last line (lib/api/client.ts `guardedFetch`): a refused write surfaces here as a notice,
  // whichever page made the call; a refused read is drawn by the page that asked. A 401 that asks for a new sign-in
  // sends the person to it.
  useEffect(() => {
    const w = window as Window & { __afFetchGuard?: boolean };
    if (w.__afFetchGuard) return;
    w.__afFetchGuard = true;
    window.fetch = guardedFetch(window.fetch.bind(window), {
      reauth: () => goToSignIn(true),
      check: () => void recheckSession(),
      denied: (sentence) => window.dispatchEvent(new CustomEvent("af:denied", { detail: sentence })),
    });
    let timer = 0;
    const onDenied = (e: Event) => {
      setDenied(String((e as CustomEvent).detail));
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setDenied(null), 6000);
    };
    window.addEventListener("af:denied", onDenied);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("af:denied", onDenied);
    };
  }, []);

  const roleLabel = session.appRoles.length ? session.appRoles.map(roleName).join(", ") : session.disabled ? "access ended by an administrator" : session.rolesUnread ? "roles could not be read" : appsWords(teamApps) || "no role";
  // My access opens over any page; `?me=access` (where the retired /access/me lands) opens it too.
  const [myAccess, setMyAccess] = useState(false);
  const askedMe = params.get("me") === "access";
  const [askedSeen, setAskedSeen] = useState(false);
  if (askedMe && !askedSeen && !noRole) {
    setAskedSeen(true);
    setMyAccess(true);
  }
  const me: Who = { name: session.name, initials: session.initials, email: session.email, role: roleLabel, sso: session.canSignOut !== false, signOut, ...(!noRole ? { myAccess: () => setMyAccess(true) } : {}) };
  // The pages live in the sidebar; the header repeats them as tabs only while the sidebar is the icon rail, which has no room
  // for them (and below 1024 px the drawer lists them). The tabs show only the pages the person may open.
  const { rail } = usePrefs();
  const shownArea = here.kind === "area" ? areas.find((a) => a.id === here.area.id) : undefined;

  const frame = (
    <ShellHere.Provider value={here}>
      <div className="flex h-dvh overflow-hidden bg-canvas">
        <a href="#main" className="focusable fixed top-2 left-2 z-[60] -translate-y-16 rounded-md bg-ink px-3 py-2 text-[13px] font-medium text-on-ink focus:translate-y-0">
          Skip to the page
        </a>
        <Material />
        <Sidebar areas={areas} here={here} badge={badge} who={me} />

        <div className="flex min-w-0 grow flex-col">
          <header className="relative z-20 flex shrink-0 flex-col border-b border-line bg-surface px-4 sm:px-5">
            <div className="flex h-12 items-center gap-3">
              <button
                ref={menuRef}
                type="button"
                aria-label="Open the navigation"
                aria-expanded={drawer}
                aria-haspopup="dialog"
                onClick={() => setDrawer(true)}
                className="focusable grid size-9 shrink-0 cursor-pointer place-items-center rounded-md bg-ink text-on-ink transition-[filter] duration-100 hover:brightness-[1.15] active:brightness-95 lg:hidden"
              >
                <NavIcon name="menu" size={17} />
              </button>
              <NavLink href="/overview" aria-label="Saros, overview" className="focusable flex h-9 shrink-0 items-center lg:hidden"><ABBWordmark height={13} /></NavLink>
              <span aria-hidden className="h-5 w-px shrink-0 bg-line lg:hidden" />
              {!noRole && <Breadcrumbs here={here} />}
            </div>
            {!noRole && rail && shownArea && here.kind === "area" && (
              <div className="hidden lg:block">
                <AreaTabs area={shownArea} page={here.page} />
              </div>
            )}
          </header>
          {idle && !noRole && <Assistant />}

          {/* The app never scrolls the document — pages scroll inside main. A canvas page fills it exactly. */}
          <main id="main" ref={mainRef} tabIndex={-1} className="min-h-0 grow overflow-y-auto overscroll-contain outline-none data-[roomy]:pb-24 sm:data-[roomy]:pb-20">
            {!loaded ? (
              <LoadingBlock rows={6} label="Reading who you are" />
            ) : noRole && !teamRuns && !guide ? (
              <NoAccessScreen name={session.name} email={session.email} help={session.accessHelp} canSignOut={me.sso} signOut={signOut} />
            ) : barred?.needs ? (
              <NoPermission page={barred.label} needs={barred.needs} roles={session.appRoles} />
            ) : (
              children
            )}
          </main>
          {/* After <main>: a click that changes only the query keeps the page where it is (components/scroll.tsx). */}
          <HoldScroll target={mainRef} />
        </div>

        {drawer && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div aria-hidden onClick={() => setDrawer(false)} className="absolute inset-0 bg-black/45" style={{ animation: "af-fade-in 160ms var(--ease-out) both" }} />
            <div ref={drawerRef} role="dialog" aria-modal="true" aria-label="Navigation" className={`af-drawer-in relative flex h-full w-[280px] max-w-[86vw] flex-col elev-3 ${SIDE}`} data-sidebar="drawer">
              <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/10 pr-2.5 pl-4">
                <BrandLockup onDark />
                <button type="button" data-drawer-close aria-label="Close the navigation" onClick={() => setDrawer(false)} className={`${SIDE_FOCUS} grid size-9 shrink-0 cursor-pointer place-items-center rounded-md bg-[color-mix(in_srgb,white_8%,var(--t-side))] text-white transition-colors duration-100 hover:bg-[color-mix(in_srgb,white_14%,var(--t-side))]`}>
                  <NavIcon name="x" size={15} />
                </button>
              </div>
              <AreaLinks areas={areas} here={here} badge={badge} onNavigate={() => setDrawer(false)} />
              <div className="flex shrink-0 flex-col border-t border-white/10 px-2.5 py-2">
                <GuideLink onNavigate={() => setDrawer(false)} />
                <Person who={me} />
              </div>
            </div>
          </div>
        )}

        {myAccess && <MyAccessModal onClose={() => setMyAccess(false)} />}

        {denied && (
          <div role="alert" className="fixed bottom-5 left-1/2 z-50 flex w-max max-w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 items-center gap-2 rounded-md border border-err/50 bg-surface px-3 py-2 text-[12px] text-err elev-3">
            <span className="size-1.5 shrink-0 rounded-full bg-err" />
            {denied}
          </div>
        )}
      </div>
    </ShellHere.Provider>
  );
  // Somebody with no role who is on an app's team sees that app's Connect page, its runs, and nothing else of the console; anybody else with no role
  // sees the no-access screen. A person whose access was ended is on no page at all, whatever team they were on.
  return loaded && noRole && !session.disabled && !teamRuns && !guide ? <TeamHome name={me.name} signOut={signOut} canSignOut={me.sso} fallback={frame} /> : frame;
}
