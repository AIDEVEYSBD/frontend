"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { Chip, type ChipTone } from "./primitives";
import { MetaRow, Tag } from "./meta";

export type PickerModel = {
  id: string;
  name: string;
  provider?: string | null;
  status?: { text: string; tone: ChipTone; title?: string } | null;
  note?: ReactNode;
  disabled?: boolean;
};

export type PickerDefault = { label: string; note?: ReactNode };

const NONE = "";

export function ModelPicker({ id, label, value, models, onChange, defaultOption, disabled = false, searchAt = 6, empty = "No model to choose.", style }: {
  id?: string;
  label: string;
  value: string;
  models: PickerModel[];
  onChange: (id: string) => void;
  defaultOption?: PickerDefault;
  disabled?: boolean;
  searchAt?: number;
  empty?: string;
  style?: CSSProperties;
}) {
  const auto = useId();
  const buttonId = id ?? `${auto}-button`;
  const listId = `${auto}-list`;
  const rowId = (i: number) => `${auto}-row-${i}`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const host = useRef<HTMLElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });

  const searchable = models.length > searchAt;
  type Row = { id: string; model: PickerModel | null };
  const rows: Row[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = q ? models.filter((m) => `${m.name} ${m.provider ?? ""}`.toLowerCase().includes(q)) : models;
    return [...(defaultOption && !q ? [{ id: NONE, model: null }] : []), ...shown.map((m) => ({ id: m.id, model: m }))];
  }, [models, query, defaultOption]);
  const choosable = (i: number) => i >= 0 && i < rows.length && !rows[i].model?.disabled;
  const chosen = models.find((m) => m.id === value) ?? null;

  const near = (i: number, step: 1 | -1) => {
    for (let j = i; j >= 0 && j < rows.length; j += step) if (choosable(j)) return j;
    return -1;
  };

  const show = () => {
    if (disabled) return;
    setQuery("");
    setOpen(true);
  };
  const close = (focusButton: boolean) => {
    setOpen(false);
    setQuery("");
    if (focusButton) button.current?.focus({ preventScroll: true });
  };
  const pick = (i: number) => {
    if (!choosable(i)) return;
    const next = rows[i].id;
    close(true);
    if (next !== value) onChange(next);
  };

  useEffect(() => {
    if (!open) return;
    const at = rows.findIndex((r) => r.id === value);
    // Opening highlights the chosen row, or the first that can be chosen.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setActive(choosable(at) ? at : near(0, 1));
    requestAnimationFrame(() => host.current?.focus({ preventScroll: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    // A new query highlights the first match.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) setActive(near(0, 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  useEffect(() => {
    if (!open || active < 0) return;
    document.getElementById(rowId(active))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) close(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const onButtonKey = (e: ReactKeyboardEvent) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) { e.preventDefault(); show(); }
  };
  const onListKey = (e: ReactKeyboardEvent) => {
    const page = 6;
    if (e.key === "ArrowDown") { e.preventDefault(); const j = near(active + 1, 1); if (j >= 0) setActive(j); }
    else if (e.key === "ArrowUp") { e.preventDefault(); const j = near(active - 1, -1); if (j >= 0) setActive(j); }
    else if (e.key === "Home" && !searchable) { e.preventDefault(); setActive(near(0, 1)); }
    else if (e.key === "End" && !searchable) { e.preventDefault(); setActive(near(rows.length - 1, -1)); }
    else if (e.key === "PageDown") { e.preventDefault(); setActive(near(Math.min(rows.length - 1, active + page), -1)); }
    else if (e.key === "PageUp") { e.preventDefault(); setActive(near(Math.max(0, active - page), 1)); }
    else if (e.key === "Enter") { e.preventDefault(); pick(active); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === "Tab") close(false);
    else if (!searchable && e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const now = Date.now();
      const t = typed.current;
      t.text = (now - t.at < 1000 ? t.text : "") + e.key.toLowerCase();
      t.at = now;
      const from = t.text.length === 1 ? active + 1 : active;
      for (let k = 0; k < rows.length; k++) {
        const j = (from + k) % rows.length;
        const name = rows[j].model?.name ?? defaultOption?.label ?? "";
        if (choosable(j) && name.toLowerCase().startsWith(t.text)) { setActive(j); break; }
      }
    }
  };

  const activeId = open && active >= 0 ? rowId(active) : undefined;
  return (
    <div ref={wrap} className="ar-mp" style={style} data-open={open || undefined}>
      <button ref={button} id={buttonId} type="button" role="combobox" className="ar-mp-button" disabled={disabled}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-label={label}
        onClick={() => (open ? close(true) : show())} onKeyDown={onButtonKey}>
        <span className="ar-mp-value" data-mono={chosen ? "" : undefined}>
          {chosen ? chosen.name : value === NONE && defaultOption ? defaultOption.label : value ? value : "Choose a model"}
        </span>
        <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" className="ar-mp-caret"><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && (
        <div className="ar-mp-pop">
          {searchable && (
            <input ref={(el) => { host.current = el; }} type="search" className="ar-mp-search" value={query} placeholder="Search models"
              aria-label={`Search ${label.toLowerCase()}`} role="combobox" aria-expanded aria-controls={listId} aria-autocomplete="list"
              aria-activedescendant={activeId} spellCheck={false} autoComplete="off"
              onChange={(e) => setQuery(e.target.value)} onKeyDown={onListKey} />
          )}
          <div ref={(el) => { list.current = el; if (!searchable) host.current = el; }} id={listId} role="listbox" aria-label={label}
            tabIndex={searchable ? undefined : -1} aria-activedescendant={searchable ? undefined : activeId}
            onKeyDown={searchable ? undefined : onListKey} className="ar-mp-list">
            {rows.length === 0 && <div className="ar-mp-empty" role="presentation">{query ? `No model matches “${query.trim()}”.` : empty}</div>}
            {rows.map((r, i) => {
              const on = r.id === value;
              const m = r.model;
              return (
                <div key={r.id || "(default)"} id={rowId(i)} role="option" aria-selected={on} aria-disabled={m?.disabled || undefined}
                  data-active={i === active || undefined} data-value={r.id} className="ar-mp-row"
                  onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (choosable(i) && i !== active) setActive(i); }}
                  onClick={() => pick(i)}>
                  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" className="ar-mp-check" style={{ visibility: on ? "visible" : "hidden" }}>
                    <path d="M2.5 6.2 5 8.5 9.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span className="ar-mp-main">
                    {m ? <span className="ar-mp-name">{m.name}</span> : <span className="ar-mp-name" data-plain="">{defaultOption?.label}</span>}
                    {m && (m.provider || m.status) && (
                      <MetaRow inline size={11} className="ar-mp-facts">
                        {m.provider && <Tag>{m.provider}</Tag>}
                        {m.status && <Chip tone={m.status.tone} title={m.status.title}>{m.status.text}</Chip>}
                      </MetaRow>
                    )}
                    {!m && defaultOption?.note && <span className="ar-mp-note">{defaultOption.note}</span>}
                    {m?.note && <span className="ar-mp-note">{m.note}</span>}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
