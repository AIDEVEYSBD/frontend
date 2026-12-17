"use client";

import { useEffect, useMemo, useState } from "react";
import { Button, Mono, Tag } from "../../ui";
import { Field } from "../../forms";
import { Pick } from "../../select";
import { DrillModal } from "../../drill";
import { ALL_ROWS_CAP, changeRow, pendingOf, readAllRows, sentenceOf, type EditorColumn, type EditorRow, type EditorTable, type Read, type ScopeValue } from "@/lib/api/access-ui";
import { Answered, Problem } from "../parts";
import { flatten, nestedLine, scopeForest, scopePath, sentText, typeGroups } from "../logic";
import { asScopeValues, may, refId, reparentChoices, rowLabel } from "./logic";
import { ReasonField, useReason } from "./reason";

/**
 * The scope values as a tree beside their grid: each type, its top values, and every value's children (a country
 * under its region, whatever its type). A value moves to another parent through a picker that never offers the value
 * itself or anything under it; the service refuses a cycle anyway (409).
 */

const TOP = "__top__";

export function ScopeTreePane({ table, types, parentColumn, tick, onChanged }: { table: EditorTable; types?: EditorTable; parentColumn: EditorColumn; tick: number; onChanged: (text: string) => void }) {
  const [read, setRead] = useState<Read<{ rows: EditorRow[]; complete: boolean }> | null>(null);
  const [typeNames, setTypeNames] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    if (types) readAllRows(types).then((r) => live && r.state === "ok" && setTypeNames(scopeTypeNames(r.data.rows)));
    return () => {
      live = false;
    };
  }, [types, tick]);
  const [moving, setMoving] = useState<EditorRow | null>(null);
  const typeColumn = table.columns.find((c) => (c.reference && /(^|_)scope_types$/.test(c.reference.table)) || c.name === "type")?.name ?? null;
  useEffect(() => {
    let live = true;
    readAllRows(table).then((r) => live && setRead(r));
    return () => {
      live = false;
    };
  }, [table, tick]);
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-label="Scope tree" data-tree>
      <div className="border-b border-line bg-raise/40 px-3 py-2 text-[12px] font-semibold text-fg">Tree</div>
      <div className="p-2">
        <Answered read={read} what="The tree could not be read" compact>
          {(page) => {
            const live = page.rows.filter((r) => !r.retiredAt);
            const values = asScopeValues(live, parentColumn.name, typeColumn);
            return (
              <>
                {!page.complete && <p className="px-1 pb-1 text-[11px] text-err">Only the first {ALL_ROWS_CAP} values are drawn.</p>}
                <Tree types={typeNames} values={values} rows={live} canMove={may(table, "update") && parentColumn.editable} onMove={setMoving} />
              </>
            );
          }}
        </Answered>
      </div>
      {moving && read?.state === "ok" && (
        <MoveDialog
          table={table}
          row={moving}
          parentColumn={parentColumn}
          values={asScopeValues(
            read.data.rows.filter((r) => !r.retiredAt),
            parentColumn.name,
            typeColumn,
          )}
          onClose={() => setMoving(null)}
          onDone={(text) => {
            setMoving(null);
            onChanged(text);
          }}
        />
      )}
    </section>
  );
}

/** The names of live scope types from the `scope_types` rows (the `name` column, else the row's ref). */
export function scopeTypeNames(rows: readonly EditorRow[]): string[] {
  return rows.filter((r) => !r.retiredAt).map((r) => (typeof r.values.name === "string" && r.values.name ? r.values.name : r.ref)).filter(Boolean);
}

export function Tree({ types = [], values, rows, canMove, onMove }: { types?: readonly string[]; values: ScopeValue[]; rows: EditorRow[]; canMove: boolean; onMove: (r: EditorRow) => void }) {
  const { roots, broken } = useMemo(() => scopeForest(values), [values]);
  const byType = useMemo(() => typeGroups(types, roots), [types, roots]);
  const rowOf = new Map(rows.map((r) => [r.ref, r]));
  if (!values.length && !types.length) return <p className="px-2 py-1 text-[12px] text-dim">No scope value is defined.</p>;
  return (
    <div className="flex flex-col gap-2">
      {byType.map(([type, nodes]) => (
        <div key={type} className="flex flex-col">
          <span className="px-1 py-1 text-[10.5px] font-semibold tracking-wide text-faint uppercase">{type}</span>
          {!nodes.length && <span className="px-2 text-[11.5px] text-dim" data-nested={type}>{nestedLine(type, values)}</span>}
          {flatten(nodes).map((n) => {
            const row = rowOf.get(n.value.id);
            const locked = Boolean(row?.protectedReason);
            return (
              <div key={n.value.id} className="flex items-center gap-1.5 rounded-sm py-0.5 pr-1 hover:bg-raise/50" style={{ paddingLeft: 4 + n.depth * 16 }} data-node={n.value.ref}>
                {n.depth > 0 && <span className="text-faint">└</span>}
                <span className="min-w-0 truncate text-[12px] text-fg">{n.value.label ?? n.value.value}</span>
                <Mono className="truncate text-[10.5px] text-faint">{n.value.ref}</Mono>
                {broken.includes(n.value.id) && <Tag tone="err">parent missing</Tag>}
                <span className="grow" />
                {canMove && row && !locked && (
                  <Button size="sm" variant="solid" tone="neutral" onClick={() => onMove(row)}>
                    Move
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function MoveDialog({ table, row, parentColumn, values, onClose, onDone }: { table: EditorTable; row: EditorRow; parentColumn: EditorColumn; values: ScopeValue[]; onClose: () => void; onDone: (text: string) => void }) {
  const { reason, used } = useReason();
  const current = refId(row.values[parentColumn.name]);
  const [parent, setParent] = useState<string>(current ?? TOP);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const me = values.find((v) => v.id === row.ref);
  const options = [
    { value: TOP, label: "Top of the tree (no parent)" },
    ...reparentChoices(values, row.ref).map((v) => ({ value: v.id, label: `${scopePath(v.id, values).join(" › ")} (${v.ref})` })),
  ];
  const go = async () => {
    setBusy(true);
    setProblem("");
    const r = await changeRow(table.name, row.id, { values: { [parentColumn.name]: parent === TOP ? null : parent }, version: row.version, reason });
    setBusy(false);
    if (r.state === "ok") {
      used();
      const waiting = pendingOf(r.data);
      onDone(waiting ? sentText(waiting) : `Moved ${me?.ref ?? rowLabel(row.values, row.id)}.`);
    } else setProblem(sentenceOf(r));
  };
  return (
    <DrillModal title={`Move ${me?.ref ?? rowLabel(row.values, row.id)}`} subtitle="Grants at its new parent will cover it and everything under it." size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-dialog="move">
        <Field label="New parent">
          <Pick size="md" value={parent} onChange={setParent} options={options} aria-label="New parent" />
        </Field>
        <ReasonField />
        {problem && <Problem message={problem} />}
        <span className="flex justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" loading={busy} disabled={parent === (current ?? TOP)} onClick={go}>
            Move
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
