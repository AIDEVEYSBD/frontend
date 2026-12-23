"use client";

import dynamic from "next/dynamic";
import { runInHref, useOwnApp } from "@/lib/own-app";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
import { resolveHref, type CardKind } from "@/lib/assistant-cards";
import { useAssistant } from "@/lib/use-assistant";
import type { Permission } from "@/lib/permissions";
import { PartBoundary, cellOf } from "./block-boundary";
import { Button, type Tone } from "./ui";

/**
 * Drill-downs. A click on a record, a row, a name, a chip, a tile or a figure
 * opens the thing over the page the person is on; it never moves them off it.
 * The modal carries a solid "Go to page" when a page for the thing exists, and
 * inside a modal a second drill-down may open another modal above it or
 * navigate.
 *
 *   DrillModal   the shell: title, quiet subtitle, Go to page, Close, a scrolling body
 *   DrillLink    an anchor that keeps its href (open-in-new-tab works) and opens a modal on a plain click
 *   useDrill     open(modal) / close() / element, for rows and buttons that are not anchors
 *   RecordModal  the chatbot's card for a finding, run, agent, application, use cases or approvals href
 *   DrillButton  a solid button that keeps its href and opens a modal on a plain click
 *   TakeLinkClicks  takes the plain click on links drawn by a component the caller does not own
 *   ConfirmModal a question before an action that cannot be taken back, stacked over where it was asked
 *
 * Every modal is portalled to <body> and joins one stack: Escape and a click
 * on the backdrop close only the top one, focus is held inside the top one and
 * returned to the opener on close, and the page behind does not scroll. A plain
 * click on a link inside a modal (Go to page, a card's Open page) closes the
 * whole stack, since the page is changing under it.
 *
 * Why not `useDismiss` (components/dismiss.ts): it closes on any pointerdown
 * outside the panel's DOM, and every open surface hears the same Escape. Here
 * that would close the modal when an option is picked from a Select (its list
 * is portalled to <body>), close every stacked modal at once on one Escape, and
 * close a modal under an Escape meant for a popover inside it. The backdrop
 * click below is decided by the backdrop itself instead, and Escape by the
 * stack. The focus trap follows `Dialog` (components/overlays.tsx).
 */

/* A record's card (the chatbot's card renderers and their actions) is a large part of the console's script; it is
   loaded when a record modal first opens, not with every page that can open one. */
const InChatCard = dynamic(() => import("./assistant-cards").then((m) => m.InChatCard), {
  ssr: false,
  loading: () => (
    <div role="status" aria-label="Loading the record" className="flex flex-col gap-2 bg-surface p-4">
      {[100, 82, 64].map((w, i) => (
        <span key={i} aria-hidden className="af-pulse block h-3 rounded-xs bg-raise" style={{ width: `${w}%` }} />
      ))}
    </div>
  ),
});

/* ═══════════════════ the stack ═══════════════════ */

interface StackEntry {
  depth: number;
  seq: number;
  close: () => void;
}

const stack: StackEntry[] = [];
let seq = 0;
let unlock: (() => void) | null = null;

/** The layer that hears Escape and Tab: the deepest, the latest of equals. */
function topLayer(): StackEntry | undefined {
  let top: StackEntry | undefined;
  for (const l of stack) if (!top || l.depth > top.depth || (l.depth === top.depth && l.seq > top.seq)) top = l;
  return top;
}

/** The page behind holds still while any modal is open: the document is locked, and the layout does not jump for a lost scrollbar. */
function lockScroll(): () => void {
  const html = document.documentElement;
  const body = document.body;
  const gap = window.innerWidth - html.clientWidth;
  const before = { overflow: html.style.overflow, padding: body.style.paddingRight };
  html.style.overflow = "hidden";
  if (gap > 0) body.style.paddingRight = `${gap}px`;
  return () => {
    html.style.overflow = before.overflow;
    body.style.paddingRight = before.padding;
  };
}

/** Close every open drill-down, top first. Used when a link inside one is followed. */
function closeAll(): void {
  const layers = [...stack].sort((a, b) => b.depth - a.depth || b.seq - a.seq);
  for (const l of layers) l.close();
}

/** How deep a modal sits: one opened from inside another is one deeper (context crosses the portal). */
const Depth = createContext(0);

const noSubscribe = () => () => {};
/** False on the server and while hydrating, true after: a portal needs <body>. */
function useClient(): boolean {
  return useSyncExternalStore(noSubscribe, () => true, () => false);
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

function focusables(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0 && !el.closest("[inert]") && el.getAttribute("aria-hidden") !== "true",
  );
}

