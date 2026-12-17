"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Mono, Tag } from "../../ui";
import { Checkbox, Input, Switch } from "../../forms";
import { changeRow, createRow, entraText, pendingOf, exportRows, fieldOf, isStale, readAllRows, readRows, sentenceOf, type EditorColumn, type EditorRow, type EditorTable, type Read, type RowPage, type User } from "@/lib/api/access-ui";
import { NotAvailable, Problem, useUsers } from "../parts";
import { GrantDialog } from "../grants";
import { NOT_A_USER, WAITING_LINE, isEnvSeedGrant, seedLine, seedShort, sentText, whoIs } from "../logic";
import { CellEditor, ListField, RefPicker } from "./cells";
import { AddColumnDialog, DeleteDialog, HistoryDialog, ImportDialog, RevokeDialog } from "./dialogs";
import { ENTRA_COLUMN, NOT_SORTABLE, SET_ONCE, emptyText, entraColumn, fieldChange, sortable, endedGrantScope, fieldColumn, filterQuery, formatCell, isFieldColumn, isLiveGrant, listOf, may, nextSort, onceLocked, parseCell, readOnlyLine, refLabel, rowLabel, selfReference, shownColumns, writable, type Sort } from "./logic";
import { ReasonInline, useReason } from "./reason";
import { useSession } from "@/lib/use-session";
import { ScopeTreePane } from "./tree";

/**
 * One table of the access model as a spreadsheet: sort, a filter per column, search, columns to show or hide, retired
 * rows behind a switch, cells edited in place, a blank row to add one (a dialog for grants), and per row its history
 * and Delete (or Revoke, for grants). What can be edited, by whom, comes from the service's description of the table.
 */

const PAGE = 50;
const isGrants = (t: EditorTable) => /(^|_)grants$/.test(t.name);
/** Columns of an env-seed grant the service refuses to change (409 `env_seed`): its end and its revocation. */
const ENV_SEED_FIXED = new Set(["expires_at", "revoked"]);
const REISSUE = "Saving reissues the grant: the old one is revoked and a new one made with these scopes.";

type Dialog = { kind: "delete" | "revoke" | "history"; row: EditorRow } | { kind: "import" | "column" | "grant" };

/** Columns the person never edits in place: the service's own bookkeeping. */
const SYSTEM = new Set(["id", "ref", "version", "attributes"]);
type Banner = { tone: "ok" | "err"; text: string; reload?: boolean } | null;

function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function Lock() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden className="shrink-0">
      <rect x="3" y="7" width="10" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/**
 * Labels for reference cells whose display column differs from the value they hold (most hold a readable `ref`
 * already, such as `region:EU`, and need no read). Keyed by column, then by the held value.
 */
function useRefLabels(table: EditorTable, tables: readonly EditorTable[], tick: number): Map<string, Map<string, string>> {
  const [labels, setLabels] = useState<Map<string, Map<string, string>>>(new Map());
  const wanted = useMemo(() => table.columns.filter((c) => c.reference && c.reference.display && c.reference.display !== c.reference.value), [table]);
  useEffect(() => {
    if (!wanted.length) return;
    let live = true;
    Promise.all(
      wanted.map(async (c) => {
        const ref = c.reference as NonNullable<EditorColumn["reference"]>;
        const t = tables.find((x) => x.name === ref.table);
        if (!t) return [c.name, new Map<string, string>()] as const;
        const r = await readAllRows(t, { retired: true });
        return [c.name, new Map(r.state === "ok" ? r.data.rows.map((row) => [String(row.values[ref.value] ?? row.id), rowLabel(row.values, row.id, ref.display)]) : [])] as const;
      }),
    ).then((pairs) => live && setLabels(new Map(pairs)));
    return () => {
      live = false;
    };
  }, [wanted, tables, tick]);
  return labels;
}

/** A grant's recorded actors, shown as the person (raw subject on hover via the cell's title). */
const ACTOR_COLUMNS = new Set(["granted_by", "reviewed_by", "revoked_by"]);

/** An actor cell's text: the user's name, or the raw subject with "not a Saros user" when no user row matches. */
export function actorText(subject: string, users: readonly User[] | null): string {
  const w = whoIs(subject, users);
  return w.known === false ? `${w.raw} · ${NOT_A_USER}` : w.text;
}

