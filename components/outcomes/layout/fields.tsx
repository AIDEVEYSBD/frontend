"use client";

import type { ReactNode } from "react";
import type { ResultRow, ShapeField } from "@/lib/api/results-view";
import { stamp } from "@/lib/when";
import { SafeLink } from "../../safe-link";
import { Tag } from "../../kit/meta";
import { MONO } from "../../kit/primitives";
import { Word, valueIn } from "./cell";
import { groupOf, opaque } from "./rules";
import { ProvenOn, RUNTIME } from "./proven";
import { isCode, labelOfKey, lastWord, numberText, wordText, yesNo } from "./words";

/** Everything a tool sent for one finding, field by field. Text is only ever text: nothing in it is run, rendered or followed. */

type Known = Pick<ShapeField, "key" | "label" | "kind"> & Partial<ShapeField>;
const LONG = 200;
const LIST_MOST = 60;
const flat = (v: unknown): v is string | number | boolean => typeof v === "string" || typeof v === "number" || typeof v === "boolean";
const isBlock = (f: Known, v: unknown): boolean => (typeof v === "string" ? v.length > LONG || v.includes("\n") || (isCode(f.label) && v.length > 60) : typeof v === "object" && v !== null && !(Array.isArray(v) && v.every(flat)));

export function FieldValue({ field, value }: { field: Known; value: unknown }): ReactNode {
  const f = field as ShapeField;
  if (value === null || value === undefined || value === "") return <span style={{ color: "var(--ar-text3)" }}>Not sent</span>;
  if (typeof value === "boolean") return yesNo(value);
  if (typeof value === "number") return numberText(value, f);
  if (typeof value === "string") {
    if (field.kind === "date" && !field.mixed) return <span title={value}>{stamp(value) || value}</span>;
    if (field.kind === "link") return <SafeLink href={value} className="underline">{value}</SafeLink>;
    const g = groupOf(f);
    if (g === "severity" || g === "judged") return <Word value={value} field={f} />;
    if (isBlock(field, value)) return isCode(field.label) ? <Pre text={value} /> : <Prose text={value} />;
    if (field.kind === "place" || isCode(field.label)) return <span style={{ fontFamily: MONO, fontSize: 11.5 }}>{value}</span>;
    return field.kind === "word" ? wordText(value, field) : value;
  }
  if (Array.isArray(value) && value.every(flat)) {
    return (
      <span style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
        {value.slice(0, LIST_MOST).map((x, i) => <Tag key={i} style={{ maxWidth: "100%", whiteSpace: "normal", height: "auto", overflowWrap: "anywhere" }}>{typeof x === "boolean" ? yesNo(x) : String(x)}</Tag>)}
        {value.length > LIST_MOST && <span style={{ fontSize: 11.5, color: "var(--ar-text3)" }}>{`and ${value.length - LIST_MOST} more, in the export`}</span>}
      </span>
    );
  }
  if (Array.isArray(value) && value.length <= 40 && value.every((x) => typeof x === "object" && x !== null && !Array.isArray(x) && Object.values(x).every((y) => flat(y) || y === null))) return <Records rows={value as Record<string, unknown>[]} />;
  return <Pre text={JSON.stringify(value, null, 2)} />;
}

/** A list of small records: one entry under the other, each with its own names. */
function Records({ rows }: { rows: Record<string, unknown>[] }) {
  return (
    <ol style={{ margin: 0, padding: 0, listStyle: "none", border: "1px solid var(--ar-line)", borderRadius: 8 }}>
      {rows.map((r, i) => (
        <li key={i} style={{ padding: "8px 12px", borderTop: i ? "1px solid var(--ar-raised)" : undefined }}>
          <List items={Object.entries(r).filter(([, v]) => v !== null && v !== "").map(([k, v]) => ({ key: k, label: labelOfKey(k), body: <span style={{ whiteSpace: "pre-wrap" }}>{typeof v === "boolean" ? yesNo(v) : String(v)}</span> }))} />
        </li>
      ))}
    </ol>
  );
}

