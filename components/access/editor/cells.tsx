"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Tag } from "../../ui";
import { readRows, sentenceOf, type EditorColumn, type EditorRow, type EditorTable } from "@/lib/api/access-ui";
import { acceptsWithin, addToList, editText, listOf, parseCell, removeFromList, rowLabel, sameList, withinOf } from "./logic";

/**
 * Editing one cell in place: a text, number or date field, a yes/no or choice list, a searchable picker for a
 * reference, or a list of several values (chips to remove, a picker to add, then Save). Enter or leaving a single
 * field commits, Escape cancels. The service's refusal shows under the field.
 */

const fieldClass =
  "h-7 w-full min-w-[120px] rounded-sm border bg-field px-2 text-[12px] text-fg focus:outline-none focus-visible:border-fg focus-visible:ring-2 focus-visible:ring-fg/15";

export function CellEditor({
  column,
  value,
  row,
  tables,
  busy,
  problem,
  note,
  onCommit,
  onCancel,
}: {
  column: EditorColumn;
  value: unknown;
  /** The row's other values, for a reference picker limited to the row's own app (`within`). */
  row: Record<string, unknown>;
  tables: readonly EditorTable[];
  busy: boolean;
  /** The service's (or the field's own) reason the value was refused. */
  problem: string | null;
  /** One line shown at Save for a list edit with a side effect (a grant's scopes reissue the grant). */
  note?: string;
  onCommit: (parsed: unknown) => void;
  onCancel: () => void;
}) {
  if (column.type === "list") return <ListCellEditor column={column} value={value} row={row} tables={tables} busy={busy} problem={problem} note={note} onCommit={onCommit} onCancel={onCancel} />;
  return <SingleCellEditor column={column} value={value} row={row} tables={tables} busy={busy} problem={problem} onCommit={onCommit} onCancel={onCancel} />;
}

function SingleCellEditor({
  column,
  value,
  row,
  tables,
  busy,
  problem,
  onCommit,
  onCancel,
}: {
  column: EditorColumn;
  value: unknown;
  row: Record<string, unknown>;
  tables: readonly EditorTable[];
  busy: boolean;
  problem: string | null;
  onCommit: (parsed: unknown) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(() => editText(value, column.type));
  const [own, setOwn] = useState<string | null>(null);
  /* The text last sent. Disabling the field while it is sent blurs it, and a blur must not send the same change twice. */
  const sent = useRef<string | null>(null);
  const commit = (raw: string) => {
    if (busy || sent.current === raw) return;
    const p = parseCell(raw, column);
    if ("problem" in p) {
      setOwn(p.problem);
      return;
    }
    setOwn(null);
    sent.current = raw;
    onCommit(p.value);
  };
  /* A refusal leaves the field open: the same text may be sent again once changed back or fixed. */
  useEffect(() => {
    if (problem) sent.current = null;
  }, [problem]);
  const shown = own ?? problem;
  const border = shown ? "border-err" : "border-line-strong";
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onCancel();
    }
  };
  let control;
  if (column.reference) {
    const target = tables.find((t) => t.name === column.reference?.table) ?? null;
    control = (
      <RefPicker
        table={target}
        valueColumn={column.reference.value}
        display={column.reference.display}
        within={withinOf(column, row)}
        value={text}
        disabled={busy}
        onPick={(v) => commit(v)}
        onCancel={onCancel}
        invalid={Boolean(shown)}
      />
    );
  } else if (column.type === "boolean" || column.type === "choice") {
    const options = column.type === "boolean" ? ["yes", "no"] : (column.choices ?? []).map((c) => c.value);
    control = (
      <select
        autoFocus
        aria-label={column.label}
        disabled={busy}
        className={`${fieldClass} ${border}`}
        value={text}
        onKeyDown={keys}
        onChange={(e) => {
          setText(e.target.value);
          commit(e.target.value);
        }}
        onBlur={onCancel}
      >
        {!column.required && <option value="">(none)</option>}
        {column.required && text === "" && <option value="">choose…</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  } else {
    const type = column.type === "date" || column.type === "datetime" || column.type === "timestamp" ? "date" : column.type === "number" || column.type === "integer" ? "number" : "text";
    control = (
      <input
        autoFocus
        aria-label={column.label}
        type={type}
        disabled={busy}
        className={`${fieldClass} ${border}`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          keys(e);
          if (e.key === "Enter") {
            e.preventDefault();
            commit(text);
          }
        }}
        onBlur={() => {
          if (busy || sent.current !== null) return;
          if (text === editText(value, column.type)) onCancel();
          else commit(text);
        }}
      />
    );
  }
  return (
    <span className="flex flex-col gap-1">
      {control}
      {shown && (
        <span role="alert" className="max-w-[320px] text-[11px] leading-snug text-err">
          {shown}
        </span>
      )}
    </span>
  );
}

