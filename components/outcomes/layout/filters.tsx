"use client";

import { useEffect, useRef, useState } from "react";
import { NO_FILTERS, whereOf, type Filters, type Shape, type ShapeField, type Where } from "@/lib/api/results-view";
import { Button, Icon, SearchField } from "../../kit/primitives";
import { SearchDialog, matches } from "../../kit/SearchDialog";
import { FilterPick, RangePick } from "./filter-pick";
import { fieldOf, filtersOf, ordered, type FilterPlan } from "./rules";
import { choose, chosenOf, dayOf, filterCount, momentOf, rangeOf, setRange, without } from "./selection";
import { cutText, labelOfKey, valueText } from "./words";

const OPS: Record<Where["op"], string> = { is: "is", not: "is not", has: "contains", from: "from", to: "to", set: "was sent", unset: "was not sent" };

const spanSays = (a: string, b: string) => (a && b ? `${a} to ${b}` : a ? `from ${a}` : b ? `to ${b}` : "");

/** One filter of the plan: its values, or from and to. */
function One({ plan, filters, onFilters }: { plan: FilterPlan; filters: Filters; onFilters: (f: Filters) => void }) {
  const f = plan.field;
  if (plan.by === "values") return <FilterPick label={f.label} chosen={chosenOf(filters, f.key)} options={ordered(f).map((v) => ({ value: v.value, text: valueText(f, v.value), n: v.n }))} onChange={(vs) => onFilters(choose(filters, f.key, vs))} />;
  const r = rangeOf(filters, f.key);
  const date = f.kind === "date";
  const [a, b] = date ? [dayOf(r.from), dayOf(r.to)] : [r.from, r.to];
  return <RangePick key={`${a} ${b}`} label={f.label} type={date ? "date" : "number"} from={a} to={b} least={String(f.min ?? "")} most={String(f.max ?? "")} says={spanSays(a, b)} onChange={(x, y) => onFilters(setRange(filters, f.key, date ? { from: momentOf(x, false), to: momentOf(y, true) } : { from: x, to: y }))} />;
}

/** What a filter says, in words: "CWE is CWE-89 or CWE-79", "Hit count from 5". */
export function filterText(shape: Pick<Shape, "fields">, wheres: Where[]): string {
  const f: ShapeField | undefined = fieldOf(shape, wheres[0].key);
  const say = (v: string) => cutText(f ? valueText(f, v) : v, 40);
  const is = wheres.filter((w) => w.op === "is");
  const rest = wheres.filter((w) => w.op !== "is");
  return [f?.label ?? labelOfKey(wheres[0].key), [is.length ? `is ${is.map((w) => say(w.value)).join(" or ")}` : "", ...rest.map((w) => `${OPS[w.op]}${w.op === "set" || w.op === "unset" ? "" : ` ${say(w.value)}`}`)].filter(Boolean).join(", ")].join(" ");
}

export function FilterBar({ shape, filters, onFilters }: { shape: Shape; filters: Filters; onFilters: (f: Filters) => void }) {
  const [more, setMore] = useState(false);
  const plan = filtersOf(shape);
  const shown = new Set(plan.row.map((p) => p.field.key));
  // A filter that has no button in the row still shows, so that nothing narrows the page unseen.
  const others = new Map<string, Where[]>();
  for (const text of filters.where) {
    const w = whereOf(text);
    const p = w && plan.row.find((x) => x.field.key === w.key);
    if (w && !(p && (p.by === "values" ? w.op === "is" : w.op === "from" || w.op === "to"))) others.set(w.key, [...(others.get(w.key) ?? []), w]);
  }
  const set = filterCount(filters);
  return (
    <div role="group" aria-label="Filters" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      <Search value={filters.q} onChange={(q) => onFilters({ ...filters, q })} />
      {plan.row.map((p) => <One key={p.field.key} plan={p} filters={filters} onFilters={onFilters} />)}
      {shape.selection === "all" && <RangePick key={`${filters.from} ${filters.to}`} label="Sent" type="date" from={dayOf(filters.from)} to={dayOf(filters.to)} says={spanSays(dayOf(filters.from), dayOf(filters.to))} onChange={(a, b) => onFilters({ ...filters, from: momentOf(a, false), to: momentOf(b, true) })} />}
      {plan.more.length > 0 && <Button h={32} aria-haspopup="dialog" onClick={() => setMore(true)}>{`More filters (${plan.more.length})`}</Button>}
      {[...others].map(([key, ws]) => (
        <Button key={key} h={32} on onClick={() => onFilters(shown.has(key) ? { ...filters, where: filters.where.filter((t) => { const w = whereOf(t); return !w || !ws.some((x) => x.key === w.key && x.op === w.op && x.value === w.value); }) } : without(filters, key))} title="Take this filter off" style={{ maxWidth: 320, gap: 6 }}>
          <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{filterText(shape, ws)}</span>
          <Icon name="close" size={11} />
        </Button>
      ))}
      {shape.selection !== "all" && (filters.from || filters.to) && (
        <Button h={32} on onClick={() => onFilters({ ...filters, from: "", to: "" })} title="Take this filter off" style={{ gap: 6 }}>
          {`Sent ${spanSays(dayOf(filters.from), dayOf(filters.to))}`} <Icon name="close" size={11} />
        </Button>
      )}
      {set > 0 && <Button h={32} variant="ghost" onClick={() => onFilters(NO_FILTERS)}>{`Clear ${set === 1 ? "the filter" : `${set} filters`}`}</Button>}
      {more && (
        <SearchDialog title="More filters" label="Search the fields" placeholder="Search the fields" onClose={() => setMore(false)} count={(q) => ({ shown: plan.more.filter((p) => matches(q, p.field.label)).length, total: plan.more.length })}>
          {(q) => plan.more.filter((p) => matches(q, p.field.label)).map((p) => <MoreRow key={p.field.key} plan={p} filters={filters} onFilters={onFilters} />)}
        </SearchDialog>
      )}
    </div>
  );
}

