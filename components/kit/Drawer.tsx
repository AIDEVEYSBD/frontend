"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { prefersReducedMotion, useEscape, useFocusTrap, useScrollLock, useViewport } from "./hooks";
import { Layer } from "./Layer";

const OUT_MS = 180;

export function useDrawer<T>() {
  const [item, setItem] = useState<T | null>(null);
  const [closing, setClosing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const open = useCallback((x: T) => {
    if (timer.current) clearTimeout(timer.current);
    setClosing(false);
    setItem(x);
  }, []);
  const close = useCallback(() => {
    setClosing((was) => {
      if (was) return was;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => { setItem(null); setClosing(false); }, prefersReducedMotion() ? 0 : OUT_MS);
      return true;
    });
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return { item, closing, open, close };
}

const Dock = createContext(false);

/**
 * Shows a drawer inside the page instead of over it: beside a list it belongs to, with the list still
 * usable. No scrim, focus trap or scroll lock; its close button and Escape still close it. Drawers opened
 * from inside a docked one are ordinary drawers again.
 */
export function DrawerDock({ children }: { children: ReactNode }) {
  return <Dock.Provider value={true}>{children}</Dock.Provider>;
}

export function Drawer({ onClose, closing, labelledBy, children, width = 620 }: {
  onClose: () => void; closing: boolean; labelledBy: string; children: ReactNode; width?: number;
}) {
  const docked = useContext(Dock);
  const { narrow } = useViewport();
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  useEscape(!closing, onClose);
  useFocusTrap(panel, !docked);
  useScrollLock(!docked);
  const ease = "180ms cubic-bezier(.4,0,.2,1) both";
  if (docked) {
    return (
      <section aria-labelledby={labelledBy} data-docked="" style={{ flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column" }}>
        <Dock.Provider value={false}>{children}</Dock.Provider>
      </section>
    );
  }
  return (
    <Layer>
      <div onClick={(e) => outside(e, onClose)} aria-hidden="true" data-drawer-scrim="" style={{
        position: "fixed", inset: 0, zIndex: 40, background: "var(--ar-scrim-drawer)",
        animation: `${closing ? "ar-scrim-out" : "ar-scrim-in"} ${ease}`,
      }} />
      <div ref={setPanel} role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1} data-ar-focus-self="" style={{
        position: "fixed", top: 0, right: 0, bottom: 0, zIndex: 41, width: narrow ? "100%" : width, maxWidth: "100vw",
        display: "flex", flexDirection: "column", background: "var(--ar-surface)", borderLeft: "1px solid var(--ar-line)",
        boxShadow: "var(--ar-shadow-drawer)", animation: `${closing ? "ar-dw-out" : "ar-dw-in"} ${ease}`,
      }}>
        {children}
      </div>
    </Layer>
  );
}

function outside(e: React.MouseEvent<HTMLDivElement>, onClose: () => void) {
  const scrim = e.currentTarget;
  const under = typeof document !== "undefined" && typeof document.elementsFromPoint === "function"
    ? document.elementsFromPoint(e.clientX, e.clientY) : [];
  for (const el of under) {
    if (el === scrim || scrim.contains(el)) continue;
    const item = el.closest("[data-drawer-switch]");
    if (item instanceof HTMLElement) {
      item.click();
      return;
    }
    break;
  }
  onClose();
}

export function useUrlDrawer(current: string | null, write: (key: string | null) => void) {
  const [closing, setClosing] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const now = useRef(current);
  useEffect(() => { now.current = current; });
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // A new address forgets the one that was dismissed.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (current !== dismissed) setDismissed(null); }, [current, dismissed]);
  const open = useCallback((key: string) => {
    if (timer.current) clearTimeout(timer.current);
    setClosing(false);
    setDismissed(null);
    write(key);
  }, [write]);
  const close = useCallback(() => {
    setClosing((was) => {
      if (was) return was;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        setDismissed(now.current);
        setClosing(false);
        write(null);
      }, prefersReducedMotion() ? 0 : OUT_MS);
      return true;
    });
  }, [write]);
  return { key: current && current !== dismissed ? current : null, closing, open, close };
}

export function DrawerHead({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ flex: "none", borderBottom: "1px solid var(--ar-line)", padding: "16px 24px 0", ...style }}>{children}</div>;
}

export type DrawerTab<T extends string> = { id: T; label: string };

export function DrawerTabs<T extends string>({ label, tabs, value, onChange, idBase }: {
  label: string; tabs: DrawerTab<T>[]; value: T; onChange: (t: T) => void; idBase: string;
}) {
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const n = tabs.length;
    const to = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    onChange(tabs[to].id);
    document.getElementById(`${idBase}-tab-${tabs[to].id}`)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="ar-noscroll" style={{ display: "flex", gap: 2, overflowX: "auto" }}>
      {tabs.map((t, i) => (
        <button key={t.id} id={`${idBase}-tab-${t.id}`} type="button" role="tab" aria-selected={t.id === value}
          aria-controls={`${idBase}-panel`} tabIndex={t.id === value ? 0 : -1} className="ar-tab"
          onClick={() => onChange(t.id)} onKeyDown={(e) => onKey(e, i)} style={{ padding: "8px 10px" }}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function DrawerPanel({ idBase, tab, children }: { idBase: string; tab: string; children: ReactNode }) {
  return (
    <div id={`${idBase}-panel`} role="tabpanel" aria-labelledby={`${idBase}-tab-${tab}`} tabIndex={0} style={{
      flex: 1, minHeight: 0, overflowY: "auto", padding: "22px 24px 56px", display: "flex", flexDirection: "column", gap: 22,
    }}>
      {children}
    </div>
  );
}
