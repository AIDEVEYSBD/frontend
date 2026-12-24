"use client";

import { useId, useState } from "react";
import type { Filters, RunRecord, Shape, ShapeField } from "@/lib/api/results-view";
import { Dialog, DialogFoot, DialogHead } from "../../kit/Dialog";
import { Bar, Button, Card, CardHead, SEV_FG, SegBar } from "../../kit/primitives";
import { SearchDialog, matches } from "../../kit/SearchDialog";
import { FieldValue, FieldList } from "./fields";
import { chartsOf, groupOf, lateFindings, leadOf, runTiles, type Chart, type Mark } from "./rules";
import { chosenOf, filterCount, toggle } from "./selection";
import { count, cutText, severityOf, toneOf, valueText } from "./words";

const CHART_BARS = 6;
const TONE = { ok: "var(--ar-ok)", err: "var(--ar-err)", warn: "var(--ar-warn)", neutral: "var(--ar-text3)" } as const;

/** Known words in the console's colour for them; every other word in the one neutral colour. */
export function colorOf(field: ShapeField, value: string): string {
  const g = groupOf(field);
  const sev = g === "severity" ? severityOf(value) : null;
  return sev ? SEV_FG[sev] : g === "judged" ? TONE[toneOf(value)] : TONE.neutral;
}

/** "Yes" or "7.5" alone says nothing: those stand with the name of their field. */
const named = (f: ShapeField, value: string): string => (f.kind === "word" || f.kind === "text" ? valueText(f, value) : `${f.label}: ${valueText(f, value).toLowerCase()}`);

type Props = { shape: Shape; record: RunRecord | null; filters: Filters; onFilters: (f: Filters) => void };

export function Counts({ shape, filters, onFilters }: Omit<Props, "record">) {
  const lead = leadOf(shape);
  const chosen = lead ? chosenOf(filters, lead.field.key) : [];
  const narrowed = filterCount(filters) > 0;
  return (
    <Card as="section" aria-label="Counts" style={{ overflow: "hidden" }}>
      <div style={{ display: "flex", flexWrap: "wrap" }}>
        <Tile value={count(shape.matching)} label={narrowed ? `of ${count(shape.total)} findings` : shape.matching === 1 ? "finding" : "findings"} />
        {lead?.marks.map((m) => {
          const on = chosen.includes(m.value);
          return <Tile key={m.value} value={count(m.n)} label={named(lead.field, m.value)} color={lead.field.key === "severity" || toneOf(m.value) !== "neutral" ? colorOf(lead.field, m.value) : undefined} on={on} onPress={() => onFilters(toggle(filters, lead.field.key, m.value))} title={`${on ? "Take off" : "Show only"} ${lead.field.label}: ${valueText(lead.field, m.value)}`} />;
        })}
      </div>
      {lead?.whole && (
        <div role="img" aria-label={`${lead.field.label}: ${lead.marks.map((m) => `${valueText(lead.field, m.value)} ${m.n}`).join(", ")}`}>
          <SegBar h={6} style={{ borderRadius: 0 }} segs={lead.marks.map((m) => ({ n: m.n, color: colorOf(lead.field, m.value), title: `${valueText(lead.field, m.value)}: ${count(m.n)}` }))} />
        </div>
      )}
      {lead && lead.field.rows < shape.total && <p style={{ margin: 0, padding: "0 16px 10px", fontSize: 11.5, color: "var(--ar-text3)" }}>{`${lead.field.label} was sent for ${count(lead.field.rows)} of ${count(shape.total)}.`}</p>}
    </Card>
  );
}

function Tile({ value, label, color, on, onPress, title }: { value: string; label: string; color?: string; on?: boolean; onPress?: () => void; title?: string }) {
  const inner = (
    <>
      <span style={{ display: "block", fontSize: 22, fontWeight: 600, lineHeight: 1.1, letterSpacing: "-.015em", fontVariantNumeric: "tabular-nums" }}>{value}</span>
      <span style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, fontSize: 11.5, color: "var(--ar-text2)" }}>
        {color && <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, background: color, flexShrink: 0 }} />}
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cutText(label, 40)}</span>
      </span>
    </>
  );
  const style = { flex: "1 1 104px", minWidth: 0, padding: "12px 16px", textAlign: "left", borderRight: "1px solid var(--ar-line)", marginRight: -1, borderTop: "1px solid var(--ar-line)", marginTop: -1, background: on ? "var(--ar-selected)" : undefined, boxShadow: on ? "inset 0 0 0 1px var(--ar-selected-line)" : undefined } as const;
  return onPress ? (
    <button type="button" aria-pressed={Boolean(on)} title={title} onClick={onPress} className="ar-hover-raised" style={style}>{inner}</button>
  ) : (
    <div style={style}>{inner}</div>
  );
}