/** In the dialog a field opens in place: a popup would be cut off by the scrolling list. */
function MoreRow({ plan, filters, onFilters }: { plan: FilterPlan; filters: Filters; onFilters: (f: Filters) => void }) {
  const f = plan.field;
  const [all, setAll] = useState(false);
  const chosen = chosenOf(filters, f.key);
  const r = rangeOf(filters, f.key);
  const date = f.kind === "date";
  const values = ordered(f);
  const shown = all ? values : values.filter((v, i) => i < 5 || chosen.includes(v.value));
  return (
    <div role="group" aria-label={f.label} style={{ padding: "10px 14px", borderBottom: "1px solid var(--ar-raised)", display: "flex", flexDirection: "column", gap: 8 }}>
      <span style={{ fontSize: 12.5, fontWeight: 500, overflowWrap: "anywhere" }}>{f.label}</span>
      {plan.by === "values" ? (
        <span style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {shown.map((v) => {
            const on = chosen.includes(v.value);
            return (
              <Button key={v.value} h={28} on={on} aria-pressed={on} onClick={() => onFilters(choose(filters, f.key, on ? chosen.filter((x) => x !== v.value) : [...chosen, v.value]))} style={{ maxWidth: "100%", borderColor: on ? "var(--ar-accent)" : undefined }}>
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{`${cutText(valueText(f, v.value), 60)} (${v.n})`}</span>
              </Button>
            );
          })}
          {shown.length < values.length && <Button h={28} variant="ghost" onClick={() => setAll(true)}>{`${values.length - shown.length} more`}</Button>}
        </span>
      ) : (
        <span style={{ display: "flex" }}>
          <InlineRange key={`${r.from} ${r.to}`} date={date} from={date ? dayOf(r.from) : r.from} to={date ? dayOf(r.to) : r.to} hint={date ? "" : `${f.min} to ${f.max}`} onApply={(a, b) => onFilters(setRange(filters, f.key, date ? { from: momentOf(a, false), to: momentOf(b, true) } : { from: a, to: b }))} />
        </span>
      )}
    </div>
  );
}

function InlineRange({ date, from, to, hint, onApply }: { date: boolean; from: string; to: string; hint: string; onApply: (from: string, to: string) => void }) {
  const [a, setA] = useState(from);
  const [b, setB] = useState(to);
  const wrong = Boolean(a && b && (date ? a > b : Number(a) > Number(b)));
  const input = (label: string, v: string, set: (v: string) => void) => <input aria-label={label} className="ar-input" type={date ? "date" : "number"} step="any" value={v} onChange={(e) => set(e.target.value)} placeholder={label} style={{ height: 32, width: 130 }} />;
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (!wrong) onApply(a, b); }} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      {input("From", a, setA)}
      {input("To", b, setB)}
      <Button h={32} type="submit" disabled={wrong || (a === from && b === to)}>Apply</Button>
      {hint && <span style={{ fontSize: 11.5, color: "var(--ar-text3)" }}>{hint}</span>}
    </form>
  );
}

/** Searches when the typing stops, not on every letter. */
function Search({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const [text, setText] = useState(value);
  const [last, setLast] = useState(value);
  const [seen, setSeen] = useState(value);
  const send = useRef(onChange);
  useEffect(() => {
    send.current = onChange;
  });
  // The address changed by itself (a link, "Clear"): the box follows it.
  if (seen !== value) {
    setSeen(value);
    if (value !== last) setText(value);
    setLast(value);
  }
  useEffect(() => {
    const q = text.trim().slice(0, 200);
    if (q === value) return;
    const t = setTimeout(() => {
      setLast(q);
      send.current(q);
    }, 350);
    return () => clearTimeout(t);
  }, [text, value]);
  return <SearchField value={text} onChange={setText} placeholder="Search the findings" style={{ width: 220, maxWidth: "100%" }} />;
}
