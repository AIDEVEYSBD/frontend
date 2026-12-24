"use client";

import type { ResultRow, ShapeField } from "@/lib/api/results-view";
import { stamp } from "@/lib/when";
import { MiddleName, TagList } from "../../kit/meta";
import { Chip, MONO, SevChip } from "../../kit/primitives";
import { groupOf } from "./rules";
import { count, cutText, numberText, severityOf, toneOf, valueText, wordText, yesNo } from "./words";

const TEXT_MOST = 160;

/** The value of a field in a row; undefined when it wasn't sent. */
export function valueIn(row: ResultRow, key: string): unknown {
  if (key === "saros.status") return row.status ?? undefined;
  if (key === "saros.runs") return row.seen?.runs;
  if (key === "saros.first_seen") return row.seen?.first;
  if (key === "saros.last_seen") return row.seen?.last;
  return Object.hasOwn(row.fields, key) ? (row.fields[key] ?? undefined) : undefined;
}

/** "app/search.py:88": the place with its line, unless the place names one itself. */
export function placeText(row: ResultRow, f: ShapeField): string {
  const place = String(valueIn(row, f.key));
  const line = f.line ? valueIn(row, f.line) : undefined;
  return (typeof line === "number" || typeof line === "string") && !/:\d+$/.test(place) ? `${place}:${line}` : place;
}

/** A word that carries a judgement: the console's colours for the words it knows, neutral for the others. */
export function Word({ value, field }: { value: string; field: ShapeField }) {
  const sev = groupOf(field) === "severity" ? severityOf(value) : null;
  if (sev) return <SevChip sev={sev} style={{ width: "fit-content" }} />;
  return (
    <Chip tone={toneOf(value)} title={value} style={{ maxWidth: "100%", width: "fit-content" }}>
      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{cutText(valueText(field, value), 40)}</span>
    </Chip>
  );
}

const itemText = (v: unknown): string => (typeof v === "object" && v !== null ? JSON.stringify(v) : String(v));

/** One value in the table: short, on one or two lines, never a link (the row itself opens the finding, and links are in there). */
export function Cell({ row, field }: { row: ResultRow; field: ShapeField }) {
  const v = valueIn(row, field.key);
  if (v === undefined || v === "")
    return (
      <span style={{ color: "var(--ar-text3)" }}>
        <span aria-hidden="true">–</span>
        <span className="ar-sr">not sent</span>
      </span>
    );
  if (Array.isArray(v)) return <TagList tags={[...new Set(v.map((x) => cutText(itemText(x), 28)))]} max={2} label={field.label} />;
  if (typeof v === "object") return <Clamp text={JSON.stringify(v)} mono />;
  if (typeof v === "boolean") return <>{yesNo(v)}</>;
  const g = groupOf(field);
  if (typeof v === "string" && (g === "severity" || g === "judged" || field.key === "saros.status")) return <Word value={v} field={field} />;
  if (field.kind === "date" && !field.mixed) return <span style={{ fontVariantNumeric: "tabular-nums" }}>{stamp(String(v)) || String(v)}</span>;
  if (typeof v === "number") return <span style={{ fontVariantNumeric: "tabular-nums" }}>{field.key === "saros.runs" ? count(v) : numberText(v, field)}</span>;
  if (field.kind === "place" || field.kind === "link") return <span style={{ display: "block", minWidth: 0, fontFamily: MONO, fontSize: 11.5 }}><MiddleName name={cutText(placeText(row, field), 400)} wrapOnPhones={false} /></span>;
  return <Clamp text={field.kind === "word" ? wordText(String(v), field) : String(v)} />;
}

export function Clamp({ text, mono, strong }: { text: string; mono?: boolean; strong?: boolean }) {
  const cut = cutText(text, TEXT_MOST);
  return (
    <span title={cut === text && text.length < 60 ? undefined : cutText(text, 600)} style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere", fontFamily: mono ? MONO : undefined, fontSize: mono ? 11.5 : undefined, fontWeight: strong ? 500 : undefined }}>
      {cut}
    </span>
  );
}
