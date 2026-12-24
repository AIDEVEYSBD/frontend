"use client";

import { useMemo, useState } from "react";
import type { ResultRow, RowPage, Shape, ShapeField } from "@/lib/api/results-view";
import { findingStatusMeta } from "../../finding-marks";
import { useViewport } from "../../kit/hooks";
import { Pagination } from "../../kit/Pagination";
import { Button, Card, Chevron, Chip, SelectBox, TableHead } from "../../kit/primitives";
import { SearchDialog, matches } from "../../kit/SearchDialog";
import { Cell, Clamp, valueIn } from "./cell";
import { COLUMNS_CHOSEN_MOST, choosable, columnsOf, groupOf, inTitle } from "./rules";
import { FindingRow, ProvenOn, RUNTIME } from "./proven";
import { count, cutText, toneOf } from "./words";

export const PER_PAGE = 25;

const WIDTH: Partial<Record<ReturnType<typeof groupOf>, string>> = { title: "minmax(180px,2.2fr)", severity: "86px", judged: "minmax(92px,.8fr)", place: "minmax(110px,1.2fr)", number: "minmax(64px,.5fr)", date: "minmax(130px,.8fr)" };
const widthOf = (f: ShapeField): string => (f.key === RUNTIME ? "minmax(150px,.9fr)" : f.key === "saros.runs" ? "64px" : f.kind === "yesno" ? "minmax(64px,.5fr)" : (WIDTH[groupOf(f)] ?? "minmax(100px,1fr)"));
const right = (f: ShapeField) => f.kind === "number" && !f.mixed;
/** A list, records or an object have no order to sort by. */
const sortable = (f: ShapeField) => f.kind !== "list" && f.kind !== "data" && f.key !== "saros.status";

/** The next order when a heading is pressed: worst, newest and biggest first, words from A; then the other way. */
export function nextSort(now: string, f: ShapeField): string {
  const down = f.ranked || f.kind === "number" || f.kind === "date";
  const first = down ? `-${f.key}` : f.key;
  return now === first ? (down ? f.key : `-${f.key}`) : first;
}
const headOf = (f: ShapeField) => (f.key === "title" ? "Finding" : f.key === "saros.runs" ? "Runs" : f.label);

/* The person's own columns per tool, for as long as the console is open; another run of the tool keeps them. */
const kept = new Map<string, string[]>();

