"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useEscape } from "../../kit/hooks";
import { Button, Chevron, SelectBox, TextField } from "../../kit/primitives";
import { MoreButton, SearchDialog, inlineKeys, matches } from "../../kit/SearchDialog";
import { count, cutText } from "./words";

export interface PickOption {
  value: string;
  text: string;
  /** How many findings have it under the other filters; left out where that isn't known. */
  n?: number;
}

/** The design system's Filter pick: one button that says its label and what is chosen, and opens its choices. */
export function Popup({ label, says, on, width = 260, right, children }: { label: string; says?: string; on: boolean; width?: number; right?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = () => setOpen(false);
  useEscape(open, close);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const opener = button.current;
    document.addEventListener("mousedown", away);
    return () => {
      document.removeEventListener("mousedown", away);
      // What had the focus went with the popup: back to the button, unless something else has taken it.
      if (document.activeElement === document.body) opener?.focus({ preventScroll: true });
    };
  }, [open]);
  return (
    <span ref={box} style={{ position: "relative", display: "inline-flex", maxWidth: "100%" }}>
      <Button ref={button} h={32} on={on} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((o) => !o)} style={{ maxWidth: 260, minWidth: 0, gap: 6, borderColor: on ? "var(--ar-accent)" : undefined }}>
        <span style={{ color: says ? "var(--ar-text2)" : undefined, whiteSpace: "nowrap" }}>{label}</span>
        {says && <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{says}</span>}
        <Chevron dir={open ? "up" : "down"} />
      </Button>
      {open && (
        <div id={id} role="dialog" aria-label={label} style={{ ...POPUP, ...(right ? { right: 0 } : { left: 0 }), width: `min(${width}px, calc(100vw - 48px))` }}>
          {children(close)}
        </div>
      )}
    </span>
  );
}
const POPUP: CSSProperties = { position: "absolute", top: "calc(100% + 4px)", zIndex: 30, background: "var(--ar-raised)", border: "1px solid var(--ar-line-strong)", borderRadius: 8, boxShadow: "var(--ar-shadow-menu)", overflow: "hidden" };

function Choice({ option, on, onToggle }: { option: PickOption; on: boolean; onToggle: () => void }) {
  return (
    <div data-search-row="" tabIndex={-1} className="ar-hover-raised" onClick={onToggle} style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 34, padding: "6px 12px", cursor: "pointer", fontSize: 12.5 }}>
      <span onClick={(e) => e.stopPropagation()} style={{ display: "inline-flex" }}>
        <SelectBox checked={on} onToggle={onToggle} label={`${option.text}${option.n === undefined ? "" : `, ${count(option.n)}`}`} />
      </span>
      <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{cutText(option.text, 120)}</span>
      {option.n !== undefined && <span style={{ color: "var(--ar-text3)", fontVariantNumeric: "tabular-nums" }}>{count(option.n)}</span>}
    </div>
  );
}

/** Choose any of a field's values. At most five in place, all of them in the search dialog behind More. */
export function FilterPick({ label, options, chosen, onChange }: { label: string; options: PickOption[]; chosen: string[]; onChange: (values: string[]) => void }) {
  const [all, setAll] = useState(false);
  // A chosen value this run doesn't have stays in the list, so that it can be taken off.
  const full = [...options, ...chosen.filter((v) => !options.some((o) => o.value === v)).map((v) => ({ value: v, text: v, n: 0 }))];
  const flip = (v: string) => onChange(chosen.includes(v) ? chosen.filter((x) => x !== v) : [...chosen, v]);
  const inPlace = new Set(inlineKeys(full.map((o) => o.value), chosen[0] ?? null, chosen));
  const says = chosen.length > 2 ? `${chosen.length} chosen` : chosen.map((v) => full.find((o) => o.value === v)?.text ?? v).join(", ");
  const row = (o: PickOption) => <Choice key={o.value} option={o} on={chosen.includes(o.value)} onToggle={() => flip(o.value)} />;
  return (
    <>
      <Popup label={label} says={says} on={chosen.length > 0}>
        {(close) => (
          <>
            <div style={{ padding: "4px 0" }}>{full.filter((o) => inPlace.has(o.value)).map(row)}</div>
            {full.length > inPlace.size && <MoreButton onClick={() => { close(); setAll(true); }}>{`More (${full.length - inPlace.size})`}</MoreButton>}
            {chosen.length > 0 && <MoreButton onClick={() => { close(); onChange([]); }}>Any</MoreButton>}
          </>
        )}
      </Popup>
      {all && (
        <SearchDialog title={label} label={`Search ${label}`} placeholder="Search the values" onClose={() => setAll(false)} width={520} count={(q) => ({ shown: full.filter((o) => matches(q, o.text, o.value)).length, total: full.length })}>
          {(q) => full.filter((o) => matches(q, o.text, o.value)).map(row)}
        </SearchDialog>
      )}
    </>
  );
}

/** From and to, for days or numbers. Nothing changes until Apply. */
export function RangePick({ label, type, from, to, least, most, says, onChange }: { label: string; type: "date" | "number"; from: string; to: string; least?: string; most?: string; says: string; onChange: (from: string, to: string) => void }) {
  return (
    <Popup label={label} says={says} on={Boolean(from || to)} width={280}>
      {(close) => <RangeForm {...{ type, from, to, least, most }} onApply={(a, b) => { close(); onChange(a, b); }} />}
    </Popup>
  );
}

function RangeForm({ type, from, to, least, most, onApply }: { type: "date" | "number"; from: string; to: string; least?: string; most?: string; onApply: (from: string, to: string) => void }) {
  const [a, setA] = useState(from);
  const [b, setB] = useState(to);
  const wrong = Boolean(a && b && (type === "number" ? Number(a) > Number(b) : a > b));
  const box = (name: string, v: string, set: (v: string) => void, hint?: string) => (
    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11, fontWeight: 500, color: "var(--ar-text2)" }}>
      {name}
      <TextField h={32} type={type} step="any" value={v} placeholder={hint} onChange={(e) => set(e.target.value)} />
    </label>
  );
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!wrong) onApply(a, b); }} style={{ display: "flex", flexDirection: "column", gap: 10, padding: 12 }}>
      {box("From", a, setA, least)}
      {box("To", b, setB, most)}
      {wrong && <span role="alert" style={{ fontSize: 11.5, color: "var(--ar-err)" }}>From is after To.</span>}
      <span style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        {(from || to) && <Button h={30} variant="ghost" onClick={() => onApply("", "")}>Any</Button>}
        <Button h={30} type="submit" disabled={wrong}>Apply</Button>
      </span>
    </form>
  );
}
