"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Button, IconButton } from "./ui";
import { useSession } from "@/lib/use-session";
import { pageFor } from "@/lib/assistant";
import { useAssistant, type AssistantChat } from "@/lib/use-assistant";
import { ASK, AssistantThread, greeting, SparkIcon, STRIPE, tint } from "./assistant-thread";
import { TopicGrid } from "./ask-page";

/**
 * The console assistant: the Ask button at the bottom right of every page, and
 * the drawer it opens above it. The full page at /ask shows the same
 * conversation (lib/use-assistant.ts), so the button and the drawer are not
 * drawn there.
 *
 * It answers from the deployment's own records through `POST /api/assistant`:
 * a few sentences, and blocks (figures, a table whose rows open their records,
 * bars, a chart, steps, links, choices) filled from the reads it made in the
 * same turn. A record or page an answer points to opens as a card inside the
 * conversation (components/assistant-thread.tsx); the card's "Go to page" is
 * what leaves the chat. Pages hand it the live facts they have loaded through
 * `usePageFacts`, and every question carries them.
 *
 * The floating drawer closes on Escape and on a click outside it. "Embed" docks
 * it on the right as a full-height sidebar: the page's main column makes room
 * (the dock rule in the assistant block of app/globals.css, keyed on
 * `data-ask-dock` on the root element), and a click on the page leaves it
 * open. Below 1280px wide the dock is the floating drawer again. The drawer's
 * size is kept for the session; whether it is docked is kept in this browser.
 */

export { setPageFacts, usePageFacts } from "@/lib/use-assistant";

const SIZE_STORE = "af.ask.size";
/** "open" or "closed" while the assistant is docked; absent while it floats. */
const DOCK_STORE = "af.ask.dock";
/** The dock's width; the dock rule in app/globals.css gives the main column the same right margin. */
const DOCK_WIDTH = 420;
/** The ground the conversation sits on, shared with the full page: cards and bubbles stand lighter than it. */
const WELL = "var(--ask-well, var(--t-canvas))";
const DOCK_MEDIA = "(min-width: 1280px)";

function useWide(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(DOCK_MEDIA);
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return wide;
}

/** What a click outside the drawer may land on without closing it: a dialog, a menu or a popover opened from it. */
const KEEPS_OPEN = '[data-assistant], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], dialog';

function onAskPage(path: string): boolean {
  return path === "/ask" || path.startsWith("/ask/");
}

/**
 * What this browser kept: the drawer's size for the session, and whether it is docked. Read once on the client; the
 * hydrating render draws nothing (`Assistant` waits for the availability check), so this cannot differ from the server.
 */
function kept(): { size: "compact" | "expanded"; dock: boolean; open: boolean } {
  if (typeof window === "undefined") return { size: "compact", dock: false, open: false };
  let size: "compact" | "expanded" = "compact";
  let saved: string | null = null;
  try {
    if (sessionStorage.getItem(SIZE_STORE) === "expanded") size = "expanded";
  } catch {
    /* the small size */
  }
  try {
    saved = localStorage.getItem(DOCK_STORE);
  } catch {
    /* floating */
  }
  const dock = saved === "open" || saved === "closed";
  const open = saved === "open" && !onAskPage(window.location.pathname) && window.matchMedia(DOCK_MEDIA).matches;
  return { size, dock, open };
}

