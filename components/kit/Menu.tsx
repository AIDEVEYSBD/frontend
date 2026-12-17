"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { useEscape } from "./hooks";

const ANCHOR: CSSProperties = { right: 0, top: "calc(100% + 4px)", zIndex: 20 };

export type MenuEntry = { label: string; onSelect: () => void; lead?: boolean; danger?: boolean; disabled?: boolean; title?: string } | "divider";

export function KebabMenu({ label, items, menuStyle, onOpenChange, buttonStyle }: {
  label: string;
  items: MenuEntry[];
  menuStyle?: CSSProperties;
  onOpenChange?: (open: boolean) => void;
  buttonStyle?: CSSProperties;
}) {
  const [open, setOpenState] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();
  const setOpen = (o: boolean) => { setOpenState(o); onOpenChange?.(o); };
  const actions = items.filter((x): x is Exclude<MenuEntry, "divider"> => x !== "divider");

  useEscape(open, () => { setOpen(false); button.current?.focus(); });

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const focusAt = (i: number, step = 1) => {
    const n = actions.length;
    for (let k = 0; k < n; k++) {
      const j = (((i + k * step) % n) + n) % n;
      if (!actions[j].disabled) { refs.current[j]?.focus(); return; }
    }
  };
  const openAt = (i: number) => { setOpen(true); requestAnimationFrame(() => focusAt(i)); };

  const onButtonKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); openAt(0); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setOpen(true); requestAnimationFrame(() => focusAt(actions.length - 1, -1)); }
  };
  const onMenuKey = (e: React.KeyboardEvent) => {
    const at = refs.current.findIndex((r) => r === document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); focusAt(at + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); focusAt(at - 1, -1); }
    else if (e.key === "Home") { e.preventDefault(); focusAt(0); }
    else if (e.key === "End") { e.preventDefault(); focusAt(actions.length - 1, -1); }
    else if (e.key === "Tab") setOpen(false);
  };

  // Each item's place among the actions (dividers are not actions), for the arrow keys.
  const indexes: number[] = [];
  for (const it of items) indexes.push(it === "divider" ? -1 : indexes.filter((x) => x >= 0).length);
  return (
    <span style={{ position: "relative", display: "inline-flex", flexShrink: 0 }}>
      <button ref={button} type="button" className="ar-kebab" aria-haspopup="menu" aria-expanded={open}
        aria-controls={open ? id : undefined} aria-label={label} style={buttonStyle}
        onClick={() => (open ? setOpen(false) : openAt(0))} onKeyDown={onButtonKey}>···</button>
      {open && (
        <div ref={menu} id={id} role="menu" aria-label={label} className="ar-menu" style={{ ...ANCHOR, ...menuStyle }} onKeyDown={onMenuKey}>
          {items.map((it, i) => {
            if (it === "divider") return <div key={`d${i}`} role="separator" />;
            const index = indexes[i];
            return (
              <button key={it.label} ref={(el) => { refs.current[index] = el; }} type="button" role="menuitem" tabIndex={-1}
                data-lead={it.lead ? "" : undefined} data-danger={it.danger ? "" : undefined} disabled={it.disabled} title={it.title}
                onClick={() => {
                  button.current?.focus({ preventScroll: true });
                  setOpen(false);
                  it.onSelect();
                }}>
                {it.label}
              </button>
            );
          })}
        </div>
      )}
    </span>
  );
}