const Prose = ({ text }: { text: string }) => <span style={{ display: "block", maxWidth: "86ch", lineHeight: 1.55, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{text}</span>;
export function Pre({ text }: { text: string }) {
  return <pre tabIndex={0} style={{ margin: 0, maxHeight: 320, overflow: "auto", padding: "10px 12px", border: "1px solid var(--ar-line)", borderRadius: 8, background: "var(--ar-code-bg)", fontFamily: MONO, fontSize: 11.5, lineHeight: 1.6, whiteSpace: "pre" }}>{text}</pre>;
}

function List({ items }: { items: { key: string; label: string; body: ReactNode }[] }) {
  return (
    <dl style={{ margin: 0, display: "grid", gridTemplateColumns: "minmax(90px,max-content) minmax(0,1fr)", gap: "7px 16px", fontSize: 12.5 }}>
      {items.map((x) => (
        <div key={x.key} style={{ display: "contents" }}>
          <dt style={{ maxWidth: 190, color: "var(--ar-text3)", overflowWrap: "anywhere" }}>{x.label}</dt>
          <dd style={{ margin: 0, minWidth: 0, overflowWrap: "anywhere" }}>{x.body}</dd>
        </div>
      ))}
    </dl>
  );
}

export const Heading = ({ children }: { children: ReactNode }) => <h3 style={{ margin: 0, fontSize: 12.5, fontWeight: 600 }}>{children}</h3>;

export interface FieldItem {
  field: Known;
  value: unknown;
  after?: ReactNode;
}

/** Short values as a list of names and values, each group sent as one object under its own name; long ones under their own heading after them. */
export function FieldList({ items }: { items: FieldItem[] }) {
  const parentOf = (key: string) => {
    const parts = key.split(".");
    const own = parts[0] === "detail" ? 2 : 1;
    return parts.length > own ? parts.slice(0, own).join(".") : "";
  };
  const size = new Map<string, number>();
  for (const x of items) size.set(parentOf(x.field.key), (size.get(parentOf(x.field.key)) ?? 0) + 1);
  // A sub-object of three fields or more gets its own heading; one or two stand with the rest.
  const homeOf = (key: string) => (parentOf(key) && (size.get(parentOf(key)) ?? 0) > 2 ? parentOf(key) : "");
  const homes = [...new Set(items.map((x) => homeOf(x.field.key)))].sort((a, b) => Number(a !== "") - Number(b !== ""));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {homes.map((home) => {
        const mine = items.filter((x) => homeOf(x.field.key) === home);
        const short = mine.filter((x) => !isBlock(x.field, x.value));
        const long = mine.filter((x) => isBlock(x.field, x.value));
        const name = labelOfKey(home);
        const label = (f: Known) => (home && f.label.toLowerCase().startsWith(`${name.toLowerCase()} `) ? labelOfKey(f.label.slice(name.length + 1)) : f.label);
        return (
          <section key={home || "own"} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {home && <Heading>{name}</Heading>}
            {short.length > 0 && <List items={short.map((x) => ({ key: x.field.key, label: label(x.field), body: x.after ? <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}><FieldValue field={x.field} value={x.value} />{x.after}</span> : <FieldValue field={x.field} value={x.value} /> }))} />}
            {long.map((x) => (
              <div key={x.field.key} style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
                <span style={{ fontWeight: 500, color: "var(--ar-text2)" }}>{label(x.field)}</span>
                <FieldValue field={x.field} value={x.value} />
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

/** What people judge by comes first, then the reason for it; ids and hashes last. */
const weight = (f: ShapeField | undefined): number => (!f ? 2 : opaque(f) ? 3 : groupOf(f) === "judged" ? 0 : lastWord(f.label) === "reason" ? 1 : 2);
const FIRST = ["summary", "recommendation"];

/** The whole of one finding (a row of the contract's part 3b): what it says in prose first, then every other field, in the shape's order. */
export function FindingFields({ row, fields, onRun, without = [] }: { row: ResultRow; fields: ShapeField[]; onRun?: (run: string) => void; /** Keys drawn elsewhere on the same screen. */ without?: string[] }) {
  const known = new Map(fields.map((f) => [f.key, f]));
  const order = new Map(fields.map((f, i) => [f.key, i]));
  const keys = Object.keys(row.fields)
    .filter((k) => k !== "title" && k !== "severity" && !without.includes(k) && valueIn(row, k) !== undefined)
    .sort((a, b) => weight(known.get(a)) - weight(known.get(b)) || (order.get(a) ?? 1e6) - (order.get(b) ?? 1e6));
  // The place for "Proven on", also where the newest run sent no runtime result.
  if (row.proven_on && !keys.includes(RUNTIME)) keys.unshift(RUNTIME);
  const item = (k: string): FieldItem => ({ after: k === RUNTIME && row.proven_on ? <ProvenOn row={row} onRun={onRun} /> : undefined, field: known.get(k) ?? { key: k, label: labelOfKey(k), kind: "text" }, value: valueIn(row, k) });
  const prose = FIRST.filter((k) => keys.includes(k)).map(item);
  const rest = keys.filter((k) => !FIRST.includes(k)).map(item);
  return (
    <div data-finding-fields="" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {prose.map((x) => (
        <section key={x.field.key} style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
          <Heading>{x.field.label}</Heading>
          {typeof x.value === "string" ? <Prose text={x.value} /> : <FieldValue field={x.field} value={x.value} />}
        </section>
      ))}
      {rest.length > 0 && <FieldList items={rest} />}
      {!prose.length && !rest.length && <p style={{ margin: 0, fontSize: 12.5, color: "var(--ar-text3)" }}>The tool sent only the title.</p>}
    </div>
  );
}
