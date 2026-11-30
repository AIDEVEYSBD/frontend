"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Layout effect in the browser, no-op during SSR. */
const useBrowserLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Reveals content once as it enters the viewport. Deliberately small —
 * 10px and 260ms. The purpose is to give scrolling a sense of the page
 * assembling, not to make the reader wait for content they can see.
 * Never replays: re-animating on scroll-back is a gimmick.
 */
export function Reveal({
  children,
  delay = 0,
  className = "",
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /**
   * Starts visible. The hidden state is applied in a layout effect —
   * before paint, so there is no flash — and only once we know scripting
   * and IntersectionObserver are both available. If either is missing,
   * or motion is reduced, the content simply stays visible rather than
   * being stranded at opacity 0.
   */
  const [armed, setArmed] = useState(false);
  const [shown, setShown] = useState(true);

  useBrowserLayoutEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion() || typeof IntersectionObserver === "undefined") return;

    setArmed(true);
    setShown(false);

    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true);
          return;
        }
        /**
         * Reverses on the way back up: an element that has left below the
         * viewport resets so it plays again on re-entry. Elements that
         * leave upward are left alone — fading content as it scrolls off
         * the top reads as a glitch, not an effect.
         */
        if (entry.boundingClientRect.top > 0) setShown(false);
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.05 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={className}
      style={
        armed
          ? {
              opacity: shown ? 1 : 0,
              transform: shown ? "none" : "translateY(10px)",
              transition: `opacity 260ms var(--ease-out) ${delay}ms, transform 260ms var(--ease-out) ${delay}ms`,
              willChange: shown ? "auto" : "opacity, transform",
            }
          : undefined
      }
    >
      {children}
    </div>
  );
}

/**
 * Bounded demonstration of the reveal, with its own scroll container.
 *
 * The reveal is a deliberate, local device — a newly streaming list, a
 * panel of results arriving — not a page-wide treatment. Applying it to
 * every section makes a reader wait on content that is already there,
 * which is why it lives in a card here rather than on the document.
 */
