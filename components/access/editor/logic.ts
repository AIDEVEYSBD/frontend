/**
 * The access data editor's rules, kept free of React so they are tested on their own (tests/access-ui/editor.test.ts):
 * grouping the service's tables, reading and writing cell values, sorting, the scope tree's re-parent choices, the
 * import diff, the reference counts of a refused delete, and the reason remembered for this browser session.
 */

import type { CustomField, EditorColumn, EditorRow, EditorTable, ImportLine, References, ScopeValue } from "@/lib/api/access-ui";
import { day, endOfDay } from "../logic";

/* ═══════════════════ the tables, grouped ═══════════════════ */

export const GROUPS = ["People and machines", "Apps, actions and roles", "Scopes", "Grants", "Custom fields", "Other"] as const;

/** Tables the dedicated custom fields view stands for: they are not drawn as a grid of their own. */
export const isFieldsTable = (t: EditorTable): boolean => /(^|_)fields$/.test(t.name);

/** Where a table goes in the left pane: the service's own group when it gives one, else by what its name says. */
export function groupOf(t: EditorTable): string {
  if (t.group) return t.group;
  const n = t.name;
  if (/grant/.test(n)) return "Grants";
  if (/scope/.test(n)) return "Scopes";
  if (/(^|_)(users?|machines?|principals?|machine_principals|people)$/.test(n)) return "People and machines";
  if (/(^|_)(apps?|actions?|roles?|role_actions)$/.test(n)) return "Apps, actions and roles";
  return "Other";
}

/** The service's tables in the left pane's groups, in the addendum's order; a group the service names that is not one of them follows. */
export function groupTables(tables: readonly EditorTable[]): { group: string; tables: EditorTable[] }[] {
  const by = new Map<string, EditorTable[]>();
  for (const t of tables) {
    if (isFieldsTable(t)) continue;
    const g = groupOf(t);
    by.set(g, [...(by.get(g) ?? []), t]);
  }
  const known: string[] = GROUPS.filter((g) => by.has(g));
  const extra = [...by.keys()].filter((g) => !(GROUPS as readonly string[]).includes(g)).sort();
  const order = [...known.filter((g) => g !== "Other"), ...extra, ...known.filter((g) => g === "Other")];
  return order.map((group) => ({ group, tables: by.get(group) ?? [] }));
}

/**
 * The settable column of a table that points at a row of the same table (a scope value's parent): such a table is
 * also drawn as a tree. A read-only one (a grant's `replaces`) is history, not a hierarchy.
 */
export function selfReference(t: EditorTable): EditorColumn | null {
  return t.columns.find((c) => c.reference?.table === t.name && (c.editable || c.creatable)) ?? null;
}

/** The ops the caller holds on a table. */
export const may = (t: EditorTable, op: string): boolean => t.ops.includes(op);

/** Whether the caller may change anything on the table; false for an auditor. */
export const writable = (t: EditorTable): boolean => ["create", "update", "delete", "retire", "import", "revoke"].some((op) => may(t, op));

/* ═══════════════════ cell values ═══════════════════ */

type Kind = Pick<EditorColumn, "type" | "required" | "label"> & { choices?: { value: string }[] | string[] | null };

/** The id inside a reference value (`"3f…"` or `{id: "3f…", ...}`). */
export function refId(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "object") {
    const id = (v as Record<string, unknown>).id;
    return typeof id === "string" || typeof id === "number" ? String(id) : null;
  }
  return String(v);
}

/** What a reference value says about itself, when the service sends the referenced row's label along. */
export function refLabel(v: unknown, display: string | null): string | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  for (const k of [display, "label", "name", "ref", "value"]) {
    if (k && typeof o[k] === "string" && o[k]) return o[k] as string;
  }
  return null;
}

/**
 * Why a table offers no write, in one line, or null when it offers some. Only a session that lacks `iam` is told it
 * lacks `iam` (unknown counts as lacking it); a holder reads that the service keeps these rows itself (`machines`).
 */
export function readOnlyLine(t: EditorTable, holdsIam: boolean | null): string | null {
  if (writable(t)) return null;
  return holdsIam ? "Read only: the service keeps these rows itself." : "Read only: changing access data needs the access admin permission.";
}

/** A `once` column already holding a value: set once, never changed here (the service answers 409 `link_set`). */
export const SET_ONCE = "Set once: a link already set cannot be changed here.";
export function onceLocked(col: { once?: boolean }, v: unknown): boolean {
  return col.once === true && v !== null && v !== undefined && v !== "";
}

/**
 * Whether the grid offers a sort on a column: the service's `sortable` flag when it sends one; otherwise the client rule
 * (custom fields are descriptive, kept in `attributes`, and the rows door sorts by columns only).
 */
