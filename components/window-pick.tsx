"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "./overlays";

/**
 * The time window a figure is cut over. One picker for the whole console:
 * a page carries a global window, and any card may override it; a card on
 * the page window shows the choice in the quiet style so an override is
 * visible at a glance. The page window may also be a custom range of whole
 * local days; a card override is always a preset.
 */

export type Win = "24h" | "7d" | "30d" | "90d" | "all";

/** A custom range: whole local calendar days, both ends included, as YYYY-MM-DD. */
export type Range = { from: string; to: string };

/** The page window: a preset, or a custom range. */
export type PageWin = Win | Range;

export const WINDOWS: { id: Win; label: string; ms: number }[] = [
  { id: "24h", label: "24h", ms: 86_400_000 },
  { id: "7d", label: "7d", ms: 7 * 86_400_000 },
  { id: "30d", label: "30d", ms: 30 * 86_400_000 },
  { id: "90d", label: "90d", ms: 90 * 86_400_000 },
  { id: "all", label: "All", ms: Infinity },
];

const DAY = 86_400_000;

export const winMs = (w: Win) => WINDOWS.find((x) => x.id === w)!.ms;
export const isRange = (w: PageWin): w is Range => typeof w === "object" && w !== null;
/** A tile's chip cycles the presets; a tile following a custom range starts again at the first preset. */
export const nextWin = (w: PageWin): Win => (isRange(w) ? WINDOWS[0].id : WINDOWS[(WINDOWS.findIndex((x) => x.id === w) + 1) % WINDOWS.length].id);

/* ── local calendar days: never toISOString (that is the UTC day) ── */

const pad = (n: number) => String(n).padStart(2, "0");

