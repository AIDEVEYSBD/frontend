"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { Dialog, DialogFoot, DialogHead } from "./Dialog";
import { Button, TextField } from "./primitives";

/** How many choices a picker shows in place before it offers the rest in a search dialog. */
export const INLINE_MAX = 5;

/** The keys shown in place: the recommended one, the picked one, then the first few in order. */
export function inlineKeys(keys: string[], picked: string | null, first: (string | null)[] = [], max = INLINE_MAX): string[] {
  if (keys.length <= max) return keys;
  const want = new Set<string>();
  for (const k of [...first, picked]) if (k && keys.includes(k) && want.size < max) want.add(k);
  for (const k of keys) { if (want.size >= max) break; want.add(k); }
  if (picked && keys.includes(picked) && !want.has(picked)) {
    const drop = [...want].reverse().find((k) => !first.includes(k));
    if (drop) want.delete(drop);
    want.add(picked);
  }
  return keys.filter((k) => want.has(k));
}

export function matches(query: string, ...texts: (string | null | undefined)[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = texts.filter(Boolean).join(" ").toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

/**
 * A modal with a search box over a long list. `children` renders the filtered list for the
 * current query; the list scrolls inside the dialog, which fits a phone screen.
 * Arrow down from the box moves into the list; Enter picks the first match.
 */
export function SearchDialog({ title, label, placeholder, count, onClose, onEnter, children, foot, note, width = 640 }: {
  title: string; label: string; placeholder: string; foot?: ReactNode;
  /** Shown in place of the list while it loads or when it cannot be shown. */
  note?: string | null;
  count: (query: string) => { shown: number; total: number };
  onClose: () => void; onEnter?: (query: string) => void;
  children: (query: string) => ReactNode; width?: number;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  // Focus the box after the dialog has noted what opened it, so closing returns focus there.
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  const { shown, total } = useMemo(() => count(query), [count, query]);
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      const first = list.current?.querySelector<HTMLElement>('[role="radio"][tabindex="0"], [role="radio"]:not([aria-disabled="true"]), [data-search-row]');
      if (first) { e.preventDefault(); first.focus(); }
    } else if (e.key === "Enter" && onEnter) {
      e.preventDefault();
      onEnter(query);
    }
  };
  return (
    <Dialog onClose={onClose} labelledBy={`${id}-title`} width={width}
      style={{ display: "flex", flexDirection: "column", overflowY: "hidden", maxHeight: "min(720px, calc(100vh - 32px))" }}>
      <DialogHead id={`${id}-title`} title={title} />
      <div style={{ padding: "12px 22px 0", display: "flex", flexDirection: "column", gap: 6 }}>
        <TextField type="search" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={keys} placeholder={placeholder}
          ref={box} aria-label={label} aria-controls={`${id}-list`} aria-describedby={`${id}-count`} autoComplete="off" spellCheck={false} />
        <span id={`${id}-count`} role="status" aria-live="polite" style={{ fontSize: 11.5, color: "var(--ar-text3)" }}>
          {note ? "" : query.trim() ? `${shown} of ${total} match` : `${total} in all`}
        </span>
      </div>
      <div ref={list} id={`${id}-list`} data-search-list="" style={{
        margin: "10px 22px 0", border: "1px solid var(--ar-line)", borderRadius: 8, overflowY: "auto", overflowX: "hidden",
        minHeight: 0, flex: "1 1 auto",
      }}>
        {note ? (
          <p data-search-note="" style={{ margin: 0, padding: "18px 14px", fontSize: 12.5, color: "var(--ar-text3)", textAlign: "center" }}>{note}</p>
        ) : shown ? children(query) : (
          <p style={{ margin: 0, padding: "18px 14px", fontSize: 12.5, color: "var(--ar-text3)", textAlign: "center" }}>Nothing matches “{query.trim()}”.</p>
        )}
      </div>
      <DialogFoot style={{ padding: "14px 22px 18px" }}>
        {foot && <div style={{ marginRight: "auto", minWidth: 0 }}>{foot}</div>}
        <Button variant="secondary" onClick={onClose}>Done</Button>
      </DialogFoot>
    </Dialog>
  );
}

/** The button under a short list that opens the rest. */
export function MoreButton({ children, onClick, label }: { children: ReactNode; onClick: () => void; label?: string }) {
  return (
    <button type="button" aria-haspopup="dialog" aria-label={label} onClick={onClick} className="ar-more-row" style={{
      display: "flex", alignItems: "center", justifyContent: "center", gap: 6, width: "100%", minHeight: 36, padding: "8px 14px",
      fontSize: 12.5, fontWeight: 500, color: "var(--ar-text)", background: "transparent",
      borderTop: "1px solid var(--ar-raised)", cursor: "pointer",
    }}>{children}</button>
  );
}