export function sortable(col: { name: string; sortable?: boolean | null }): boolean {
  return typeof col.sortable === "boolean" ? col.sortable : !isFieldColumn(col.name);
}
export const NOT_SORTABLE = "not sortable";

/** What an empty cell says: a null `retired_at` means not retired; anything else is a dash. */
export function emptyText(colName: string): string {
  return colName === "retired_at" ? "Not retired" : "\u2014";
}

/** A cell as text on screen; empty for a value the row does not have. */
export function formatCell(v: unknown, type: string): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if ((type === "date" || type === "datetime" || type === "timestamp") && typeof v === "string") return day(v);
  if (Array.isArray(v)) return v.map((x) => (x && typeof x === "object" ? (refLabel(x, null) ?? refId(x) ?? "") : String(x))).join(", ");
  if (typeof v === "object") return refLabel(v, null) ?? refId(v) ?? JSON.stringify(v);
  return String(v);
}

/** A cell's value as an editor field starts with. */
export function editText(v: unknown, type: string): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if ((type === "date" || type === "datetime" || type === "timestamp") && typeof v === "string") return v.slice(0, 10);
  if (type === "reference") return refId(v) ?? "";
  if (Array.isArray(v)) return v.map((x) => refId(x) ?? String(x)).join(", ");
  if (typeof v === "object") return refId(v) ?? "";
  return String(v);
}

/**
 * What a typed value becomes on the wire, or the reason it cannot be sent. The service checks again and its sentence
 * wins; this only spares a round trip for what is plainly wrong (a word in a number column, a missing required value).
 */
export function parseCell(raw: string, col: Kind): { value: unknown } | { problem: string } {
  const text = raw.trim();
  if (text === "") return col.required ? { problem: `${col.label} is required.` } : { value: null };
  switch (col.type) {
    case "number":
    case "integer": {
      const n = Number(text);
      if (!Number.isFinite(n) || (col.type === "integer" && !Number.isInteger(n))) return { problem: `${col.label} must be a number.` };
      return { value: n };
    }
    case "boolean":
    case "yes/no":
      if (["yes", "true"].includes(text.toLowerCase())) return { value: true };
      if (["no", "false"].includes(text.toLowerCase())) return { value: false };
      return { problem: `${col.label} is yes or no.` };
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(text) ? { value: text } : { problem: `${col.label} is a date (yyyy-mm-dd).` };
    case "datetime":
    case "timestamp": {
      if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return { value: endOfDay(text) };
      return Number.isNaN(Date.parse(text)) ? { problem: `${col.label} is a date (yyyy-mm-dd).` } : { value: text };
    }
    case "choice": {
      const allowed = (col.choices ?? []).map((c) => (typeof c === "string" ? c : c.value));
      return allowed.length && !allowed.includes(text) ? { problem: `${col.label} is one of: ${allowed.join(", ")}.` } : { value: text };
    }
    default:
      return { value: text };
  }
}

/* ═══════════════════ grants ═══════════════════ */

/** A grant row that still acts: the only kind Revoke is offered on (an expired or revoked one answers 409). */
export function isLiveGrant(values: Record<string, unknown>): boolean {
  return typeof values.state === "string" ? values.state === "live" : !values.revoked_at;
}

/** Rows of `grant_scopes`: adding or deleting one reissues its grant. */
export const isGrantScopes = (t: Pick<EditorTable, "name">): boolean => /(^|_)grant_scopes$/.test(t.name);

/** A `grant_scopes` row of a grant that no longer acts: deleting it would reissue nothing, so no Delete is offered. */
export function endedGrantScope(t: Pick<EditorTable, "name">, values: Record<string, unknown>): boolean {
  return isGrantScopes(t) && typeof values.grant_state === "string" && values.grant_state !== "live";
}

/* ═══════════════════ add a column ═══════════════════ */

export type ColumnKind = "scope" | "field";

/**
 * The kind the Add column dialog starts on: what the button asked for ("Add field" asks for a field), else a field on
 * a table that takes fields, else a scope type.
 */
export function startKind(asked: ColumnKind | null, current: string | null, takes: readonly string[]): ColumnKind {
  if (asked) return asked;
  return current !== null && takes.includes(current) ? "field" : "scope";
}

/* ═══════════════════ list cells ═══════════════════ */

/** A list cell's elements as the values references hold (a role's action names, a grant's scope refs). */
export function listOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => refId(x)).filter((x): x is string => x !== null);
  if (typeof v === "string" && v.trim()) return v.split(",").map((s) => s.trim()).filter(Boolean);
  return [];
}

/** The list with one more element; an element already there is not added twice. */
export function addToList(list: readonly string[], v: string): string[] {
  const x = v.trim();
  return !x || list.includes(x) ? [...list] : [...list, x];
}