/** What the tool said of its own run, apart from the counts above, which are of the findings it sent. */
export function RunNumbers({ record }: { record: RunRecord | null }) {
  const [all, setAll] = useState(false);
  const id = useId();
  if (!record || record.numbers.state === "none") return null;
  if (record.numbers.state === "hidden") return <p style={{ margin: 0, fontSize: 12.5, color: "var(--ar-text3)" }}>You can&rsquo;t see the figures the tool reported.</p>;
  const fields = record.numbers.fields ?? [];
  const tiles = runTiles(record);
  if (!fields.length) return null;
  return (
    <div data-run-numbers="" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 16px", fontSize: 12.5 }}>
      {tiles.length > 0 && <span style={{ color: "var(--ar-text3)" }}>The tool reported</span>}
      {tiles.map((f) => (
        <span key={f.key} style={{ display: "inline-flex", gap: 6, minWidth: 0 }}>
          <span style={{ color: "var(--ar-text2)" }}>{f.label}</span>
          <strong style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}><FieldValue field={f} value={f.value} /></strong>
        </span>
      ))}
      {fields.length > tiles.length && <Button h={28} aria-haspopup="dialog" onClick={() => setAll(true)}>{tiles.length ? `All it reported (${fields.length})` : `What the tool reported (${fields.length})`}</Button>}
      {all && (
        <Dialog onClose={() => setAll(false)} labelledBy={id} width={640} scroll>
          <DialogHead id={id} title="What the tool reported about this run" />
          <div style={{ padding: "14px 22px 0" }}><FieldList items={fields.map((f) => ({ field: f, value: f.value }))} /></div>
          <DialogFoot><Button onClick={() => setAll(false)}>Close</Button></DialogFoot>
        </Dialog>
      )}
    </div>
  );
}

/** Findings that came only with the end of the run, as they came. */
export function LateFindings({ record }: { record: RunRecord | null }) {
  return lateFindings(record).map((f) => (
    <Card key={f.key} as="section" data-late-findings="">
      <CardHead title={f.label} sub="They came with the end of the run, so they can't be filtered or exported." />
      <div style={{ padding: "14px 18px", fontSize: 12.5 }}><FieldValue field={f} value={f.value} /></div>
    </Card>
  ));
}

export function Charts({ shape, filters, onFilters }: Omit<Props, "record">) {
  const charts = chartsOf(shape, leadOf(shape));
  if (!charts.length) return null;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,340px),1fr))", gap: 16 }}>
      {charts.map((c) => <Bars key={c.field.key} chart={c} shape={shape} filters={filters} onFilters={onFilters} />)}
    </div>
  );
}

function Bars({ chart, shape, filters, onFilters }: { chart: Chart } & Omit<Props, "record">) {
  const [all, setAll] = useState(false);
  const f = chart.field;
  const most = Math.max(...chart.marks.map((m) => m.n));
  const chosen = chosenOf(filters, f.key);
  const many = f.kind === "list";
  const sub = [f.rows < shape.total ? `Sent for ${count(f.rows)} of ${count(shape.total)} findings` : "", many ? "A finding can count more than once" : ""].filter(Boolean).join(". ");
  const row = (m: Mark) => {
    const on = chosen.includes(m.value);
    const text = valueText(f, m.value);
    return (
      <button key={m.value} type="button" aria-pressed={on} data-search-row="" onClick={() => onFilters(toggle(filters, f.key, m.value))} title={`${text}: ${count(m.n)}`} className="ar-hover-raised"
        style={{ display: "grid", gridTemplateColumns: "minmax(0,min(42%,220px)) minmax(0,1fr) auto", alignItems: "center", gap: 12, width: "100%", minHeight: 28, padding: "4px 18px", textAlign: "left", fontSize: 12.5, background: on ? "var(--ar-selected)" : undefined }}>
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cutText(text, 80)}</span>
        <Bar h={8} value={m.n / most} color={on ? "var(--ar-accent)" : colorOf(f, m.value)} style={{ background: "transparent" }} transition={false} />
        <span style={{ minWidth: 34, textAlign: "right", color: "var(--ar-text2)", fontVariantNumeric: "tabular-nums" }}>{count(m.n)}</span>
      </button>
    );
  };
  return (
    <Card as="section" aria-label={f.label} data-chart={f.key}>
      <CardHead title={f.label} sub={sub || undefined} />
      <div style={{ padding: "8px 0" }}>
        {chart.marks.slice(0, CHART_BARS).map(row)}
        {chart.marks.length > CHART_BARS && <span style={{ display: "block", padding: "6px 18px 2px" }}><Button h={28} aria-haspopup="dialog" onClick={() => setAll(true)}>{`More (${chart.marks.length - CHART_BARS})`}</Button></span>}
      </div>
      {all && (
        <SearchDialog title={f.label} label={`Search ${f.label}`} placeholder="Search the values" onClose={() => setAll(false)} count={(q) => ({ shown: chart.marks.filter((m) => matches(q, valueText(f, m.value))).length, total: chart.marks.length })}>
          {(q) => chart.marks.filter((m) => matches(q, valueText(f, m.value))).map(row)}
        </SearchDialog>
      )}
    </Card>
  );
}
