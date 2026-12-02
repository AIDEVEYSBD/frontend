"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * The time window a figure is cut over. One picker for the whole console:
 * a page carries a global window, and any card may override it; a card on
 * the page window shows the choice in the quiet style so an override is
 * visible at a glance.
 */

export type Win = "24h" | "7d" | "30d" | "90d" | "all";

export const WINDOWS: { id: Win; label: string; ms: number }[] = [
  { id: "24h", label: "24h", ms: 86_400_000 },
  { id: "7d", label: "7d", ms: 7 * 86_400_000 },
  { id: "30d", label: "30d", ms: 30 * 86_400_000 },
  { id: "90d", label: "90d", ms: 90 * 86_400_000 },
  { id: "all", label: "All", ms: Infinity },
];

export const winMs = (w: Win) => WINDOWS.find((x) => x.id === w)!.ms;
export const nextWin = (w: Win): Win => WINDOWS[(WINDOWS.findIndex((x) => x.id === w) + 1) % WINDOWS.length].id;

/** Where the page window is kept: one choice for the whole console, for as long as this browser tab is open. */
const SESSION_KEY = "af.window";
const isWin = (v: unknown): v is Win => WINDOWS.some((w) => w.id === v);

/**
 * The page window, shared by every page that has one (Control, FinOps) and kept through the session: choosing 90d on
 * one page shows 90d on the next and after a reload, until the tab is closed. The first render uses the page's own
 * default (the server has no session storage), and the kept choice follows straight after.
 */
export function useSessionWin(fallback: Win): [Win, (w: Win) => void] {
  const [win, setWin] = useState<Win>(fallback);
  useEffect(() => {
    try {
      const kept = sessionStorage.getItem(SESSION_KEY);
      if (isWin(kept)) setWin(kept);
    } catch {
      /* storage blocked: the page default stands */
    }
  }, []);
  const choose = useCallback((w: Win) => {
    setWin(w);
    try {
      sessionStorage.setItem(SESSION_KEY, w);
    } catch {
      /* storage blocked: the choice holds on this page only */
    }
  }, []);
  return [win, choose];
}

export function WindowPick({ value, onChange, inherited }: { value: Win; onChange: (w: Win) => void; inherited?: boolean }) {
  return (
    <span className="inline-flex items-center gap-px rounded-sm border border-line bg-canvas p-px" role="radiogroup" aria-label="Window">
      {WINDOWS.map((w) => (
        <button
          key={w.id}
          type="button"
          role="radio"
          aria-checked={value === w.id}
          onClick={(e) => {
            e.stopPropagation();
            onChange(w.id);
          }}
          className={`focusable rounded-[3px] px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
            value === w.id ? (inherited ? "bg-raise text-fg" : "bg-ink text-on-ink") : "text-faint hover:text-fg"
          }`}
          title={inherited && value === w.id ? "Following the page window" : undefined}
        >
          {w.label}
        </button>
      ))}
    </span>
  );
}