/** The Ask button at the bottom right, and the drawer it opens. Nothing on the full page (/ask). */
export function Assistant() {
  const pathname = usePathname() || "/";
  const onAsk = onAskPage(pathname);
  const chat = useAssistant();
  const [init] = useState(kept);
  const [open, setOpen] = useState(init.open);
  const [mounted, setMounted] = useState(false);
  const [size, setSize] = useState<"compact" | "expanded">(init.size);
  const [dock, setDock] = useState(init.dock);
  const wide = useWide();
  const docked = dock && wide && !onAsk;
  const launcher = useRef<HTMLButtonElement>(null);
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    try {
      sessionStorage.setItem(SIZE_STORE, size);
    } catch {
      /* held for this page only */
    }
  }, [size]);

  useEffect(() => {
    try {
      if (dock) localStorage.setItem(DOCK_STORE, open ? "open" : "closed");
      else localStorage.removeItem(DOCK_STORE);
    } catch {
      /* held for this page only */
    }
  }, [dock, open]);

  const shifted = docked && open;
  useEffect(() => {
    const root = document.documentElement;
    if (shifted) root.setAttribute("data-ask-dock", "1");
    else root.removeAttribute("data-ask-dock");
    return () => root.removeAttribute("data-ask-dock");
  }, [shifted]);

  const toggleDock = useCallback(() => {
    setDock((d) => !d);
    setOpen(true);
  }, []);

  // Moving to another page (a card's "Go to page", the nav) shows that page: the large drawer steps back to the small
  // size and a narrow window closes it; the dock stays. Arriving on the full page closes the floating drawer.
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    if (onAsk) {
      if (!dock) setOpen(false);
    } else if (!docked) {
      if (typeof window !== "undefined" && window.innerWidth < 640) setOpen(false);
      else if (size === "expanded") setSize("compact");
    }
  }

  const close = useCallback(() => {
    setOpen(false);
    launcher.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"]:not([data-assistant]), [role="menu"]')) return;
      if (docked && !(document.activeElement instanceof Element && document.activeElement.closest('[data-assistant="panel"]'))) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, docked, close]);

  useEffect(() => {
    if (!open || docked) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Element) || !t.isConnected) return;
      if (t.closest(KEEPS_OPEN)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, docked]);

  if (onAsk || !chat.availability.checked) return null;
  return (
    <>
      {mounted && <AssistantPanel chat={chat} open={open} onClose={close} size={size} onResize={setSize} docked={docked} canDock={wide} onDock={toggleDock} />}
      {!shifted && (
        <button
          ref={launcher}
          type="button"
          data-assistant="launcher"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={open ? "Fold the assistant away" : "Ask the assistant"}
          title={open ? "Fold the assistant away" : "Ask the assistant"}
          className="focusable fixed right-5 bottom-5 z-50 flex h-12 items-center gap-2 rounded-full border border-ink bg-ink pr-4 pl-3 text-[12.5px] font-semibold text-on-ink transition-[transform,filter] elev-3 hover:-translate-y-0.5 hover:brightness-110"
        >
          {open ? (
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 9l6 6 6-6" />
            </svg>
          ) : (
            <span className="ask-mark -ml-0.5 grid size-7 place-items-center rounded-full">
              <SparkIcon size={14} />
            </span>
          )}
          Ask
          {chat.busy && !open && <span className="af-pulse absolute -top-0.5 -right-0.5 size-3 rounded-full ring-2 ring-[var(--t-canvas)]" style={{ background: ASK.cat(1) }} aria-hidden />}
        </button>
      )}
    </>
  );
}