/** The local calendar day of an instant, as YYYY-MM-DD. */
export const localDay = (t: number | Date) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** 00:00 local on a YYYY-MM-DD day; null for anything that is not a real date. */
function parseDay(s: unknown): Date | null {
  if (typeof s !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return localDay(d) === s ? d : null;
}

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** First instant of the range: 00:00 local on the start day. */
export const rangeStart = (r: Range) => parseDay(r.from)!.getTime();
/** Last instant of the range: the end of the end day, local. */
export const rangeEnd = (r: Range) => addDays(parseDay(r.to)!, 1).getTime() - 1;
/** How many calendar days the range covers: 12 Nov – 30 Nov is 19. */
export const rangeDays = (r: Range) => Math.round((rangeEnd(r) + 1 - rangeStart(r)) / DAY);
/** The range's local days, first to last, as YYYY-MM-DD. */
export const rangeDayKeys = (r: Range): string[] => {
  const start = parseDay(r.from)!;
  return Array.from({ length: rangeDays(r) }, (_, i) => localDay(addDays(start, i)));
};

/**
 * Whether an instant falls in the window. A preset runs back from `now` with no upper bound, exactly as the pages
 * always cut it (`t >= now − ms`); a range runs from 00:00 on its start day to the end of its end day.
 */
export function inWindow(t: number, w: PageWin, now: number): boolean {
  if (isRange(w)) return t >= rangeStart(w) && t <= rangeEnd(w);
  return t >= now - winMs(w);
}

/** The days a window spans, for scaling a per-period budget. "all" is Infinity: each page measures its own record. */
export const winDays = (w: PageWin): number => (isRange(w) ? rangeDays(w) : winMs(w) / DAY);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (s: string, year: boolean) => {
  const d = parseDay(s)!;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year ? ` ${d.getFullYear()}` : ""}`;
};

/**
 * How a window reads in a label: a preset as it always has ("7d", "all"), a range as "12 Nov – 30 Nov". `tight`, for
 * a tile chip or a narrow column, folds a range inside one month to "12–30 Nov" and closes up the rest ("1 Jan–2 Dec").
 */
export function winLabel(w: PageWin, tight = false): string {
  if (!isRange(w)) return w;
  const year = w.from.slice(0, 4) !== w.to.slice(0, 4) || Number(w.from.slice(0, 4)) !== new Date().getFullYear();
  if (w.from === w.to) return dayLabel(w.from, year);
  if (tight && w.from.slice(0, 7) === w.to.slice(0, 7)) return `${parseDay(w.from)!.getDate()}–${dayLabel(w.to, year)}`;
  return tight ? `${dayLabel(w.from, year)}–${dayLabel(w.to, year)}` : `${dayLabel(w.from, year)} – ${dayLabel(w.to, year)}`;
}

/** Why a range cannot be applied, or null when it can. `today` is the local day, YYYY-MM-DD. */
export function rangeError(from: string, to: string, today: string): string | null {
  if (!parseDay(from) || !parseDay(to)) return "Choose a start and an end date.";
  if (from > today || to > today) return "Dates cannot be after today.";
  if (from > to) return "The start must be on or before the end.";
  return null;
}

/** Where the page window is kept: one choice for the whole console, for as long as this browser tab is open. */
const SESSION_KEY = "af.window";
const isWin = (v: unknown): v is Win => WINDOWS.some((w) => w.id === v);

/** A kept window: a preset as its bare id (as it always was), a range as JSON. Anything else reads as nothing. */
function readKept(raw: string | null): PageWin | null {
  if (isWin(raw)) return raw;
  if (!raw?.startsWith("{")) return null;
  try {
    const v = JSON.parse(raw) as { from?: unknown; to?: unknown };
    if (!parseDay(v.from) || !parseDay(v.to)) return null;
    const r = { from: v.from as string, to: v.to as string };
    return r.from <= r.to ? r : null;
  } catch {
    return null;
  }
}

/**
 * The page window, shared by every page that has one (Control, FinOps) and kept through the session: choosing 90d,
 * or a custom range, on one page shows it on the next and after a reload, until the tab is closed. The first render
 * uses the page's own default (the server has no session storage), and the kept choice follows straight after.
 */
export function useSessionWin(fallback: Win): [PageWin, (w: PageWin) => void] {
  const [win, setWin] = useState<PageWin>(fallback);
  useEffect(() => {
    try {
      const kept = readKept(sessionStorage.getItem(SESSION_KEY));
      if (kept) setWin(kept);
    } catch {
      /* storage blocked: the page default stands */
    }
  }, []);
  const choose = useCallback((w: PageWin) => {
    setWin(w);
    try {
      sessionStorage.setItem(SESSION_KEY, isRange(w) ? JSON.stringify({ from: w.from, to: w.to }) : w);
    } catch {
      /* storage blocked: the choice holds on this page only */
    }
  }, []);
  return [win, choose];
}

const seg = "focusable rounded-[3px] px-1.5 py-0.5 font-mono text-[10px] whitespace-nowrap transition-colors";

/**
 * The window picker. With `onRange` (the page window) it offers Custom beside the presets, which opens a dialog for
 * a start and an end date; a range in force shows in place of the word. Without it (a card), it offers presets only,
 * and a card following a page range shows that range in the quiet style.
 */
export function WindowPick({
  value,
  onChange,
  inherited,
  onRange,
}: {
  value: PageWin;
  onChange: (w: Win) => void;
  inherited?: boolean;
  onRange?: (r: Range) => void;
}) {
  const [open, setOpen] = useState(false);
  // Stable: the dialog refocuses its primary action whenever its close handler changes, and the pages re-render
  // on every refresh while it is open.
  const closeDialog = useCallback(() => setOpen(false), []);
  const range = isRange(value) ? value : null;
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
          className={`${seg} ${value === w.id ? (inherited ? "bg-raise text-fg" : "bg-ink text-on-ink") : "text-faint hover:text-fg"}`}
          title={inherited && value === w.id ? "Following the page window" : undefined}
        >
          {w.label}
        </button>
      ))}
      {onRange ? (
        <button
          type="button"
          role="radio"
          aria-checked={!!range}
          aria-haspopup="dialog"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(true);
          }}
          className={`${seg} ${range ? (inherited ? "bg-raise text-fg" : "bg-ink text-on-ink") : "text-faint hover:text-fg"}`}
          title={range ? "Change the custom range" : "Choose a start and an end date"}
        >
          {range ? winLabel(range) : "Custom"}
        </button>
      ) : (
        range && (
          <span className={`${seg} bg-raise text-fg`} title="Following the page window">
            {winLabel(range, true)}
          </span>
        )
      )}
      {open && onRange && (
        <RangeDialog
          current={value}
          onApply={(r) => {
            setOpen(false);
            onRange(r);
          }}
          onClose={closeDialog}
        />
      )}
    </span>
  );
}

/** The days a preset covers when the dialog opens on it, so the fields start on the window already in force. */
const PRESET_DAYS: Record<Win, number> = { "24h": 1, "7d": 7, "30d": 30, "90d": 90, all: 30 };

function RangeDialog({ current, onApply, onClose }: { current: PageWin; onApply: (r: Range) => void; onClose: () => void }) {
  const [today] = useState(() => localDay(Date.now()));
  const [from, setFrom] = useState(() => (isRange(current) ? current.from : localDay(addDays(parseDay(today)!, 1 - PRESET_DAYS[current]))));
  const [to, setTo] = useState(() => (isRange(current) ? current.to : today));
  const error = rangeError(from, to, today);

  // An invalid range is refused here: the dialog stays open with the reason under the fields.
  const apply = () => {
    if (!error) onApply({ from, to });
  };

  const field = (bad: boolean) =>
    `tnum h-9 w-full rounded-md border bg-field px-2.5 text-[13px] text-fg focus:outline-none focus-visible:ring-2 ${
      bad ? "border-err focus-visible:border-err focus-visible:ring-err/20" : "border-line-strong focus-visible:border-fg focus-visible:ring-fg/15"
    }`;
  const badFrom = !!error && (!parseDay(from) || from > today || from > to);
  const badTo = !!error && (!parseDay(to) || to > today || from > to);

  return createPortal(
    <span className="contents" onClick={(e) => e.stopPropagation()}>
      <Dialog modal title="Custom range" confirm="Apply" cancel="Cancel" onConfirm={apply} onClose={onClose}>
        <span className="mt-2 flex items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-[11.5px] font-medium text-mist">Start</span>
            <input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} aria-invalid={badFrom || undefined} className={field(badFrom)} />
          </label>
          <span className="pb-2 text-faint" aria-hidden>
            –
          </span>
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-[11.5px] font-medium text-mist">End</span>
            <input type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} aria-invalid={badTo || undefined} className={field(badTo)} />
          </label>
        </span>
        <span role={error ? "alert" : undefined} className={`mt-2 block text-[11.5px] ${error ? "text-err" : "text-faint"}`}>
          {error ?? "Whole days, local time, start and end included."}
        </span>
      </Dialog>
    </span>,
    document.body,
  );
}