/**
 * A searchable picker over another table's rows, asked of the service as the person types (retired rows are not
 * offered). Choosing a row commits the value references hold (its `valueColumn`, usually `ref`).
 */
export function RefPicker({
  table,
  valueColumn,
  display,
  value,
  within = null,
  exclude = [],
  disabled,
  invalid,
  onPick,
  onCancel,
}: {
  table: EditorTable | null;
  valueColumn: string;
  display: string | null;
  value: string;
  /** Offer only rows that share this column's value with the edited row (a role's own app). */
  within?: { column: string; value: string | null } | null;
  /** Values already chosen (a list's elements): not offered again. */
  exclude?: readonly string[];
  disabled?: boolean;
  invalid?: boolean;
  onPick: (id: string) => void;
  onCancel?: () => void;
}) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ rows: EditorRow[] } | { problem: string } | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const withinColumn = within?.column ?? null;
  const withinValue = within?.value ?? null;
  const waiting = withinColumn !== null && withinValue === null;
  useEffect(() => {
    if (!table || waiting) return;
    let live = true;
    const t = setTimeout(async () => {
      const filters = withinColumn && withinValue ? { [withinColumn]: withinValue } : undefined;
      const r = await readRows(table, { limit: 30, q, filters });
      if (!live) return;
      const rule = withinColumn ? { column: withinColumn, value: withinValue } : null;
      if (r.state === "ok") setFound({ rows: r.data.rows.filter((row) => !row.retiredAt && acceptsWithin(rule, row.values)) });
      else setFound({ problem: sentenceOf(r) });
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [table, q, waiting, withinColumn, withinValue]);
  if (!table) return <span className="text-[11px] text-err">The service lists no table for this reference.</span>;
  if (waiting) return <span className="text-[11px] text-dim">Choose the {withinColumn} first.</span>;
  const offered = found && "rows" in found ? found.rows.filter((r) => !exclude.includes(String(r.values[valueColumn] ?? r.id))) : [];
  return (
    <span
      ref={box}
      className="relative flex flex-col"
      onBlur={(e) => {
        if (onCancel && !box.current?.contains(e.relatedTarget as Node | null)) onCancel();
      }}
    >
      <input
        autoFocus
        type="search"
        aria-label={`Search ${table.label}`}
        placeholder={`Search ${table.label.toLowerCase()}`}
        disabled={disabled}
        className={`${fieldClass} ${invalid ? "border-err" : "border-line-strong"}`}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && onCancel) {
            /* Close only this picker: a list editor around it keeps its unsaved chips. */
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      <span role="listbox" aria-label={`${table.label} to choose from`} className="absolute top-8 left-0 z-30 flex max-h-[220px] w-[280px] flex-col overflow-y-auto rounded-md border border-line bg-surface p-1 elev-3">
        {!found && <span className="px-2 py-1 text-[11.5px] text-faint">Reading…</span>}
        {found && "problem" in found && <span className="px-2 py-1 text-[11.5px] text-err">{found.problem}</span>}
        {found && "rows" in found && !offered.length && <span className="px-2 py-1 text-[11.5px] text-dim">{found.rows.length ? "Every match is already chosen." : "No row matches."}</span>}
        {found &&
          "rows" in found &&
          offered.map((r) => {
            const held = String(r.values[valueColumn] ?? r.id);
            return (
              <button
                key={r.id}
                type="button"
                role="option"
                aria-selected={held === value}
                className={`focusable cursor-pointer rounded-sm px-2 py-1 text-left text-[12px] hover:bg-raise ${held === value ? "bg-raise font-medium" : ""}`}
                /* Keep focus in the search box: a browser that does not focus a clicked button (Safari) would
                   otherwise blur the picker, and close it, before the click lands. */
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onPick(held)}
              >
                {rowLabel(r.values, held, display)}
              </button>
            );
          })}
      </span>
    </span>
  );
}

/**
 * Several values in one cell (a role's actions, a grant's scopes), edited as chips: each chip has a remove button and
 * the picker adds one more. It starts from the current list, so an edit never replaces the list with one value.
 */
export function ListField({
  column,
  value,
  row,
  tables,
  disabled,
  onChange,
}: {
  column: EditorColumn;
  value: readonly string[];
  row: Record<string, unknown>;
  tables: readonly EditorTable[];
  disabled?: boolean;
  onChange: (next: string[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState("");
  const ref = column.reference;
  const target = ref ? (tables.find((t) => t.name === ref.table) ?? null) : null;
  return (
    <span className="flex min-w-[200px] flex-col gap-1.5" data-list={column.name}>
      <span className="flex flex-wrap items-center gap-1">
        {!value.length && <span className="text-[11px] text-faint">none</span>}
        {value.map((v) => (
          <span key={v} className="inline-flex items-center gap-0.5" data-chip={v}>
            <Tag>{v}</Tag>
            <button
              type="button"
              disabled={disabled}
              aria-label={`Remove ${v}`}
              className="focusable inline-flex size-5 cursor-pointer items-center justify-center rounded-sm bg-err text-[11px] font-semibold text-on-solid disabled:opacity-50"
              onClick={() => onChange(removeFromList(value, v))}
            >
              ×
            </button>
          </span>
        ))}
      </span>
      {ref ? (
        adding ? (
          <RefPicker
            table={target}
            valueColumn={ref.value}
            display={ref.display}
            within={withinOf(column, row)}
            exclude={value}
            value=""
            disabled={disabled}
            onPick={(v) => {
              onChange(addToList(value, v));
              setAdding(false);
            }}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <span>
            <Button size="sm" variant="solid" tone="neutral" disabled={disabled} onClick={() => setAdding(true)}>
              Add {column.label.toLowerCase()}
            </Button>
          </span>
        )
      ) : (
        <span className="flex items-center gap-1.5">
          <input
            aria-label={`Add to ${column.label}`}
            disabled={disabled}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onChange(addToList(value, typed));
                setTyped("");
              }
            }}
            className={`${fieldClass} border-line-strong`}
          />
          <Button
            size="sm"
            variant="solid"
            tone="neutral"
            disabled={disabled || !typed.trim()}
            onClick={() => {
              onChange(addToList(value, typed));
              setTyped("");
            }}
          >
            Add
          </Button>
        </span>
      )}
    </span>
  );
}

/** A list cell in place: the chips, then Cancel and Save. Save sends the whole new list, built from the current one. */
function ListCellEditor({
  column,
  value,
  row,
  tables,
  busy,
  problem,
  note,
  onCommit,
  onCancel,
}: {
  column: EditorColumn;
  value: unknown;
  row: Record<string, unknown>;
  tables: readonly EditorTable[];
  busy: boolean;
  problem: string | null;
  note?: string;
  onCommit: (list: string[]) => void;
  onCancel: () => void;
}) {
  const [start] = useState(() => listOf(value));
  const [list, setList] = useState<string[]>(start);
  const unchanged = sameList(list, start);
  return (
    <span
      className="flex flex-col gap-1.5"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) {
          e.preventDefault();
          onCancel();
        }
      }}
    >
      <ListField column={column} value={list} row={row} tables={tables} disabled={busy} onChange={setList} />
      {note && !unchanged && <span className="max-w-[320px] text-[11px] text-dim">{note}</span>}
      {problem && (
        <span role="alert" className="max-w-[320px] text-[11px] leading-snug text-err">
          {problem}
        </span>
      )}
      <span className="flex gap-1.5">
        <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="solid" tone="ink" loading={busy} disabled={unchanged} onClick={() => onCommit(list)}>
          Save
        </Button>
      </span>
    </span>
  );
}