/** The list without one element; the rest keep their order. */
export function removeFromList(list: readonly string[], v: string): string[] {
  return list.filter((x) => x !== v);
}

/** Whether two lists hold the same elements, order ignored. */
export function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}

/**
 * What a picker for a reference with `within` may offer: rows whose `within` column equals this row's (the actions of
 * the role's own app). `query` narrows the server's read (its filter is "contains"); `accepts` keeps exact matches.
 * Null `value` means this row does not have the shared column yet (a new role before its app is chosen).
 */
export function withinOf(column: Pick<EditorColumn, "reference">, rowValues: Record<string, unknown>): { column: string; value: string | null } | null {
  const within = column.reference?.within;
  if (!within) return null;
  return { column: within, value: refId(rowValues[within]) };
}

/** Whether a candidate row matches the `within` rule. */
export function acceptsWithin(rule: { column: string; value: string | null } | null, candidate: Record<string, unknown>): boolean {
  return !rule || (rule.value !== null && refId(candidate[rule.column]) === rule.value);
}

/* ═══════════════════ custom field definitions ═══════════════════ */

/** Choices typed as one line, separated by commas: trimmed, blanks and repeats left out. */
export function choicesOf(text: string): string[] {
  return text.split(",").map((c) => c.trim()).filter((c, i, all) => c && all.indexOf(c) === i);
}

/** Only what changed in a field's definition, so an unchanged edit sends nothing. `choices` null: the field has none. */
export function fieldPatch(
  field: Pick<CustomField, "label" | "required" | "choices">,
  next: { label: string; required: boolean; choices: string[] | null },
): { label?: string; required?: boolean; choices?: string[] } {
  const out: { label?: string; required?: boolean; choices?: string[] } = {};
  if (next.label.trim() && next.label.trim() !== field.label) out.label = next.label.trim();
  if (next.required !== field.required) out.required = next.required;
  if (next.choices && JSON.stringify(next.choices) !== JSON.stringify(field.choices ?? [])) out.choices = next.choices;
  return out;
}

/** A custom field read as a column, so the grid draws and edits it as one. */
export function fieldColumn(f: CustomField, editable: boolean, creatable: boolean): EditorColumn {
  return {
    name: `attributes.${f.name}`,
    label: f.label,
    type: f.type,
    editable,
    creatable,
    required: f.required,
    reference: null,
    choices: f.choices ? f.choices.map((c) => ({ value: c, label: c })) : null,
    once: false,
    sortable: false,
  };
}

/** The directory's attributes (`attributes.entra`) on the users table: a read-only column, never sent back on a save. */
export const ENTRA_COLUMN = "from_entra";
export function entraColumn(): EditorColumn {
  return { name: ENTRA_COLUMN, label: "From Entra", type: "json", editable: false, creatable: false, required: false, reference: null, choices: null, once: false, sortable: false };
}

/** A custom field's save: only the field changed (the service merges it into the row's attributes; `entra` is never sent). */
export function fieldChange(row: Pick<EditorRow, "version">, column: string, value: unknown, reason: string): { attributes: Record<string, unknown>; version: EditorRow["version"]; reason: string } {
  return { attributes: { [column.slice("attributes.".length)]: value }, version: row.version, reason };
}

/** A custom field drawn as a column (`attributes.<name>`). */
export const isFieldColumn = (name: string): boolean => name.startsWith("attributes.");

/** The rows door's filter names: a column by its name, a custom field as `field.<name>`. Empty filters are left out. */
export function filterQuery(filters: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(filters)) if (v.trim()) out[isFieldColumn(k) ? `field.${k.slice("attributes.".length)}` : k] = v.trim();
  return out;
}

/** Tables whose rows may carry custom fields: the choices of the fields table's `table` column. */
export function fieldTables(tables: readonly EditorTable[]): string[] {
  const t = tables.find(isFieldsTable);
  return t?.columns.find((c) => c.name === "table")?.choices?.map((c) => c.value) ?? [];
}

/* ═══════════════════ sorting and columns ═══════════════════ */

export type Sort = { column: string; dir: "asc" | "desc" } | null;

/** One click on a header: ascending, then descending, then the service's own order. */
export function nextSort(current: Sort, column: string): Sort {
  if (!current || current.column !== column) return { column, dir: "asc" };
  return current.dir === "asc" ? { column, dir: "desc" } : null;
}

/** The columns shown, in the service's order, without those the person hid. */
export function shownColumns(cols: readonly EditorColumn[], hidden: ReadonlySet<string>): EditorColumn[] {
  return cols.filter((c) => !hidden.has(c.name));
}

/* ═══════════════════ the scope tree ═══════════════════ */