/** A Select's list or a menu is open: Escape and Tab are its own until it closes. */
function popoverOpen(root: HTMLElement): boolean {
  return Boolean(document.querySelector('body > [role="listbox"], body > [role="menu"]') || root.querySelector('[role="menu"]'));
}

/** A left click with no modifier: the only click a drill-down takes over. Anything else opens the link as a link. */
function plainClick(e: ReactMouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/** A link that leaves the page for another console page: not a new tab, not a download, not a hash on this page. */
function followsInside(a: HTMLAnchorElement): boolean {
  if ((a.target && a.target !== "_self") || a.hasAttribute("download")) return false;
  const raw = a.getAttribute("href") ?? "";
  if (!raw || raw.startsWith("#")) return false;
  try {
    return new URL(a.href, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Keep an event inside the modal for React: handlers above the portal (a clickable row the link sits in)
 * do not hear it. Native propagation goes on, so document listeners of what is inside the modal (a
 * Dialog's focus trap, a menu's Escape, this layer's own keys) still run. `stopPropagation` would stop
 * both: React listens on the portal's container (<body>), below the document.
 */
const contain = (e: SyntheticEvent) => {
  e.isPropagationStopped = () => true;
};

/**
 * The layer every drill-down is drawn in: the portal, the backdrop, the stack,
 * Escape, the focus trap and the scroll lock. The panel is the caller's.
 */
function Layer({
  onClose,
  labelledBy,
  label,
  panelClassName,
  panelStyle,
  children,
}: {
  onClose: () => void;
  labelledBy?: string;
  label?: string;
  panelClassName: string;
  panelStyle?: CSSProperties;
  children: ReactNode;
}) {
  const client = useClient();
  const depth = useContext(Depth);
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const downOnBackdrop = useRef(false);
  // Callers pass a fresh onClose on every render; the layer registers once and calls the latest.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    if (!client) return;
    const me: StackEntry = { depth, seq: ++seq, close: () => closeRef.current() };
    stack.push(me);
    if (stack.length === 1) unlock = lockScroll();
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "Escape" && e.key !== "Tab") || topLayer() !== me) return;
      const r = root.current;
      const p = panel.current;
      if (!r || !p) return;
      const active = document.activeElement;
      // A dialog above this one (a confirm opened from inside it) holds focus: the keys are its own.
      const owner = active instanceof Element ? active.closest('[role="dialog"], [role="alertdialog"]') : null;
      if (owner && owner !== r) return;
      if (popoverOpen(r)) return;
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        e.preventDefault();
        closeRef.current();
        return;
      }
      const f = focusables(p);
      if (!f.length) {
        e.preventDefault();
        p.focus({ preventScroll: true });
        return;
      }
      const first = f[0];
      const last = f[f.length - 1];
      if (!(active instanceof Node) || !p.contains(active) || active === p) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);

    return () => {
      document.removeEventListener("keydown", onKey);
      const at = stack.indexOf(me);
      if (at >= 0) stack.splice(at, 1);
      if (stack.length === 0) {
        unlock?.();
        unlock = null;
      }
      if (opener && opener.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
    };
    // Registered once per modal; depth is fixed for its life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  if (!client) return null;

  // A followed link inside the modal (Go to page, a card's Open page) changes the page: the stack closes with it.
  // The close is issued in the capture phase, before the link's own navigation, so a caller whose onClose
  // navigates (back to the list's address) cannot overtake the link. A DrillLink opens its modal above instead.
  const onClickCapture = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!plainClick(e)) return;
    const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (a instanceof HTMLAnchorElement && root.current?.contains(a) && !a.hasAttribute("data-drill-link") && followsInside(a)) closeAll();
  };

  return createPortal(
    <Depth.Provider value={depth + 1}>
      {/* Events inside the modal stay inside it: React bubbles through portals, and a clickable row behind must not hear them. */}
      <div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={labelledBy ? undefined : label}
        data-drill-depth={depth}
        className="fixed inset-0 z-[60] flex items-center justify-center p-2 sm:p-6"
        onClickCapture={onClickCapture}
        onClick={contain}
        onDoubleClick={contain}
        onPointerDown={contain}
        onMouseDown={contain}
        onKeyDown={contain}
        onSubmit={contain}
        onChange={contain}
      >
        <div
          aria-hidden
          className={`absolute inset-0 ${depth > 0 ? "bg-[var(--ar-scrim-info)]" : "bg-[var(--ar-scrim)]"}`}
          style={{ animation: "af-fade-in 160ms var(--ease-out) both" }}
          onPointerDown={(e) => {
            downOnBackdrop.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            // Only a press that began and ended on the backdrop: a drag that started in the panel (selecting text) does not close it.
            if (e.target === e.currentTarget && downOnBackdrop.current) closeRef.current();
            downOnBackdrop.current = false;
          }}
        />
        <div ref={panel} tabIndex={-1} className={`relative focus:outline-none af-pop ${panelClassName}`} style={panelStyle}>
          {children}
        </div>
      </div>
    </Depth.Provider>,
    document.body,
  );
}

