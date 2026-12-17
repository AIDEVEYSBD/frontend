"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

export type Viewport = { vw: number; vh: number; narrow: boolean; mid: boolean };

export function useViewport(): Viewport {
  const [v, setV] = useState<Viewport>({ vw: 1280, vh: 800, narrow: false, mid: false });
  useEffect(() => {
    const read = () => {
      const vw = window.innerWidth, vh = window.innerHeight;
      setV((cur) => (cur.vw === vw && cur.vh === vh ? cur : { vw, vh, narrow: vw < 768, mid: vw < 1200 }));
    };
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, []);
  return v;
}

export function useNow(live: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // The clock is read again whenever it starts or stops ticking.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNow(Date.now());
    if (!live) return;
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [live, ms]);
  return now;
}

export function useLatch(cond: boolean): boolean {
  const [set, setSet] = useState(false);
  // Latches once the condition has been seen true; it never resets.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (cond) setSet(true); }, [cond]);
  return set;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function rowsFit(vh: number, rowH: number, reserve: number): number {
  return Math.max(6, Math.floor((vh - reserve) / rowH));
}

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY;
    if ((y === "auto" || y === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

export function useFillHeight(el: HTMLElement | null, on: boolean, min = 360, gap = 24): number | null {
  const [h, setH] = useState<number | null>(null);
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the height is measured from the page, so it is set here
    if (!on || !el) { setH(null); return; }
    const measure = () => {
      const box = scrollParent(el);
      const top = el.getBoundingClientRect().top;
      const avail = box
        ? box.clientHeight - (top - box.getBoundingClientRect().top + box.scrollTop)
        : window.innerHeight - (top + window.scrollY);
      setH(Math.max(min, Math.floor(avail - gap)));
    };
    measure();
    window.addEventListener("resize", measure);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    const above = el.parentElement;
    if (ro && above) ro.observe(above);
    return () => { window.removeEventListener("resize", measure); ro?.disconnect(); };
  }, [el, on, min, gap]);
  return h;
}

let locks = 0;
let saved: { overflow: string; gutter: string } | null = null;

export function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    if (locks++ === 0) {
      saved = { overflow: root.style.overflow, gutter: root.style.scrollbarGutter };
      if (root.scrollHeight > root.clientHeight) root.style.scrollbarGutter = "stable";
      root.style.overflow = "hidden";
    }
    return () => {
      if (--locks === 0 && saved) {
        root.style.overflow = saved.overflow;
        root.style.scrollbarGutter = saved.gutter;
        saved = null;
      }
    };
  }, [active]);
}

type Entry = { id: number; close: () => void };
const stack: Entry[] = [];
const under: Entry[] = [];
let nextId = 1;
let listening = false;

function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape" || !stack.length) return;
  const top = stack[stack.length - 1];
  e.preventDefault();
  e.stopPropagation();
  top.close();
}

// What sits under every other layer (full screen) gets Escape last: after every open layer, and after a
// field or list that answers Escape itself (it calls preventDefault or stops the key).
function onKeyLast(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.defaultPrevented || stack.length || !under.length) return;
  e.preventDefault();
  under[under.length - 1].close();
}

/**
 * Escape closes the topmost open layer first. `last` is for what holds the other layers (full screen):
 * it closes only when nothing above it, and nothing focused, has taken the key.
 */
export function useEscape(active: boolean, close: () => void, { last = false }: { last?: boolean } = {}) {
  const ref = useRef(close);
  useEffect(() => { ref.current = close; });
  useEffect(() => {
    if (!active) return;
    const entry: Entry = { id: nextId++, close: () => ref.current() };
    const list = last ? under : stack;
    list.push(entry);
    if (!listening) {
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("keydown", onKeyLast);
      listening = true;
    }
    return () => {
      const i = list.indexOf(entry);
      if (i >= 0) list.splice(i, 1);
    };
  }, [active, last]);
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function useFocusTrap(el: HTMLElement | null, active: boolean) {
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!active) return;
    const at = document.activeElement;
    opener.current = at instanceof HTMLElement && at !== document.body ? at : null;
    return () => {
      const back = opener.current;
      opener.current = null;
      if (back && back.isConnected) back.focus({ preventScroll: true });
    };
  }, [active]);
  useEffect(() => {
    if (!active || !el) return;
    traps.push(el);
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    const onTab = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !isTopTrap(el)) return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length > 0 || x === document.activeElement);
      if (!items.length) { e.preventDefault(); el.focus({ preventScroll: true }); return; }
      const first = items[0], last = items[items.length - 1];
      const at = document.activeElement;
      if (!el.contains(at)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (e.shiftKey && (at === first || at === el)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    };
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target;
      if (t instanceof Node && el.isConnected && !el.contains(t) && isTopTrap(el)) el.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", onTab);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      const i = traps.lastIndexOf(el);
      if (i >= 0) traps.splice(i, 1);
      document.removeEventListener("keydown", onTab);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [el, active]);
}

const traps: HTMLElement[] = [];
const isTopTrap = (el: HTMLElement) => traps[traps.length - 1] === el;

export function useThrottled<T>(value: T, key: string, ms = 1000, now = false): T {
  const [shown, setShown] = useState<{ value: T; key: string }>({ value, key });
  const last = useRef(0);
  const latest = useRef(value);
  useEffect(() => { latest.current = value; });
  useEffect(() => {
    if (now || key === shown.key) return;
    const wait = Math.max(0, ms - (Date.now() - last.current));
    const t = setTimeout(() => { last.current = Date.now(); setShown({ value: latest.current, key }); }, wait);
    return () => clearTimeout(t);
  }, [key, ms, now, shown.key]);
  return now || key === shown.key ? value : shown.value;
}