export interface TreeRow {
  id: string;
  parentId: string | null;
}

/** Every row under `id`, however deep. A row met twice (a cycle the service should never hold) stops the walk. */
export function descendants(rows: readonly TreeRow[], id: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const r of rows) if (r.parentId) children.set(r.parentId, [...(children.get(r.parentId) ?? []), r.id]);
  const out = new Set<string>();
  const stack = [...(children.get(id) ?? [])];
  while (stack.length) {
    const next = stack.pop() as string;
    if (out.has(next) || next === id) continue;
    out.add(next);
    stack.push(...(children.get(next) ?? []));
  }
  return out;
}

/** Where a row may move: any row except itself and those under it (a move there would make a cycle, which the service refuses with 409). */
export function reparentChoices<T extends TreeRow>(rows: readonly T[], id: string): T[] {
  const below = descendants(rows, id);
  return rows.filter((r) => r.id !== id && !below.has(r.id));
}

/* ═══════════════════ refused deletes ═══════════════════ */

const REF_NAMES: Record<string, [string, string]> = {
  grants: ["grant", "grants"],
  role_actions: ["role-action link", "role-action links"],
  resource_scopes: ["tagged resource", "tagged resources"],
  children: ["value under it", "values under it"],
  grant_scopes: ["grant scope", "grant scopes"],
};

/** The reference counts as one line: "3 grants, 1 value under it". Zero counts are left out. */
export function referencesLine(refs: References): string {
  return Object.entries(refs)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => {
      const [one, many] = REF_NAMES[k] ?? [k.replace(/_/g, " "), k.replace(/_/g, " ")];
      return `${n} ${n === 1 ? one : many}`;
    })
    .join(", ");
}

/* ═══════════════════ import ═══════════════════ */

export function importCounts(lines: readonly ImportLine[]): Record<"create" | "update" | "unchanged" | "error", number> {
  const out = { create: 0, update: 0, unchanged: 0, error: 0 };
  for (const l of lines) {
    if (l.op === "error" || l.errors.length) out.error += 1;
    else if (l.op === "create" || l.op === "update" || l.op === "unchanged") out[l.op] += 1;
  }
  return out;
}

/** Apply is all or nothing: offered only when no row fails and something would change. */
export function canApply(lines: readonly ImportLine[]): boolean {
  const c = importCounts(lines);
  return c.error === 0 && c.create + c.update > 0;
}

/* ═══════════════════ the reason, remembered for this session ═══════════════════ */

export const REASON_KEY = "saros.access-data.reason";

type Store = Pick<Storage, "getItem" | "setItem">;

/** The last reason or ticket used in this browser session, or empty. */
export function lastReason(store: Store | null): string {
  try {
    return store?.getItem(REASON_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Keep a reason for the next write's field. An empty one is not kept: it would wipe a ticket still in use. */
export function rememberReason(store: Store | null, reason: string): void {
  if (!reason.trim()) return;
  try {
    store?.setItem(REASON_KEY, reason.trim());
  } catch {
    /* Storage refused (private mode): the field simply starts empty next time. */
  }
}

/* ═══════════════════ history ═══════════════════ */

/** The keys that differ between a history entry's before and after, in a stable order. */
export function changedKeys(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...keys].filter((k) => JSON.stringify(before?.[k] ?? null) !== JSON.stringify(after?.[k] ?? null)).sort();
}

/* ═══════════════════ row labels ═══════════════════ */

/** How a row names itself in a picker or a reference cell: the column the reference names, else the usual naming columns, else its id. */
export function rowLabel(values: Record<string, unknown>, id: string, display: string | null = null): string {
  for (const k of [display, "label", "name", "email", "ref", "value"]) {
    if (!k) continue;
    const v = values[k];
    if (typeof v === "string" && v) return v;
  }
  return id;
}

/**
 * Rows of a self-referencing table as scope values, so the scope tree helpers draw them. A node is keyed by the value
 * the parent column holds (the row's `ref`, such as `region:EU`); the type is the row's type cell (a scope type's
 * name); a row without one is filed under "untyped".
 */
export function asScopeValues(rows: readonly { id: string; ref: string; values: Record<string, unknown> }[], parentColumn: string, typeColumn: string | null): ScopeValue[] {
  return rows.map((r) => {
    const cell = typeColumn ? r.values[typeColumn] : null;
    const type = typeof cell === "string" && cell ? cell : "untyped";
    const value = typeof r.values.value === "string" && r.values.value ? r.values.value : rowLabel(r.values, r.id);
    const label = typeof r.values.label === "string" && r.values.label ? r.values.label : null;
    return { id: r.ref, type, value, label, parentId: refId(r.values[parentColumn]), ref: r.ref };
  });
}
