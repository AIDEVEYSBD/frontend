"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/kit/primitives";
import "./history.css";

/**
 * One filter as a single button showing its label and its value; a click opens its choices, with Any first. The design
 * system's Filter pick (design.autogrc.cloud/components/filter-pick), same props, markup and keys; the kit here lacks it.
 */
export function FilterPick({ label, aria, value, options, onChange, any = "Any", wide = false }: {
  label: string;
  aria: string;
  value: string | null;
  options: [key: string, text: string][];
  onChange: (key: string | null) => void;
  any?: string;
  wide?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const [shift, setShift] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const all: [string | null, string][] = [[null, any], ...options];
  const at = Math.max(0, all.findIndex(([k]) => k === value));
  const last = all.length - 1;
  const optionId = (i: number) => `${id}-o${i}`;
  const show = (i: number) => {
    setHi(i);
    setOpen(true);
  };
  const choose = (i: number) => {
    setOpen(false);
    const next = all[i]?.[0] ?? null;
    if (next !== value) onChange(next);
  };

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the list is measured once it is on screen
    if (!open) return setShift(0);
    const box = list.current?.getBoundingClientRect();
    if (!box) return;
    const right = document.documentElement.clientWidth - 16;
    setShift(box.right > right ? Math.max(right - box.right, 16 - box.left) : 0);
  }, [open]);

  useLayoutEffect(() => {
    if (open) list.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, hi]);

  const type = (ch: string) => {
    const now = Date.now();
    const t = typed.current;
    t.text = now - t.at < 700 ? t.text + ch : ch;
    t.at = now;
    const from = open ? hi : at;
    const hit = all.map((_, i) => (from + (t.text.length > 1 ? 0 : 1) + i) % all.length).find((i) => all[i][1].toLowerCase().startsWith(t.text));
    if (hit !== undefined) show(hit);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const letter = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (!open) {
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        show(at);
      } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        show(e.key === "Home" ? 0 : last);
      } else if (letter) type(e.key.toLowerCase());
      return;
    }
    const to = (i: number) => {
      e.preventDefault();
      setHi(Math.min(last, Math.max(0, i)));
    };
    switch (e.key) {
      case "ArrowDown": return to(e.altKey ? hi : hi + 1);
      case "ArrowUp":
        if (!e.altKey) return to(hi - 1);
        e.preventDefault();
        return choose(hi);
      case "Home": return to(0);
      case "End": return to(last);
      case "PageDown": return to(hi + 10);
      case "PageUp": return to(hi - 10);
      case "Enter":
      case " ":
        e.preventDefault();
        return choose(hi);
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        return setOpen(false);
      case "Tab": return setOpen(false);
      default:
        if (letter) type(e.key.toLowerCase());
    }
  };

  return (
    <div ref={root} className="fnd-filter" data-wide={wide ? "" : undefined}>
      <button type="button" role="combobox" className="fnd-select" data-set={value ? "" : undefined} data-value={value ?? ""} aria-label={aria} aria-haspopup="listbox" aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined} aria-activedescendant={open ? optionId(hi) : undefined} onClick={() => (open ? setOpen(false) : show(at))} onKeyDown={onKeyDown}>
        <span className="fnd-pick-label">{label}</span>
        <span className="fnd-pick-value">{all[at][1]}</span>
        <Icon name="chevronDown" size={14} />
      </button>
      {open && (
        <ul ref={list} id={`${id}-list`} role="listbox" aria-label={aria} className="fnd-pick-list" tabIndex={-1} style={shift ? { transform: `translateX(${shift}px)` } : undefined}>
          {all.map(([key, text], i) => (
            <li key={key ?? ""} id={optionId(i)} data-i={i} data-value={key ?? ""} role="option" aria-selected={i === at} data-hi={i === hi ? "" : undefined}
              onPointerDown={(e) => e.preventDefault()} onPointerEnter={() => setHi(i)} onClick={() => choose(i)}>
              <Icon name="check" size={13} />
              <span>{text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