/* ═══════════════════ DrillModal ═══════════════════ */

export type DrillSize = "md" | "lg" | "xl";

const WIDTH: Record<DrillSize, string> = {
  md: "w-[min(640px,100%)]",
  lg: "w-[min(860px,100%)]",
  xl: "w-[min(1080px,100%)]",
};

export interface DrillModalProps {
  title: ReactNode;
  /** One quiet line under the title: what this is, where it came from. */
  subtitle?: ReactNode;
  /** The page this thing has; given, the footer carries a solid "Go to page" that closes the modal and goes there. */
  href?: string;
  onClose: () => void;
  /** md 640px, lg 860px, xl 1080px (the default: the width drill-down tables were drawn at). */
  size?: DrillSize;
  /** How many records the body lists, beside the title. */
  count?: number;
  /** The modal's own controls, under the title (Close stays alone at the top right). */
  actions?: ReactNode;
  /** The body. It scrolls and has no padding of its own: a table runs edge to edge, a form adds its own. */
  children: ReactNode;
  /** A footer row that stays put under the scrolling body: a wizard's Cancel, Back and its one primary, right-aligned. */
  foot?: ReactNode;
}

/** The modal shell for a drill-down or an action over the page the person is on. */
export function DrillModal({ title, subtitle, href, onClose, size = "xl", count, actions, children, foot }: DrillModalProps) {
  const titleId = useId();
  return (
    <Layer
      onClose={onClose}
      labelledBy={titleId}
      panelClassName={`flex max-h-[calc(100dvh-1rem)] sm:max-h-[min(88dvh,980px)] ${WIDTH[size]} flex-col overflow-hidden rounded-xl border border-line-strong bg-surface shadow-[var(--ar-shadow-dialog)]`}
    >
      {/* The design system's Dialog (components/kit/Dialog.tsx) as a record's modal draws it: the title and a quiet
          line on the left, Close (secondary) at the top right, and a footer row with Go to page (primary). The modal's
          own controls (a filter, a count, a button) sit under the title, above what they act on. */}
      <header className="flex shrink-0 items-start gap-3 border-b border-line px-[22px] pt-5 pb-4">
        <span className="flex min-w-0 grow flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-2">
            <h2 id={titleId} className="min-w-0 text-[17px] leading-[1.3] font-semibold break-words text-fg">
              {title}
            </h2>
            {count !== undefined && (
              <span className="tnum shrink-0 rounded-full border border-line bg-raise px-1.5 py-px text-[10.5px] leading-none font-semibold text-mist">{count.toLocaleString("en-GB")}</span>
            )}
          </span>
          {subtitle && <span className="mt-1 max-w-[100ch] text-[12.5px] leading-[1.5] text-faint">{subtitle}</span>}
          {actions && <span className="mt-1.5 flex max-w-full min-w-0 flex-wrap items-center gap-2 empty:hidden">{actions}</span>}
        </span>
        <Button size="sm" variant="solid" tone="neutral" onClick={onClose} className="shrink-0">
          Close
        </Button>
      </header>
      <div className="min-h-0 grow overflow-y-auto overscroll-contain">
        <PartBoundary>{children}</PartBoundary>
      </div>
      {/* One row that never scrolls away: Go to page on the left, what the modal does on the right. It wraps on a phone. */}
      {(foot || href) && (
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-[22px] py-3 max-sm:px-4">
          {href && (
            <Button size="sm" variant="solid" tone={foot ? "neutral" : "ink"} href={href} className="mr-auto">
              <span className="inline-flex items-center gap-1.5">
                Go to page
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden>
                  <path d="M3 8h9.5M8.5 4l4 4-4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </Button>
          )}
          {foot}
        </footer>
      )}
    </Layer>
  );
}