export function RevealShowcase({
  items,
}: {
  items: { title: string; meta: string }[];
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState<Set<number>>(new Set());
  const [armed, setArmed] = useState(false);

  useBrowserLayoutEffect(() => {
    const root = scroller.current;
    if (!root || reducedMotion() || typeof IntersectionObserver === "undefined") return;

    setArmed(true);
    const io = new IntersectionObserver(
      (entries) => {
        setVisible((prev) => {
          const next = new Set(prev);
          for (const e of entries) {
            const i = Number((e.target as HTMLElement).dataset.i);
            if (e.isIntersecting) next.add(i);
            // Reverse: reset only what left below, so scrolling back replays it.
            else if (e.boundingClientRect.top > 0) next.delete(i);
          }
          return next;
        });
      },
      { root, rootMargin: "0px 0px -18% 0px", threshold: 0.15 },
    );

    root.querySelectorAll("[data-i]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface elev-1">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <span className="text-[12.5px] font-medium">Scroll inside this card</span>
        <span className="text-[11px] text-faint">reveals, and reverses on the way back</span>
      </div>

      <div ref={scroller} className="h-[300px] overflow-y-auto">
        <div className="flex flex-col divide-y divide-line">
          {items.map((it, i) => {
            const shown = !armed || visible.has(i);
            return (
              <div
                key={it.title}
                data-i={i}
                className="flex items-center gap-3 px-4 py-4"
                style={{
                  opacity: shown ? 1 : 0,
                  transform: shown ? "none" : "translateY(10px)",
                  transition:
                    "opacity 260ms var(--ease-out), transform 260ms var(--ease-out)",
                }}
              >
                <span className="tnum w-6 shrink-0 font-mono text-[11px] text-ghost">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <div className="flex min-w-0 grow flex-col">
                  <span className="truncate text-[13px] font-medium">{it.title}</span>
                  <span className="truncate text-[11.5px] text-faint">{it.meta}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * Scroll container with a hairline progress rail. The rail is the one
 * piece of persistent chrome that responds to scroll — on a long
 * specification it answers "how much is left" without a scrollbar.
 */
export function ScrollArea({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const max = el.scrollHeight - el.clientHeight;
        setProgress(max > 0 ? Math.min(1, el.scrollTop / max) : 0);
      });
    };

    el.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div className="relative h-full min-h-0">
      <div className="absolute inset-x-0 top-0 z-10 h-px bg-line">
        <div
          className="h-full origin-left bg-fg"
          style={{ transform: `scaleX(${progress})`, transition: "transform 90ms linear" }}
        />
      </div>
      <div ref={ref} className={`h-full overflow-y-auto ${className}`}>
        {children}
      </div>
    </div>
  );
}

/**
 * Keeps the page where it is when a click changes only the query. Next
 * scrolls a changed page's top into view on every navigation, and a page
 * that records a selection in its address (`router.push("?change=…")`)
 * would jump to the top under the person's click. After such a change
 * the scroll container gets back the place it had.
 *
 * Not held, so the page starts at its top as before:
 * - a followed link (Go to page, Open page, a plain link: the new address is
 *   the one the clicked link named), where the person asked for the page;
 * - a click on the page whose element the change removed: the page swapped
 *   what was clicked for another view of it (a list for one record);
 * - an address with a #fragment, which Next scrolls to;
 * - a change of page.
 * A click in a modal or a Select's list (both drawn outside `<main>`) is held.
 * The shell mounts this after `<main>`, so its layout effect runs after Next's
 * scroll.
 */
export function HoldScroll({ target }: { target: RefObject<HTMLElement | null> }) {
  // useSearchParams needs a Suspense boundary to keep the pages statically rendered; this draws nothing.
  return (
    <Suspense fallback={null}>
      <Hold target={target} />
    </Suspense>
  );
}

/** How long after a click a change of address still counts as that click's doing. */
const CLICK_WINDOW_MS = 10_000;

/** An address as path and normalised query, so a link's href and the router's address compare. */
function addressOf(pathname: string, search: string): string {
  const q = new URLSearchParams(search).toString();
  return q ? `${pathname}?${q}` : pathname;
}

function Hold({ target }: { target: RefObject<HTMLElement | null> }) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  // The place before the navigation: scroll events arrive after the layout effect, so this is not yet Next's.
  const place = useRef(0);
  // The last click: the address its link names (null off a link), and the element, when it was on the page.
  const lastClick = useRef<{ href: string | null; onPage: Element | null; at: number }>({ href: null, onPage: null, at: 0 });
  const seen = useRef({ pathname, query });

  useEffect(() => {
    const el = target.current;
    if (!el) return;
    place.current = el.scrollTop;
    const onScroll = () => {
      place.current = el.scrollTop;
    };
    // Capture: heard before any handler can stop it.
    const onClick = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      let href: string | null = null;
      if (a instanceof HTMLAnchorElement) {
        try {
          const u = new URL(a.href, window.location.href);
          if (u.origin === window.location.origin) href = addressOf(u.pathname, u.search);
        } catch {
          /* not an address: not a link followed */
        }
      }
      // The control clicked, not the icon or text inside it, which a re-render may replace on its own.
      const hit = e.target instanceof Element ? (e.target.closest('a[href], button, [role="button"], [role="tab"], [role="row"], tr, label') ?? e.target) : null;
      const onPage = hit && el.contains(hit) ? hit : null;
      lastClick.current = { href, onPage, at: performance.now() };
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("click", onClick, true);
    return () => {
      el.removeEventListener("scroll", onScroll);
      document.removeEventListener("click", onClick, true);
    };
  }, [target]);

  useBrowserLayoutEffect(() => {
    const was = seen.current;
    seen.current = { pathname, query };
    if (was.pathname !== pathname || was.query === query) return;
    const el = target.current;
    if (!el) return;
    const c = lastClick.current;
    lastClick.current = { href: null, onPage: null, at: 0 };
    // A new address with a #fragment: Next brought that element into view on purpose.
    const loc = window.location;
    if (loc.hash && addressOf(loc.pathname, loc.search) === addressOf(pathname, query)) return;
    if (performance.now() - c.at < CLICK_WINDOW_MS) {
      if (c.href === addressOf(pathname, query)) return;
      if (c.onPage && !c.onPage.isConnected) return;
    }
    if (el.scrollTop !== place.current) el.scrollTo({ top: place.current });
  }, [pathname, query, target]);

  return null;
}
