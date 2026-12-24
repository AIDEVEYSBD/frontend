"use client";

import { useEffect, useRef, useState } from "react";
import { filtered, NO_FILTERS, type Filters, type RunState, type Shape } from "@/lib/api/results-view";
import { Button, Icon, SearchField, SelectBox, TextField } from "@/components/kit/primitives";
import { SearchDialog, matches } from "@/components/kit/SearchDialog";
import { chips, dayEdge, dayOf, filterText, heldTo, hold, inRow, pickable, toggle, valueText } from "./filters";
import { FilterPick } from "./filter-pick";
import { num } from "./words";

const STATES: [RunState, string][] = [["finished", "Finished"], ["failed", "Failed"], ["stopped", "Stopped"], ["going", "Still going"]];
const TYPING_MS = 300;

/** Dates, how a run ended, words, and whatever this tool sends that has few enough values to choose from. */
export function FilterBar({ shape, filters, onFilters, state, onState }: { shape: Shape | null; filters: Filters; onFilters: (next: Filters) => void; state?: RunState | ""; onState?: (next: RunState | "") => void }) {
  const [more, setMore] = useState(false);
  const fields = pickable(shape, filters);
  const row = inRow(fields);
  const rest = fields.filter((f) => !row.includes(f));
  const loose = chips(filters, row);
  return (
    <div className="fnd-bar" role="group" aria-label="Filters">
      <Words value={filters.q} onChange={(q) => onFilters({ ...filters, q })} />
      <Day label="From" value={dayOf(filters.from)} max={dayOf(filters.to)} onChange={(d) => onFilters({ ...filters, from: dayEdge(d, "from") })} />
      <Day label="To" value={dayOf(filters.to)} min={dayOf(filters.from)} onChange={(d) => onFilters({ ...filters, to: dayEdge(d, "to") })} />
      {onState && <FilterPick label="Ended" aria="How the run ended" value={state || null} options={STATES} onChange={(s) => onState((s ?? "") as RunState | "")} />}
      {row.map((f) => (
        <FilterPick key={f.key} label={f.label} aria={f.label} value={heldTo(filters, f.key)} options={f.values!.map((v) => [v.value, `${valueText(f, v.value)} (${num(v.n)})`])} onChange={(v) => onFilters(hold(filters, f.key, v))} />
      ))}
      {rest.length > 0 && (
        <Button h={30} aria-haspopup="dialog" onClick={() => setMore(true)}>
          <Icon name="filter" size={12} /> More filters ({rest.length})
        </Button>
      )}
      {loose.map((w) => (
        <button key={w} type="button" className="fnd-pick-chip" aria-label={`Remove the filter ${filterText(w, fields)}`} onClick={() => onFilters({ ...filters, where: filters.where.filter((x) => x !== w) })}>
          {filterText(w, shape?.fields ?? [])} <Icon name="close" size={11} />
        </button>
      ))}
      {(filtered(filters) || state) && (
        <button type="button" className="fnd-clear" onClick={() => (onFilters(NO_FILTERS), onState?.(""))}>
          Clear
        </button>
      )}
      {more && <MoreFilters shape={shape} skip={row.map((f) => f.key)} filters={filters} onFilters={onFilters} onClose={() => setMore(false)} />}
    </div>
  );
}

/** The search words: asked for once the typing rests. */
function Words({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  // Taken off or changed elsewhere (Clear, the back button): the box follows.
  if (seen !== value) {
    setSeen(value);
    if (text.trim() !== value) setText(value);
  }
  const send = useRef(onChange);
  useEffect(() => {
    send.current = onChange;
  });
  useEffect(() => {
    if (text.trim() === value) return;
    const t = setTimeout(() => send.current(text.trim().slice(0, 200)), TYPING_MS);
    return () => clearTimeout(t);
  }, [text, value]);
  return <SearchField value={text} onChange={setText} placeholder="Search findings" style={{ width: 200 }} />;
}

function Day({ label, value, min, max, onChange }: { label: string; value: string; min?: string; max?: string; onChange: (day: string) => void }) {
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, color: "var(--ar-text3)" }}>
      {label}
      <TextField type="date" h={32} value={value} min={min || undefined} max={max || undefined} onChange={(e) => onChange(e.target.value)} style={{ width: 138, height: 30, fontSize: 12, padding: "0 8px", background: "var(--ar-surface)", borderColor: "var(--ar-line)" }} />
    </label>
  );
}

const SHOWN = 200;

/** Every other field with its values, in one searchable list; a value is switched on and off in place. */
function MoreFilters({ shape, skip, filters, onFilters, onClose }: { shape: Shape | null; skip: string[]; filters: Filters; onFilters: (next: Filters) => void; onClose: () => void }) {
  const all = pickable(shape, filters).filter((f) => !skip.includes(f.key)).flatMap((f) => f.values!.map((v) => ({ f, v })));
  const found = (q: string) => all.filter(({ f, v }) => matches(q, f.label, valueText(f, v.value)));
  const on = (key: string, value: string) => filters.where.includes(`${key}:is:${value}`);
  return (
    <SearchDialog title="More filters" label="Search the filters" placeholder="Search by field or value" count={(q) => ({ shown: found(q).length, total: all.length })} onClose={onClose}>
      {(q) => {
        const list = found(q).slice(0, SHOWN);
        return (
          <div role="group" aria-label="Filters">
            {list.map(({ f, v }, i) => (
              <div key={`${f.key} ${v.value}`}>
                {list[i - 1]?.f.key !== f.key && <div style={{ padding: "10px 14px 4px", fontSize: 11, fontWeight: 500, letterSpacing: ".04em", textTransform: "uppercase", color: "var(--ar-text3)" }}>{f.label}</div>}
                <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 14px", fontSize: 12.5 }}>
                  <SelectBox checked={on(f.key, v.value)} onToggle={() => onFilters(toggle(filters, f.key, v.value))} label={`${f.label}: ${valueText(f, v.value)}`} />
                  <span style={{ minWidth: 0, flex: 1, overflowWrap: "anywhere" }}>{valueText(f, v.value)}</span>
                  <span style={{ color: "var(--ar-text3)", fontVariantNumeric: "tabular-nums" }}>{num(v.n)}</span>
                </div>
              </div>
            ))}
            {found(q).length > SHOWN && <p style={{ margin: 0, padding: "10px 14px", fontSize: 12, color: "var(--ar-text3)" }}>The first {SHOWN}. Search for the others.</p>}
          </div>
        );
      }}
    </SearchDialog>
  );
}
