"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

export const LayerContext = createContext<HTMLElement | null>(null);

/** Marks an element that layers (drawers, dialogs, toasts, tips) render into while it is full screen. */
export const LAYER_HOST = "data-layer-host";

const noSubscribe = () => () => {};
const onFullChange = (cb: () => void) => {
  document.addEventListener("fullscreenchange", cb);
  document.addEventListener("webkitfullscreenchange", cb);
  return () => { document.removeEventListener("fullscreenchange", cb); document.removeEventListener("webkitfullscreenchange", cb); };
};
const fullHost = (): HTMLElement | null => {
  const el = document.fullscreenElement ?? (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement ?? null;
  return el instanceof HTMLElement && el.hasAttribute(LAYER_HOST) ? el : null;
};

type Movable = Element & { moveBefore?: (node: Node, child: Node | null) => void };

/**
 * Moves a layer's own element to another parent without React mounting it again, so what is open keeps its
 * state, tab, scroll and focus. Where the browser cannot move an element as it is, scroll and focus are put
 * back by hand and the opening animation is not played a second time.
 */
function moveTo(el: HTMLElement, to: HTMLElement) {
  const m = to as Movable;
  if (m.moveBefore) {
    try { m.moveBefore(el, null); return; } catch { /* falls through to a plain move */ }
  }
  const scrolled = [el, ...el.querySelectorAll<HTMLElement>("*")].filter((x) => x.scrollTop || x.scrollLeft).map((x) => [x, x.scrollTop, x.scrollLeft] as const);
  const at = document.activeElement;
  const focused = at instanceof HTMLElement && el.contains(at) ? at : null;
  to.appendChild(el);
  for (const [x, top, left] of scrolled) { x.scrollTop = top; x.scrollLeft = left; }
  focused?.focus({ preventScroll: true });
  if (typeof el.getAnimations === "function") for (const a of el.getAnimations({ subtree: true })) a.finish();
}

export function Layer({ children }: { children: React.ReactNode }) {
  const root = useContext(LayerContext);
  const client = useSyncExternalStore(noSubscribe, () => true, () => false);
  // The browser shows only the full-screen element: a layer meant for the page goes inside it meanwhile.
  const full = useSyncExternalStore(onFullChange, fullHost, () => null);
  // One element per layer for its whole life: going in or out of full screen moves it instead of remounting.
  const [own] = useState(() => {
    if (typeof document === "undefined") return null;
    const el = document.createElement("div");
    el.setAttribute("data-layer", "");
    el.style.display = "contents";
    return el;
  });
  const target = client ? (() => { const host = root ?? document.body; return full && !full.contains(host) ? full : host; })() : null;
  // Placed before its content mounts, so what focuses or measures itself on mount is already in the page.
  if (own && target && !own.isConnected) target.appendChild(own);
  useLayoutEffect(() => {
    if (!own || !target || own.parentNode === target) return;
    if (own.isConnected) moveTo(own, target);
    else target.appendChild(own);
  }, [own, target]);
  // Removed only on a real unmount: a deferred check skips the synchronous unmount/remount React's
  // StrictMode runs in development (the node is repopulated by then), so what is open is never detached
  // mid-life — a detached node would let anything inside it measure or focus itself against nothing.
  useEffect(() => () => {
    const el = own;
    if (el) queueMicrotask(() => { if (!el.hasChildNodes()) el.remove(); });
  }, [own]);
  if (!own || !target) return null;
  return createPortal(children, own);
}