export function Findings({ shape, page, busy, sort, onSort, onPage, onOpen, onRun, open }: { shape: Shape; page: RowPage; busy: boolean; sort: string; onSort: (s: string) => void; onPage: (n: number) => void; onOpen: (r: ResultRow) => void; onRun?: (run: string) => void; open: string | null }) {
  const [chosen, setChosen] = useState<string[] | null>(() => kept.get(shape.tool.id) ?? null);
  const [choosing, setChoosing] = useState(false);
  const { narrow } = useViewport();
  // Judged once per run, by the first rows read, so that paging and filters never move the columns.
  const of = `${page.tool.id} ${page.run?.id ?? page.selection}`;
  const [said, setSaid] = useState(() => ({ of, rows: page.rows.length, ...inTitle(page.rows, shape.fields) }));
  if (said.of !== of || (!said.rows && page.rows.length)) setSaid({ of, rows: page.rows.length, ...inTitle(page.rows, shape.fields) });
  const standard = useMemo(() => columnsOf(shape, said.keys), [shape, said.keys]);
  const can = useMemo(() => choosable(shape), [shape]);
  const title = standard.find((f) => f.key === "title");
  const others = (chosen ? chosen.flatMap((k) => can.find((f) => f.key === k) ?? []) : standard.filter((f) => f.key !== "title"));
  const pick = (keys: string[] | null) => {
    if (keys) kept.set(shape.tool.id, keys);
    else kept.delete(shape.tool.id);
    setChosen(keys);
  };
  const keys = others.map((f) => f.key);
  const cols = title ? [title, ...others] : others;
  // The title keeps its place without being asked for: a finding that sent none is named by its id.
  // Beside the runtime result; where that has no column, beside the first one there is.
  const beside = Math.max(0, others.findIndex((f) => f.key === RUNTIME));
  // The column that carries "Proven on" is as wide as the button.
  const template = [...(title ? [] : [WIDTH.title]), ...cols.map((f) => (f === others[beside] && page.rows.some((r) => r.proven_on) ? "minmax(150px,.9fr)" : widthOf(f)))].join(" ");
  const min = 200 + others.length * 100;
  const from = page.matching ? (page.page - 1) * page.limit + 1 : 0;
  const status = shape.fields.some((f) => f.key === "saros.status") && !keys.includes("saros.status");
  const name = (r: ResultRow) => (
    <span style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <Clamp text={typeof r.fields.title === "string" ? r.fields.title : r.id} strong />
      {said.plain && !keys.includes("summary") && typeof r.fields.summary === "string" && <Below text={r.fields.summary} />}
      {status && r.status && <Chip tone={toneOf(r.status)} style={{ width: "fit-content" }}>{findingStatusMeta(r.status).label}</Chip>}
    </span>
  );
  return (
    <Card as="section" aria-label="Findings" aria-busy={busy} style={{ minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, padding: "10px 16px", borderBottom: "1px solid var(--ar-line)" }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Findings</h2>
        <span role="status" style={{ fontSize: 11.5, color: "var(--ar-text3)" }}>{busy ? "Reading…" : ""}</span>
        <span style={{ marginLeft: "auto" }} />
        {can.length > 0 && <Button h={30} aria-haspopup="dialog" onClick={() => setChoosing(true)}>Columns</Button>}
      </div>
      {narrow ? (
        page.rows.map((r) => (
          <FindingRow key={r.id} row={r} template="minmax(0,1fr)" current={open === r.id} onOpen={() => onOpen(r)} onRun={onRun} style={{ gap: 8, padding: "12px 16px" }} head={name(r)}>
            <ProvenOn row={r} onRun={onRun} />
            <span style={{ display: "grid", gridTemplateColumns: "minmax(70px,max-content) minmax(0,1fr)", gap: "4px 12px", alignItems: "center", fontSize: 12.5 }}>
              {others.filter((f) => valueIn(r, f.key) !== undefined).map((f) => (
                <span key={f.key} style={{ display: "contents" }}>
                  <span style={{ maxWidth: 130, fontSize: 11.5, color: "var(--ar-text3)" }}>{headOf(f)}</span>
                  <span style={{ minWidth: 0 }}><Cell row={r} field={f} /></span>
                </span>
              ))}
            </span>
          </FindingRow>
        ))
      ) : (
        <div role="region" aria-label="Table of findings" tabIndex={0} style={{ overflowX: "auto" }}>
          <div style={{ minWidth: min }}>
            <TableHead template={template} cols={[...(title ? [] : [{ label: "Finding" }]), ...cols.map((f) => ({ label: <Sorter field={f} sort={sort} onSort={onSort} />, align: right(f) ? ("right" as const) : undefined }))]} />
            {page.rows.map((r) => (
              <FindingRow key={r.id} row={r} template={template} current={open === r.id} onOpen={() => onOpen(r)} onRun={onRun} style={{ fontSize: 12.5, minHeight: 44 }} head={name(r)}>
                {others.map((f, i) => (
                  <span key={f.key} style={{ minWidth: 0, textAlign: right(f) ? "right" : undefined }}>
                    <Cell row={r} field={f} />
                    {r.proven_on && i === beside && <span style={{ display: "block", marginTop: 5 }}><ProvenOn row={r} onRun={onRun} /></span>}
                  </span>
                ))}
              </FindingRow>
            ))}
          </div>
        </div>
      )}
      <Pagination style={{ padding: "10px 16px" }} paged={{ page: page.page, pages: page.pages, total: page.matching, from, to: from ? from + page.rows.length - 1 : 0 }} onPage={onPage} noun={page.matching === 1 ? "finding" : "findings"} label="Pages of findings" />
      {choosing && (
        <SearchDialog title="Columns" label="Search the fields" placeholder="Search the fields" onClose={() => setChoosing(false)}
          count={(q) => ({ shown: can.filter((f) => matches(q, f.label)).length, total: can.length })}
          foot={<Button variant="ghost" onClick={() => pick(null)} disabled={!chosen}>Back to the usual ones</Button>}>
          {(q) => (
            <>
              {shape.fields_more > 0 && <p style={{ margin: 0, padding: "10px 14px", fontSize: 11.5, color: "var(--ar-text3)" }}>{`${count(shape.fields_more)} more fields are in the findings and the export.`}</p>}
              {can.filter((f) => matches(q, f.label)).map((f) => {
                const on = keys.includes(f.key);
                const full = !on && keys.length >= COLUMNS_CHOSEN_MOST - 1;
                const flip = () => !full && pick(on ? keys.filter((k) => k !== f.key) : [...keys, f.key]);
                return (
                  <div key={f.key} onClick={flip} title={full ? `At most ${COLUMNS_CHOSEN_MOST} columns: take one off first` : undefined} className="ar-hover-raised" style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 36, padding: "6px 14px", borderBottom: "1px solid var(--ar-raised)", cursor: full ? "not-allowed" : "pointer", fontSize: 12.5, opacity: full ? 0.55 : 1 }}>
                    <span onClick={(e) => e.stopPropagation()} style={{ display: "inline-flex" }}><SelectBox checked={on} onToggle={flip} label={f.label} /></span>
                    <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{f.label}</span>
                    <span style={{ fontSize: 11.5, color: "var(--ar-text3)" }}>{f.rows >= shape.total ? "in every finding" : `in ${count(f.rows)} of ${count(shape.total)}`}</span>
                  </div>
                );
              })}
            </>
          )}
        </SearchDialog>
      )}
    </Card>
  );
}

/** One line of the summary under a title that many findings share. */
const Below = ({ text }: { text: string }) => <span title={cutText(text, 600)} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 11.5, color: "var(--ar-text3)" }}>{cutText(text, 240)}</span>;

function Sorter({ field, sort, onSort }: { field: ShapeField; sort: string; onSort: (s: string) => void }) {
  const text = headOf(field);
  if (!sortable(field)) return <>{text}</>;
  const on = sort.replace(/^-/, "") === field.key;
  return (
    <button type="button" onClick={() => onSort(nextSort(sort, field))} aria-label={`Sort by ${text}${on ? (sort.startsWith("-") ? ", now descending" : ", now ascending") : ""}`} style={{ display: "inline-flex", alignItems: "center", gap: 4, maxWidth: "100%", fontSize: 11, fontWeight: on ? 600 : 500, color: on ? "var(--ar-text)" : "inherit", textAlign: "inherit" }}>
      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{text}</span>
      {on && <Chevron dir={sort.startsWith("-") ? "down" : "up"} size={9} />}
    </button>
  );
}