export function TableView({ table, tables, onSchema }: { table: EditorTable; tables: readonly EditorTable[]; onSchema: () => void }) {
  const { reason, setReason, used } = useReason();
  const columnsBox = useRef<HTMLSpanElement>(null);
  const [q, setQ] = useState("");
  const [retired, setRetired] = useState(false);
  const [sort, setSort] = useState<Sort>(null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  /* The row's id and version are bookkeeping: hidden until asked for (the `ref` stays, it is how rows name each other). */
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(table.columns.filter((c) => c.name === "id" || c.name === "version").map((c) => c.name)));
  const [choosing, setChoosing] = useState(false);
  const [tick, setTick] = useState(0);
  const [read, setRead] = useState<Read<RowPage> | null>(null);
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState<{ row: string; col: string } | null>(null);
  const [cell, setCell] = useState<{ busy: boolean; problem: string | null }>({ busy: false, problem: null });
  const [draft, setDraft] = useState<Record<string, string | string[]> | null>(null);
  const [draftProblem, setDraftProblem] = useState<{ col: string | null; text: string } | null>(null);
  const [draftRef, setDraftRef] = useState<string | null>(null);
  const [draftBusy, setDraftBusy] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const dq = useDebounced(q);
  const df = useDebounced(filters);

  const canWrite = writable(table);
  const users = useUsers();
  const { session } = useSession();
  const readOnly = readOnlyLine(table, session ? session.permissions.includes("iam") : null);
  const canUpdate = may(table, "update");
  const fieldCols = useMemo(() => table.fields.map((f) => fieldColumn(f, canUpdate, may(table, "create"))), [table, canUpdate]);
  const allCols = useMemo(
    () => [...table.columns.filter((c) => c.name !== "attributes"), ...fieldCols, ...(table.name === "users" ? [entraColumn()] : [])],
    [table.columns, table.name, fieldCols],
  );
  const cols = shownColumns(allCols, hidden);
  const refLabels = useRefLabels(table, tables, tick);
  const tree = selfReference(table);
  const serverFilters = useMemo(() => filterQuery(df), [df]);

  const serverSort = sort;
  const sortKey = sort ? `${sort.dir === "desc" ? "-" : ""}${sort.column}` : "";
  useEffect(() => {
    let live = true;
    readRows(table, { limit: PAGE, q: dq, retired, sort: serverSort, filters: serverFilters }).then((r) => live && setRead(r));
    return () => {
      live = false;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `sortKey` stands for `serverSort`
  }, [table, dq, retired, sortKey, serverFilters, tick]);

  const reload = () => setTick((t) => t + 1);
  const done = (text: string) => {
    used();
    setDialog(null);
    setBanner({ tone: "ok", text });
    reload();
  };

  const loadMore = async () => {
    if (read?.state !== "ok") return;
    setMore(true);
    const page = read.data;
    const r = await readRows(table, { limit: PAGE, q: dq, retired, sort: serverSort, filters: serverFilters, offset: page.rows.length });
    setMore(false);
    if (r.state === "ok") setRead({ state: "ok", data: { rows: [...page.rows, ...r.data.rows], total: r.data.total ?? page.total, offset: page.offset } });
    else setBanner({ tone: "err", text: sentenceOf(r) });
  };

  const valueOf = (row: EditorRow, col: EditorColumn): unknown =>
    col.name === ENTRA_COLUMN ? row.attributes.entra : isFieldColumn(col.name) ? row.attributes[col.name.slice("attributes.".length)] : row.values[col.name];

  const shownText = (row: EditorRow, col: EditorColumn): string => {
    const v = valueOf(row, col);
    if (col.name === ENTRA_COLUMN) return entraText(v);
    if (isGrants(table) && ACTOR_COLUMNS.has(col.name) && typeof v === "string" && v) return actorText(v, users);
    if (col.reference && v !== null && v !== undefined && typeof v !== "object" && !Array.isArray(v)) return refLabels.get(col.name)?.get(String(v)) ?? String(v);
    if (col.reference && v && typeof v === "object" && !Array.isArray(v)) return refLabel(v, col.reference.display) ?? "";
    return formatCell(v, col.type);
  };

  const commit = async (row: EditorRow, col: EditorColumn, value: unknown) => {
    if (cell.busy) return;
    setCell({ busy: true, problem: null });
    const change = isFieldColumn(col.name)
      ? fieldChange(row, col.name, value, reason)
      : { values: { [col.name]: value }, version: row.version, reason };
    const r = await changeRow(table.name, row.id, change);
    if (r.state === "ok") {
      used();
      setCell({ busy: false, problem: null });
      setEditing(null);
      const answered = r.data.row && typeof r.data.row === "object" ? (r.data.row as Record<string, unknown>) : null;
      const waiting = pendingOf(r.data);
      if (waiting) setBanner({ tone: "ok", text: sentText(waiting) });
      else if (answered && answered.id !== undefined && String(answered.id) !== row.id) setBanner({ tone: "ok", text: "Reissued the grant with the new scopes; the old one is revoked." });
      reload();
      return;
    }
    setCell({ busy: false, problem: sentenceOf(r) });
    if (isStale(r)) setBanner({ tone: "err", text: sentenceOf(r), reload: true });
  };

  const createCols = allCols.filter((c) => c.creatable);
  const saveDraft = async () => {
    if (!draft) return;
    const values: Record<string, unknown> = {};
    const attributes: Record<string, unknown> = {};
    for (const c of createCols) {
      const held = draft[c.name];
      if (Array.isArray(held)) {
        if (!held.length && c.required) return setDraftProblem({ col: c.name, text: `${c.label} is required.` });
        if (held.length) values[c.name] = held;
        continue;
      }
      const p = parseCell(held ?? "", c);
      if ("problem" in p) return setDraftProblem({ col: c.name, text: p.problem });
      if (p.value === null) continue;
      if (isFieldColumn(c.name)) attributes[c.name.slice("attributes.".length)] = p.value;
      else values[c.name] = p.value;
    }
    setDraftBusy(true);
    setDraftProblem(null);
    const r = await createRow(table.name, { values, attributes, reason });
    setDraftBusy(false);
    if (r.state === "ok") {
      setDraft(null);
      const waiting = pendingOf(r.data);
      done(waiting ? sentText(waiting) : `Added a row to ${table.label}.`);
    } else setDraftProblem({ col: fieldOf(r), text: sentenceOf(r) });
  };

  const exportCsv = async () => {
    const r = await exportRows(table.name, { q: dq, retired, sort: serverSort, filters: serverFilters });
    if (r.state !== "ok") return setBanner({ tone: "err", text: sentenceOf(r) });
    const url = URL.createObjectURL(r.data);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${table.name}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setBanner({ tone: "ok", text: `Exported ${table.label} as ${table.name}.csv.` });
  };

  useEffect(() => {
    if (!choosing) return;
    const away = (e: MouseEvent) => {
      if (!columnsBox.current?.contains(e.target as Node)) setChoosing(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setChoosing(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [choosing]);

  const ordered = read?.state === "ok" ? read.data.rows.filter((r) => retired || !r.retiredAt) : [];

  return (
    <div className="flex min-w-0 flex-col gap-3" data-table={table.name}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-[220px]">
          <Input type="search" value={q} onChange={setQ} placeholder={`Search ${table.label.toLowerCase()}`} aria-label="Search rows" />
        </span>
        {table.retirable && <Switch label="Show retired" checked={retired} onChange={setRetired} />}
        <span className="relative" ref={columnsBox}>
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setChoosing((v) => !v)}>
            Columns
          </Button>
          {choosing && (
            <div className="absolute top-8 left-0 z-30 flex w-[240px] flex-col gap-1 rounded-lg border border-line bg-surface p-2 elev-3" role="group" aria-label="Columns shown">
              {allCols.map((c) => (
                <Checkbox
                  key={c.name}
                  label={c.label}
                  checked={!hidden.has(c.name)}
                  onChange={(on) =>
                    setHidden((h) => {
                      const next = new Set(h);
                      if (on) next.delete(c.name);
                      else next.add(c.name);
                      return next;
                    })
                  }
                />
              ))}
              <Button size="sm" variant="solid" tone="neutral" onClick={() => setChoosing(false)}>
                Done
              </Button>
            </div>
          )}
        </span>
        <span className="grow" />
        {canWrite && <ReasonInline />}
        {may(table, "create") && (
          <Button size="sm" variant="solid" tone="ink" disabled={draft !== null} onClick={() => (isGrants(table) ? setDialog({ kind: "grant" }) : setDraft({}))}>
            Add row
          </Button>
        )}
        {canWrite && (
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setDialog({ kind: "column" })}>
            Add column
          </Button>
        )}
        {may(table, "import") && (
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setDialog({ kind: "import" })}>
            Import CSV
          </Button>
        )}
        {may(table, "export") && (
          <Button size="sm" variant="solid" tone="neutral" onClick={exportCsv}>
            Export CSV
          </Button>
        )}
      </div>
      {readOnly && <p className="text-[11.5px] text-faint">{readOnly}</p>}
      {banner && (
        <div className={`flex flex-wrap items-center gap-2 rounded-md border bg-surface px-3 py-2 text-[12px] ${banner.tone === "err" ? "border-err/40 text-err" : "border-line text-fg"}`} role={banner.tone === "err" ? "alert" : "status"}>
          <span className="grow">{banner.text}</span>
          {banner.reload && (
            <Button
              size="sm"
              variant="solid"
              tone="ink"
              onClick={() => {
                setBanner(null);
                setEditing(null);
                reload();
              }}
            >
              Reload
            </Button>
          )}
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setBanner(null)}>
            Dismiss
          </Button>
        </div>
      )}
      <div className={tree ? "grid min-w-0 gap-3 lg:grid-cols-[300px_minmax(0,1fr)]" : "min-w-0"}>
        {tree && <ScopeTreePane table={table} types={tables.find((t) => t.name === "scope_types")} parentColumn={tree} tick={tick} onChanged={done} />}
        <section className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface elev-1">
          {!read && <p className="px-4 py-3 text-[12px] text-faint">Reading…</p>}
          {read?.state === "unavailable" && (
            <div className="p-3">
              <NotAvailable read={read} compact />
            </div>
          )}
          {read?.state === "error" && (
            <div className="p-3">
              <Problem what={`${table.label} could not be read`} message={read.message} />
            </div>
          )}
          {read?.state === "ok" && (
            <div className="af-scroll-x">
              <table className="w-full border-collapse text-[12px]" aria-label={table.label}>
                <thead>
                  <tr className="border-b border-line text-left text-[10.5px] text-faint">
                    <th className="px-3 py-2 font-medium">Row</th>
                    {cols.map((c) => (
                      <th key={c.name} className="px-3 py-2 font-medium whitespace-nowrap">
                        {!sortable(c) ? (
                          <span className="inline-flex items-center gap-1" title={isFieldColumn(c.name) ? `Custom field: descriptive only; ${NOT_SORTABLE}` : NOT_SORTABLE}>
                            {c.label}
                            {c.required && <span className="text-err">*</span>}
                          </span>
                        ) : (
                          <button type="button" className="focusable inline-flex cursor-pointer items-center gap-1 hover:text-fg" onClick={() => setSort((s) => nextSort(s, c.name))} aria-label={`Sort by ${c.label}`}>
                            {c.label}
                            {c.required && <span className="text-err">*</span>}
                            {sort?.column === c.name && <span aria-hidden>{sort.dir === "asc" ? "▲" : "▼"}</span>}
                          </button>
                        )}
                      </th>
                    ))}
                  </tr>
                  <tr className="border-b border-line bg-raise/30">
                    <th />
                    {cols.map((c) => (
                      <th key={c.name} className="px-2 py-1">
                        {c.name !== ENTRA_COLUMN && (
                        <input
                          aria-label={`Filter ${c.label}`}
                          placeholder="filter"
                          value={filters[c.name] ?? ""}
                          onChange={(e) => setFilters((f) => ({ ...f, [c.name]: e.target.value }))}
                          className="h-6 w-full min-w-[70px] rounded-sm border border-line bg-field px-1.5 text-[11px] font-normal text-fg focus:outline-none focus-visible:border-fg"
                        />
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {draft && (
                    <tr className="border-b border-line bg-run/5 align-top" data-draft>
                      <td className="px-3 py-1.5">
                        <span className="inline-flex gap-1.5">
                          <Button
                            size="sm"
                            variant="solid"
                            tone="neutral"
                            disabled={draftBusy}
                            onClick={() => {
                              setDraft(null);
                              setDraftProblem(null);
                            }}
                          >
                            Cancel
                          </Button>
                          <Button size="sm" variant="solid" tone="ink" loading={draftBusy} onClick={saveDraft}>
                            Save
                          </Button>
                        </span>
                      </td>
                      {cols.map((c) => {
                        const creatable = createCols.includes(c);
                        const bad = draftProblem?.col === c.name;
                        return (
                          <td key={c.name} className="px-2 py-1.5">
                            {!creatable ? (
                              <span className="text-[11px] text-faint">set by the service</span>
                            ) : c.type === "list" ? (
                              <ListField
                                column={c}
                                value={listOf(draft[c.name])}
                                row={draft}
                                tables={tables}
                                onChange={(next) => setDraft((d) => ({ ...(d ?? {}), [c.name]: next }))}
                              />
                            ) : c.reference ? (
                              draftRef === c.name ? (
                                <RefPicker
                                  table={tables.find((t) => t.name === c.reference?.table) ?? null}
                                  valueColumn={c.reference.value}
                                  display={c.reference.display}
                                  value={String(draft[c.name] ?? "")}
                                  within={c.reference.within ? { column: c.reference.within, value: typeof draft[c.reference.within] === "string" && draft[c.reference.within] ? String(draft[c.reference.within]) : null } : null}
                                  onPick={(id) => {
                                    setDraft((d) => ({ ...(d ?? {}), [c.name]: id }));
                                    setDraftRef(null);
                                  }}
                                  onCancel={() => setDraftRef(null)}
                                />
                              ) : (
                                <Button size="sm" variant="solid" tone="neutral" onClick={() => setDraftRef(c.name)}>
                                  {typeof draft[c.name] === "string" && draft[c.name] ? (refLabels.get(c.name)?.get(String(draft[c.name])) ?? String(draft[c.name])) : `Choose ${c.label.toLowerCase()}`}
                                </Button>
                              )
                            ) : (
                              <input
                                aria-label={`New ${c.label}`}
                                type={c.type === "date" || c.type === "datetime" || c.type === "timestamp" ? "date" : c.type === "number" || c.type === "integer" ? "number" : "text"}
                                placeholder={c.type === "boolean" ? "yes / no" : c.type === "choice" ? (c.choices ?? []).map((x) => x.value).join(" / ") : c.required ? "required" : ""}
                                value={String(draft[c.name] ?? "")}
                                onChange={(e) => setDraft((d) => ({ ...(d ?? {}), [c.name]: e.target.value }))}
                                className={`h-7 w-full min-w-[110px] rounded-sm border bg-field px-2 text-[12px] text-fg focus:outline-none focus-visible:border-fg ${bad ? "border-err" : "border-line-strong"}`}
                              />
                            )}
                            {bad && <span className="mt-1 block text-[11px] text-err">{draftProblem?.text}</span>}
                          </td>
                        );
                      })}
                    </tr>
                  )}
                  {draft && draftProblem && draftProblem.col === null && (
                    <tr>
                      <td colSpan={cols.length + 1} className="px-3 py-1.5">
                        <Problem message={draftProblem.text} />
                      </td>
                    </tr>
                  )}
                  {!ordered.length && (
                    <tr>
                      <td colSpan={cols.length + 1} className="px-4 py-3 text-[12px] text-dim">
                        {dq || Object.values(df).some((v) => v.trim()) ? "No row matches." : `${table.label} has no rows.`}
                      </td>
                    </tr>
                  )}
                  {ordered.map((row) => {
                    const locked = row.protectedReason ?? (isGrants(table) && row.values.state === "pending" ? WAITING_LINE : null);
                    const off = Boolean(row.retiredAt);
                    return (
                      <tr key={row.id} className={`border-b border-line align-top last:border-0 ${off ? "opacity-60" : ""}`} data-row={row.id} data-protected={locked ? "yes" : undefined} data-retired={off ? "yes" : undefined}>
                        <td className="px-3 py-1.5 whitespace-nowrap">
                          <span className="flex flex-col gap-1">
                            <span className="inline-flex items-center gap-1.5">
                              <Button size="sm" variant="solid" tone="neutral" onClick={() => setDialog({ kind: "history", row })}>
                                History
                              </Button>
                              {canUpdate && !locked && isGrants(table) && isLiveGrant(row.values) && !isEnvSeedGrant(row.values.granted_via) && (
                                <Button size="sm" variant="solid" tone="err" onClick={() => setDialog({ kind: "revoke", row })}>
                                  Revoke
                                </Button>
                              )}
                              {canUpdate && !locked && isGrants(table) && isLiveGrant(row.values) && isEnvSeedGrant(row.values.granted_via) && (
                                <span className="text-[11px] text-faint" title={seedLine(row.values.granted_via)} data-env-seed>
                                  {seedShort(row.values.granted_via)}
                                </span>
                              )}
                              {canWrite && !locked && !off && !isGrants(table) && !endedGrantScope(table, row.values) && (may(table, "delete") || may(table, "retire")) && (
                                <Button size="sm" variant="solid" tone="err" onClick={() => setDialog({ kind: "delete", row })}>
                                  Delete
                                </Button>
                              )}
                              {off && (
                                <span title="Hidden from pickers and new grants; grants that use it keep working until revoked.">
                                  <Tag>retired</Tag>
                                </span>
                              )}
                            </span>
                            {locked && (
                              <span className="inline-flex max-w-[240px] items-center gap-1 truncate text-[10.5px] text-faint" title={locked} data-lock>
                                <Lock />
                                <span className="truncate">{locked}</span>
                              </span>
                            )}
                          </span>
                        </td>
                        {cols.map((c) => {
                          const isEditing = editing?.row === row.id && editing.col === c.name;
                          const canEdit = canUpdate && c.editable && !SYSTEM.has(c.name) && (!off || c.name === "retired") && (!locked || isFieldColumn(c.name)) && !(isGrants(table) && isEnvSeedGrant(row.values.granted_via) && ENV_SEED_FIXED.has(c.name)) && !onceLocked(c, valueOf(row, c));
                          const setOnce = !isEditing && canUpdate && onceLocked(c, valueOf(row, c));
                          if (isEditing)
                            return (
                              <td key={c.name} className="px-2 py-1">
                                <CellEditor
                                  column={c}
                                  value={valueOf(row, c)}
                                  row={row.values}
                                  tables={tables}
                                  busy={cell.busy}
                                  problem={cell.problem}
                                  note={isGrants(table) && c.name === "scopes" ? REISSUE : undefined}
                                  onCommit={(v) => commit(row, c, v)}
                                  onCancel={() => {
                                    if (cell.busy) return;
                                    setEditing(null);
                                    setCell({ busy: false, problem: null });
                                  }}
                                />
                              </td>
                            );
                          const text = shownText(row, c);
                          return (
                            <td key={c.name} className="px-3 py-1.5">
                              {canEdit ? (
                                <button
                                  type="button"
                                  className="focusable -mx-1 block min-h-5 w-full cursor-text rounded-sm px-1 text-left text-fg hover:bg-raise"
                                  title={`Edit ${c.label}`}
                                  aria-label={`Edit ${c.label} of ${rowLabel(row.values, row.id)}`}
                                  onClick={() => {
                                    setEditing({ row: row.id, col: c.name });
                                    setCell({ busy: false, problem: null });
                                  }}
                                >
                                  <span className="block max-w-[260px] truncate">{text || <span className="text-faint">{emptyText(c.name)}</span>}</span>
                                </button>
                              ) : c.type === "id" ? (
                                <Mono className="block max-w-[200px] truncate text-[11px] text-dim">{text}</Mono>
                              ) : (
                                <span className="block max-w-[260px] truncate text-fg" title={setOnce ? `${text} · ${SET_ONCE}` : isGrants(table) && ACTOR_COLUMNS.has(c.name) && typeof valueOf(row, c) === "string" ? String(valueOf(row, c)) : text || undefined}>
                                  {text || <span className="text-faint">{emptyText(c.name)}</span>}
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="flex items-center gap-3 border-t border-line px-4 py-2 text-[11px] text-faint">
                <span>
                  {ordered.length} shown{read.data.total !== null ? ` of ${read.data.total}` : ""}
                </span>
                <span className="grow" />
                {read.data.total !== null && read.data.rows.length < read.data.total && (
                  <Button size="sm" variant="solid" tone="neutral" loading={more} onClick={loadMore}>
                    Load more
                  </Button>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
      {dialog?.kind === "delete" && <DeleteDialog table={table} row={dialog.row} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === "revoke" && <RevokeDialog table={table} row={dialog.row} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === "history" && <HistoryDialog table={table} row={dialog.row} onClose={() => setDialog(null)} />}
      {dialog?.kind === "import" && <ImportDialog table={table} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === "column" && (
        <AddColumnDialog
          tables={tables}
          current={table}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            done(text);
            onSchema();
          }}
        />
      )}
      {dialog?.kind === "grant" && (
        <GrantDialog
          ticket={reason}
          onClose={() => setDialog(null)}
          onDone={(text, ticket) => {
            if (ticket) {
              setReason(ticket);
              used(ticket);
            }
            setDialog(null);
            setBanner({ tone: "ok", text });
            reload();
          }}
        />
      )}
    </div>
  );
}