function AssistantPanel({
  chat,
  open,
  onClose,
  size,
  onResize,
  docked,
  canDock,
  onDock,
}: {
  chat: AssistantChat;
  open: boolean;
  onClose: () => void;
  size: "compact" | "expanded";
  onResize: (s: "compact" | "expanded") => void;
  docked: boolean;
  canDock: boolean;
  onDock: () => void;
}) {
  const pathname = usePathname() || "/";
  const page = pageFor(pathname);
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const { session: me } = useSession();
  const expanded = size === "expanded" && !docked;
  const { turns, busy, cannot } = chat;

  useEffect(() => {
    if (open) setTimeout(() => input.current?.focus(), 50);
  }, [open]);

  const send = (text: string) => {
    if (busy || cannot || !text.trim()) return;
    chat.ask(text);
    setDraft("");
  };

  const first = me?.name?.split(/\s+/)[0];

  return (
    <section
      aria-label="Assistant"
      data-assistant="panel"
      data-size={docked ? "docked" : size}
      inert={!open}
      style={docked ? { width: DOCK_WIDTH, background: WELL } : ({ background: WELL } as CSSProperties)}
      className={
        docked
          ? `fixed top-12 right-0 bottom-0 z-40 flex flex-col overflow-hidden border-l border-line-strong elev-2 transition-[opacity,transform] duration-200 ease-out ${
              open ? "visible translate-x-0 opacity-100" : "pointer-events-none invisible translate-x-6 opacity-0"
            }`
          : `fixed right-5 bottom-20 z-40 flex origin-bottom-right flex-col overflow-hidden rounded-xl border border-line-strong elev-3 transition-[opacity,transform,width,height] duration-200 ease-out max-sm:right-3 max-sm:h-[calc(100dvh-8.5rem)] max-sm:w-[calc(100vw-1.5rem)] ${
              expanded ? "h-[calc(100dvh-9rem)] w-[min(860px,calc(100vw-2.5rem))]" : "h-[min(700px,calc(100dvh-9rem))] w-[440px]"
            } ${open ? "visible translate-y-0 scale-100 opacity-100" : "pointer-events-none invisible translate-y-2 scale-[0.96] opacity-0"}`
      }
    >
      <header className="relative flex h-14 shrink-0 items-center gap-1.5 border-b pr-2.5 pl-3.5" style={{ background: ASK.surface, borderColor: ASK.line }}>
        <span className="absolute inset-x-0 top-0 h-[3px]" style={{ background: STRIPE }} aria-hidden />
        <span className="ask-mark mr-1 grid size-8 shrink-0 place-items-center rounded-lg">
          <SparkIcon size={15} />
        </span>
        <span className="flex min-w-0 grow flex-col leading-tight">
          <span className="text-[13.5px] font-semibold tracking-[-0.01em]">Assistant</span>
          <span className="truncate text-[11px] text-faint max-[400px]:hidden">on {page.info.title}</span>
        </span>
        <IconButton size="sm" label="New conversation" disabled={!turns.length} onClick={chat.reset}>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />
          </svg>
        </IconButton>
        {!docked && (
          <IconButton size="sm" label={expanded ? "Make the panel smaller" : "Make the panel larger"} className="max-sm:hidden" onClick={() => onResize(expanded ? "compact" : "expanded")}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {expanded ? <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" /> : <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />}
            </svg>
          </IconButton>
        )}
        {canDock && (
          <Button size="sm" variant="solid" tone="neutral" onClick={onDock}>
            {docked ? "Undock" : "Embed"}
          </Button>
        )}
        <Link
          href="/ask"
          title="Open the full page"
          aria-label="Open the assistant on a full page"
          className="focusable inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-sm border border-transparent bg-raise px-2.5 text-[12px] font-medium whitespace-nowrap text-fg transition-[filter] duration-100 select-none hover:brightness-[1.08] active:brightness-95"
        >
          Full page
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M7 17L17 7M9 7h8v8" />
          </svg>
        </Link>
        <Button size="sm" variant="solid" tone="err" onClick={onClose}>
          Close
        </Button>
      </header>

      <div className="min-h-0 grow overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-4">
        <div className={`flex flex-col gap-4 ${expanded ? "mx-auto max-w-[780px]" : ""}`}>
          {cannot && (
            <p role="alert" className="rounded-lg px-3.5 py-2.5 text-[12px] leading-[1.55]" style={{ background: ASK.errBg, color: ASK.err, boxShadow: `inset 0 0 0 1px ${tint(ASK.err, 35)}` }}>
              {cannot}
            </p>
          )}
          {turns.length === 0 && !cannot && (
            <div className="af-fade-up flex flex-col gap-4 pt-1">
              <div className="flex flex-col gap-1">
                <h2 className="text-[17px] font-semibold tracking-[-0.015em]">{greeting(first)}</h2>
                <p className="text-[12.5px] leading-[1.55] text-dim">Answers come from this deployment&rsquo;s records.</p>
              </div>
              <Suggestions items={page.info.suggested} onSend={send} />
              <TopicGrid onAsk={send} disabled={busy} perTopic={2} skip={page.info.suggested} />
            </div>
          )}
          <AssistantThread chat={chat} size={expanded ? "large" : "compact"} />
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
        className="shrink-0 border-t p-3"
        style={{ background: ASK.surface, borderColor: ASK.line }}
      >
        <div className={`flex items-end gap-2 rounded-lg border bg-field p-1.5 pl-3 transition-[border-color,box-shadow] focus-within:border-line-strong ${expanded ? "mx-auto max-w-[780px]" : ""}`} style={{ borderColor: ASK.line }}>
          <textarea
            ref={input}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(draft);
              }
            }}
            rows={2}
            disabled={Boolean(cannot)}
            aria-label="Question to the assistant"
            placeholder={cannot ? "The assistant cannot answer: see above" : `Ask about ${page.info.title.toLowerCase()}…`}
            className="min-h-[40px] grow resize-none bg-transparent py-1.5 text-[13px] leading-[1.5] text-fg outline-none placeholder:text-ghost disabled:cursor-not-allowed"
          />
          <SendButton busy={busy} disabled={Boolean(cannot) || !draft.trim()} />
        </div>
      </form>
    </section>
  );
}

/** The page's suggested questions, each tinted with one of the categorical colours. */
function Suggestions({ items, onSend }: { items: string[]; onSend: (t: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5" data-suggestions>
      {items.map((s, k) => {
        const c = ASK.cat(k + 1);
        return (
          <button
            key={s}
            type="button"
            onClick={() => onSend(s)}
            className="focusable group flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-[12.5px] leading-[1.4] font-medium text-fg transition-[filter,transform] duration-100 hover:brightness-[0.97] active:scale-[0.99]"
            style={{ background: tint(c, 10), boxShadow: `inset 0 0 0 1px ${tint(c, 30)}` }}
          >
            <span className="size-2 shrink-0 rounded-full" style={{ background: c }} aria-hidden />
            <span className="min-w-0 grow break-words">{s}</span>
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke={c} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 transition-transform duration-100 group-hover:translate-x-0.5" aria-hidden>
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
        );
      })}
    </div>
  );
}

function SendButton({ busy, disabled }: { busy: boolean; disabled: boolean }) {
  return (
    <button
      type="submit"
      aria-label="Send"
      title="Send (Enter)"
      disabled={busy || disabled}
      aria-busy={busy || undefined}
      className="focusable grid size-9 shrink-0 cursor-pointer place-items-center rounded-md bg-ink text-on-ink transition-[filter,opacity] duration-100 hover:brightness-[1.08] active:brightness-95 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {busy ? (
        <span className="af-spin inline-block size-4 rounded-full border-2 border-on-ink/30 border-t-on-ink" aria-hidden />
      ) : (
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 19V5M5 12l7-7 7 7" />
        </svg>
      )}
    </button>
  );
}