/* ═══════════════════ RecordModal ═══════════════════ */

const RECORD_KINDS: ReadonlySet<CardKind> = new Set<CardKind>(["finding", "run", "agent", "application", "use_cases", "approvals"]);

const KIND_NAME: Partial<Record<CardKind, string>> = {
  finding: "Finding",
  run: "Run",
  agent: "Agent",
  application: "Application",
  use_cases: "Use cases",
  approvals: "Approvals",
};

/**
 * Whether an href names a record the chatbot's cards know (lib/assistant-cards.ts):
 * /findings?id=, /runs?id=, /agent?id= or /agents?id=, /applications/<id>,
 * /workloads or /workloads#use-cases (the use cases), /approvals (the gates).
 */
export function isRecordHref(href: string): boolean {
  return RECORD_KINDS.has(resolveHref(href).kind);
}

export interface RecordModalProps {
  href: string;
  onClose: () => void;
  /** For use cases, the use case's id or name; for approvals, the run whose gate to pick out. */
  label?: string;
  /**
   * What "Ask about this" does with its question. Left out, the question goes to the assistant and the
   * assistant opens: the drawer on this page, or the full assistant page where no drawer is drawn.
   */
  onAsk?: (question: string) => void;
}

/**
 * The chatbot's card for a known record, drawn as a drill-down: the card is the panel (its own tinted
 * header, Close and solid "Open page"), so there is one header, not two. Returns null for any other href,
 * so a caller can fall back to its own content; `isRecordHref` says which in advance.
 */
export function RecordModal({ href, onClose, label, onAsk }: RecordModalProps) {
  const target = resolveHref(href);
  if (!RECORD_KINDS.has(target.kind)) return null;
  return <RecordLayer href={href} kind={target.kind} id={target.id} label={label} onClose={onClose} onAsk={onAsk} />;
}

function RecordLayer({ href, kind, id, label, onClose, onAsk }: { href: string; kind: CardKind; id: string; label?: string; onClose: () => void; onAsk?: (q: string) => void }) {
  const chat = useAssistant();
  const router = useRouter();
  const pathname = usePathname() || "/";
  const ask = useCallback(
    (question: string) => {
      if (onAsk) {
        onAsk(question);
        return;
      }
      chat.ask(question);
      closeAll();
      openAssistant(pathname, () => router.push("/ask"));
    },
    [onAsk, chat, pathname, router],
  );
  return (
    <Layer
      onClose={onClose}
      label={`${KIND_NAME[kind] ?? "Record"}${id ? ` ${id}` : ""}`}
      panelClassName="max-h-[calc(100dvh-1rem)] w-[min(760px,100%)] overflow-y-auto overscroll-contain rounded-lg elev-3 sm:max-h-[min(88dvh,980px)]"
    >
      <PartBoundary what="This record"><InChatCard href={href} label={label} onClose={onClose} onSend={ask} /></PartBoundary>
    </Layer>
  );
}

/** Show the assistant with the question just asked: open the drawer where it is drawn, else go to the full page. */
function openAssistant(pathname: string, goToAsk: () => void): void {
  if (pathname === "/ask" || pathname.startsWith("/ask/")) return;
  const launcher = document.querySelector<HTMLButtonElement>('[data-assistant="launcher"]');
  if (launcher) {
    if (launcher.getAttribute("aria-expanded") !== "true") launcher.click();
    return;
  }
  // No launcher: the drawer is docked open (it hides the launcher), or not drawn on this page.
  const panel = document.querySelector('[data-assistant="panel"]');
  if (panel && !panel.hasAttribute("inert")) return;
  goToAsk();
}

/* ═══════════════════ DrillLink ═══════════════════ */

type DrillLinkCommon = {
  /** Kept on the anchor: a middle, Cmd or Ctrl click opens the page in a new tab as before. */
  href: string;
  children: ReactNode;
  className?: string;
};

export type DrillLinkProps = DrillLinkCommon &
  (
    | {
        /** The modal's body; `close` closes it. */
        modal: (close: () => void) => ReactNode;
        title: ReactNode;
        subtitle?: ReactNode;
        size?: DrillSize;
        /** The modal's "Go to page": the anchor's href unless given; null for none. */
        goTo?: string | null;
        label?: never;
      }
    | {
        /** Left out: a record href opens its RecordModal; any other href is a plain link. */
        modal?: undefined;
        title?: never;
        subtitle?: never;
        size?: never;
        goTo?: never;
        /** Passed to the RecordModal (a use case's id or name, a gate's run). */
        label?: string;
      }
  );

/** An anchor that opens its thing in a modal on a plain click, and is a link for everything else. On an app's own page: a button for a run, and text for the rest. */
export function DrillLink(props: DrillLinkProps) {
  const own = useOwnApp();
  if (!own) return <PageDrillLink {...props} />;
  const run = runInHref(props.href);
  if (!run) return <span className={props.className}>{props.children}</span>;
  return (
    <button type="button" className={`${props.className ?? ""} cursor-pointer text-left`} onClick={() => own.openRun(run)}>
      {props.children}
    </button>
  );
}

function PageDrillLink(props: DrillLinkProps) {
  const { href, children, className } = props;
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const takes = props.modal !== undefined || isRecordHref(href);

  const onClick = (e: ReactMouseEvent<HTMLAnchorElement>) => {
    if (!takes || !plainClick(e)) return;
    // The click opens the modal and goes no further: no navigation, and no clickable row around the link hears it.
    e.preventDefault();
    contain(e);
    setOpen(true);
  };

  let modal: ReactNode = null;
  if (open) {
    if (props.modal !== undefined) {
      const goTo = props.goTo === null ? undefined : (props.goTo ?? href);
      modal = (
        <DrillModal title={props.title} subtitle={props.subtitle} size={props.size} href={goTo} onClose={close}>
          {props.modal(close)}
        </DrillModal>
      );
    } else {
      modal = <RecordModal href={href} label={props.label} onClose={close} />;
    }
  }

  return (
    <>
      {/* A link the modal takes over is never followed on a plain click: no prefetch for it. */}
      <Link href={href} className={className} onClick={onClick} prefetch={takes ? false : undefined} data-drill-link={takes ? "" : undefined}>
        {children}
      </Link>
      {modal}
    </>
  );
}

/* ═══════════════════ links drawn by others, and buttons ═══════════════════ */

/**
 * Takes over the plain left click on the links inside it: `take(href)` opens
 * a modal and returns true, and the link is then not followed. A middle, Cmd
 * or Ctrl click still opens the link in a new tab. The links are marked as
 * drill-down links, so one inside a modal opens its modal above instead of
 * closing the stack. A modal opened from here must be rendered outside it.
 */
export function TakeLinkClicks({ take, children }: { take: (href: string) => boolean; children: ReactNode }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    box.current?.querySelectorAll("a[href]").forEach((a) => a.setAttribute("data-drill-link", ""));
  });
  const onClickCapture = (e: ReactMouseEvent<HTMLSpanElement>) => {
    if (!plainClick(e)) return;
    const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
    // Only a link in this box's own DOM: a modal portalled from inside it is not.
    if (!(a instanceof HTMLAnchorElement) || !box.current?.contains(a)) return;
    if (!take(a.getAttribute("href") ?? "")) return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <span ref={box} className="contents" onClickCapture={onClickCapture}>
      {children}
    </span>
  );
}

/** A button that is a link (its href opens in a new tab) and, on a plain click, opens `modal` over the page instead. */
export function DrillButton({
  href,
  modal,
  tone = "neutral",
  title,
  permission,
  disabled,
  children,
}: {
  href: string;
  /** The whole modal: a DrillModal or RecordModal whose onClose is `close`. */
  modal: (close: () => void) => ReactNode;
  tone?: Tone;
  title?: string;
  /** As on Button: without it the button is disabled and says why. */
  permission?: Permission;
  disabled?: boolean;
  children: ReactNode;
}) {
  const drill = useDrill();
  return (
    <>
      <TakeLinkClicks
        take={() => {
          drill.open(modal);
          return true;
        }}
      >
        <Button size="sm" variant="solid" tone={tone} href={href} title={title} permission={permission} disabled={disabled}>
          {children}
        </Button>
      </TakeLinkClicks>
      {drill.element}
    </>
  );
}

/**
 * A question before an action that cannot be taken back, over where it was
 * asked: Cancel (secondary), or the action (danger). One asked from inside another
 * modal stacks above it, and its Escape and outside click close only the question.
 */
export function ConfirmModal({
  title,
  go,
  loading,
  onGo,
  onClose,
  permission,
  children,
}: {
  title: string;
  /** The action's label: "Remove now", "Revoke now". */
  go: string;
  loading: boolean;
  onGo: () => void;
  onClose: () => void;
  /** The permission the action needs, as on the button that asked. */
  permission?: Permission;
  children?: ReactNode;
}) {
  return (
    <DrillModal title={title} size="md" onClose={() => !loading && onClose()}>
      <div className="flex flex-col gap-3 px-[22px] py-4">
        {children}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={loading} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="err" permission={permission} loading={loading} onClick={onGo}>
            {go}
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}

/* ═══════════════════ useDrill ═══════════════════ */

export type DrillContent = ReactNode | ((close: () => void) => ReactNode);

export interface DrillOptions {
  title: ReactNode;
  subtitle?: ReactNode;
  href?: string;
  size?: DrillSize;
  count?: number;
  actions?: ReactNode;
}

export interface Drill {
  /**
   * Open a modal. Either a whole modal (a DrillModal or RecordModal whose onClose is `close`, or a component
   * that draws one), or a body with options, which is wrapped in a DrillModal. A function receives `close`.
   * The node is kept as given: a body that must follow live state is a component that reads it itself.
   */
  open: (content: DrillContent, options?: DrillOptions) => void;
  close: () => void;
  /** Render this once, anywhere in the component: the open modal, or null. */
  element: ReactNode;
}

/** A drill-down for rows, tiles and buttons that are not anchors. `open` and `close` keep their identity. */
export function useDrill(): Drill {
  const [shown, setShown] = useState<{ key: number; node: ReactNode } | null>(null);
  const close = useCallback(() => setShown(null), []);
  const open = useCallback(
    (content: DrillContent, options?: DrillOptions) => {
      const body = typeof content === "function" ? content(close) : content;
      const node = options ? (
        <DrillModal {...options} onClose={close}>
          {body}
        </DrillModal>
      ) : (
        body
      );
      // A fresh key per open: a second open is a new modal, focused and stacked as one.
      setShown((s) => ({ key: (s?.key ?? 0) + 1, node }));
    },
    [close],
  );
  const element = useMemo(() => (shown ? <DrillSlot key={shown.key}>{shown.node}</DrillSlot> : null), [shown]);
  return useMemo(() => ({ open, close, element }), [open, close, element]);
}

function DrillSlot({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/* ═══════════════════ DrillTable ═══════════════════ */

const DRILL_STACK = { sm: "af-stack", md: "af-stack-md" } as const;

/**
 * A plain table for a drill-down: columns and rows, nothing clever. It scrolls with the modal's body, both ways,
 * so its header stays in view. `stack` turns each row into a card of "label: value" lines below 640px ("md":
 * below 1024px), labelled from the columns; `stickyFirst` keeps the first column in view while the rest scrolls.
 */
export function DrillTable<T>({
  columns,
  rows,
  keyOf,
  onRow,
  empty = "Nothing here.",
  stack = false,
  stickyFirst = false,
}: {
  columns: { label: string; cell: (row: T) => ReactNode; right?: boolean; className?: string }[];
  rows: T[];
  keyOf: (row: T) => string;
  onRow?: (row: T) => void;
  empty?: string;
  stack?: boolean | "sm" | "md";
  stickyFirst?: boolean;
}) {
  const stacked = stack === false ? "" : DRILL_STACK[stack === true ? "sm" : stack];
  return (
    <table className={`w-full border-collapse text-[12px] ${stacked} ${stickyFirst ? "af-sticky-first" : ""}`}>
      <thead className="sticky top-0 z-10 bg-surface">
        <tr className="border-b border-line text-left text-[11px] text-mist">
          {columns.map((c, i) => (
            <th key={i} className={`px-4 py-[9px] font-medium whitespace-nowrap ${c.right ? "text-right" : ""}`}>{c.label}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={keyOf(r)} onClick={onRow ? () => onRow(r) : undefined} className={`border-b border-raise last:border-0 ${onRow ? "cursor-pointer hover:bg-raise" : ""}`}>
            {columns.map((c, i) => (
              <td key={i} data-label={c.label} className={`px-4 py-[9px] align-top ${c.right ? "tnum text-right" : ""} ${c.className ?? ""}`}>{cellOf(c.cell, r)}</td>
            ))}
          </tr>
        ))}
        {rows.length === 0 && (
          <tr>
            <td colSpan={columns.length} className="px-4 py-4 text-center text-[12px] text-faint">{empty}</td>
          </tr>
        )}
      </tbody>
    </table>
  );
}
