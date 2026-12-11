import { afterEach, describe, expect, it, vi } from "vitest";

/** Saros answers JSON with its content type; the shell's client reads a body as JSON only when it says so. */
const JSON_TYPE = { "content-type": "application/json" };
import {
  call,
  deleteRow,
  exportRows,
  fieldOf,
  importOf,
  importRows,
  readHistory,
  readImport,
  readRowPage,
  readTables,
  referencesOf,
  rowBody,
  rowsQuery,
  sentenceOf,
  type EditorTable,
  type Read,
} from "@/lib/api/access-ui";
import {
  asScopeValues,
  canApply,
  changedKeys,
  descendants,
  fieldTables,
  filterQuery,
  formatCell,
  groupTables,
  importCounts,
  lastReason,
  nextSort,
  parseCell,
  referencesLine,
  rememberReason,
  reparentChoices,
  REASON_KEY,
  selfReference,
  writable,
} from "@/components/access/editor/logic";

/* Shapes as api/authz.md section 3.2 writes them. */
const SCOPE_VALUES = {
  name: "scope_values",
  label: "Scope values",
  group: "Scopes",
  id_column: "id",
  ref_column: "ref",
  versioned: true,
  retirable: true,
  default_sort: "ref",
  columns: [
    { name: "id", label: "Id", type: "id", editable: false, creatable: false, required: false, reference: null, choices: null },
    { name: "type", label: "Type", type: "reference", editable: false, creatable: true, required: true, reference: { table: "scope_types", value: "name", display: "name" }, choices: null },
    { name: "value", label: "Value", type: "text", editable: false, creatable: true, required: true, reference: null, choices: null },
    { name: "label", label: "Label", type: "text", editable: true, creatable: true, required: false, reference: null, choices: null },
    { name: "parent", label: "Parent", type: "reference", editable: true, creatable: true, required: false, reference: { table: "scope_values", value: "ref", display: "ref" }, choices: null },
  ],
  fields: [{ id: "f1", name: "owner", label: "Business owner", type: "text", choices: null, required: false }],
  protected: [{ id: "row-locked", reason: "Built in." }],
  operations: { list: true, export: true, create: true, update: true, delete: true, retire: true, import: true },
};
const table = (over: Record<string, unknown> = {}) => readTables({ tables: [{ ...SCOPE_VALUES, ...over }] })[0];
const auditorOps = { list: true, export: true, create: false, update: false, delete: false, retire: false, import: false };

describe("table descriptions", () => {
  it("reads a table as the service describes it", () => {
    const t = table();
    expect(t.refColumn).toBe("ref");
    expect(t.versioned).toBe(true);
    expect(t.retirable).toBe(true);
    expect(t.ops.sort()).toEqual(["create", "delete", "export", "import", "list", "retire", "update"]);
    expect(t.protectedRows).toEqual({ "row-locked": "Built in." });
    expect(t.columns.find((c) => c.name === "parent")?.reference).toEqual({ table: "scope_values", value: "ref", display: "ref", within: null });
    expect(t.columns.find((c) => c.name === "value")).toMatchObject({ creatable: true, editable: false, required: true });
    expect(t.fields[0]).toMatchObject({ id: "f1", table: "scope_values", name: "owner" });
  });
  it("refuses an answer without a tables list or a table without columns, rather than drawing nothing", () => {
    expect(() => readTables({})).toThrow(/tables/);
    expect(() => readTables({ tables: [{ name: "x" }] })).toThrow(/columns/);
  });
  it("gives an auditor's description no write", () => {
    expect(writable(table())).toBe(true);
    expect(writable(table({ operations: auditorOps }))).toBe(false);
  });
  it("finds the column that makes a table a tree", () => {
    expect(selfReference(table())?.name).toBe("parent");
    expect(selfReference(table({ name: "apps" }))).toBeNull();
    const replaces = { name: "replaces", label: "Replaces", type: "reference", editable: false, creatable: false, required: false, reference: { table: "grants", value: "ref", display: "ref" }, choices: null };
    expect(selfReference(table({ name: "grants", columns: [replaces] }))).toBeNull();
  });
});

describe("grouping the left pane", () => {
  const t = (name: string, group: string | null) => ({ ...table(), name, label: name, group }) as EditorTable;
  it("keeps the addendum's order, files the fields table under its own view, and puts an unknown group before Other", () => {
    const groups = groupTables([t("grants", "Grants"), t("users", "People and machines"), t("fields", "Custom fields"), t("odd", null), t("audit_x", "Audit"), t("scope_values", "Scopes"), t("roles", "Apps, actions and roles")]);
    expect(groups.map((g) => g.group)).toEqual(["People and machines", "Apps, actions and roles", "Scopes", "Grants", "Audit", "Other"]);
    expect(groups.flatMap((g) => g.tables.map((x) => x.name))).not.toContain("fields");
  });
  it("names the tables that take custom fields from the fields table's own choices", () => {
    const fields = { ...table(), name: "fields", columns: [{ name: "table", label: "Table", type: "choice", editable: false, creatable: true, required: true, reference: null, choices: [{ value: "users", label: "users" }, { value: "grants", label: "grants" }] }] } as EditorTable;
    expect(fieldTables([table(), fields])).toEqual(["users", "grants"]);
    expect(fieldTables([table()])).toEqual([]);
  });
});

describe("rows", () => {
  it("reads a page, the row's ref and version, and its lock from the description", () => {
    const t = table();
    const page = readRowPage({ rows: [{ id: "row-locked", ref: "region:EU", version: 3, retired_at: null, attributes: { owner: "Ops" } }, { id: "r2", ref: "country:DE", version: 1, retired_at: "2026-12-09T00:00:00Z" }], total: 7, limit: 50, offset: 0 }, t);
    expect(page.total).toBe(7);
    expect(page.rows[0]).toMatchObject({ ref: "region:EU", version: 3, protectedReason: "Built in.", attributes: { owner: "Ops" } });
    expect(page.rows[1]).toMatchObject({ protectedReason: null, retiredAt: "2026-12-09T00:00:00Z" });
  });
  it("reads an unknown total as unknown, never zero", () => {
    expect(readRowPage({ rows: [] }).total).toBeNull();
  });
  it("builds the rows query: sort, search, retired, column and custom field filters", () => {
    const q = rowsQuery({ limit: 50, offset: 100, sort: { column: "ref", dir: "desc" }, q: "  eu ", retired: true, filters: filterQuery({ label: "Eur", "attributes.owner": "ops", parent: "  " }) });
    expect(q).toEqual({ limit: 50, offset: 100, sort: "-ref", q: "eu", retired: "true", label: "Eur", "field.owner": "ops" });
    expect(rowsQuery({ sort: { column: "ref", dir: "asc" } })).toEqual({ sort: "ref" });
  });
  it("writes values with custom values inside them, the version, and a reason only when one is given", () => {
    expect(rowBody({ values: { label: "Europe" }, attributes: { owner: "Ops" }, version: 3, reason: " RITM1 " })).toEqual({ values: { label: "Europe", attributes: { owner: "Ops" } }, version: 3, reason: "RITM1" });
    expect(rowBody({ values: { label: "x" }, reason: "  " })).toEqual({ values: { label: "x" } });
  });
});

describe("refusals the editor reads", () => {
  const err = (status: number, body: unknown): Read<unknown> => ({ state: "error", status, message: "m", body });
  it("tells a referenced delete (counts) from a stale write (no counts)", () => {
    expect(referencesOf(err(409, { error: "in use", references: { grants: 2, children: 1 }, retire: true }))).toEqual({ grants: 2, children: 1 });
    expect(referencesOf(err(409, { error: "the row changed", current: { id: "r" } }))).toBeNull();
    expect(referencesOf(err(400, { error: "bad", references: { grants: 1 } }))).toBeNull();
  });
  it("reads the column a refusal names and the service's own sentence", () => {
    const r = err(400, { error: "value is required", field: "value" });
    expect(fieldOf(r)).toBe("value");
    expect(sentenceOf(r)).toBe("value is required");
    expect(sentenceOf({ state: "unavailable", method: "GET", path: "/api/authz/tables", status: 404 })).toMatch(/^Not available on this service yet/);
  });
  it("says the reference counts in one line, leaving out zeros", () => {
    expect(referencesLine({ grants: 3, role_actions: 0, children: 1, resource_scopes: 1 })).toBe("3 grants, 1 value under it, 1 tagged resource");
  });
});

describe("cell values", () => {
  const col = (type: string, required = false, choices: string[] | null = null) => ({ type, required, label: "Field", choices });
  it("parses what each type takes and refuses what it does not", () => {
    expect(parseCell("42", col("number"))).toEqual({ value: 42 });
    expect(parseCell("forty", col("number"))).toEqual({ problem: "Field must be a number." });
    expect(parseCell("Yes", col("boolean"))).toEqual({ value: true });
    expect(parseCell("maybe", col("boolean"))).toHaveProperty("problem");
    expect(parseCell("2027-01-31", col("date"))).toEqual({ value: "2027-01-31" });
    expect(parseCell("31/01/2027", col("date"))).toHaveProperty("problem");
    expect(parseCell("2027-01-31", col("datetime"))).toEqual({ value: "2027-01-31T23:59:59Z" });
    expect(parseCell("high", col("choice", false, ["low", "high"]))).toEqual({ value: "high" });
    expect(parseCell("huge", col("choice", false, ["low", "high"]))).toEqual({ problem: "Field is one of: low, high." });
  });
  it("sends an empty optional value as null and refuses an empty required one", () => {
    expect(parseCell("  ", col("text"))).toEqual({ value: null });
    expect(parseCell("", col("text", true))).toEqual({ problem: "Field is required." });
  });
  it("shows values as text, an absent one as empty", () => {
    expect(formatCell(null, "text")).toBe("");
    expect(formatCell(true, "boolean")).toBe("yes");
    expect(formatCell(["region:EU", "domain:DLP"], "list")).toBe("region:EU, domain:DLP");
  });
  it("cycles a header's sort: ascending, descending, the service's order", () => {
    expect(nextSort(null, "ref")).toEqual({ column: "ref", dir: "asc" });
    expect(nextSort({ column: "ref", dir: "asc" }, "ref")).toEqual({ column: "ref", dir: "desc" });
    expect(nextSort({ column: "ref", dir: "desc" }, "ref")).toBeNull();
    expect(nextSort({ column: "ref", dir: "desc" }, "label")).toEqual({ column: "label", dir: "asc" });
  });
});

describe("the scope tree", () => {
  const rows = [
    { id: "eu", parentId: null },
    { id: "de", parentId: "eu" },
    { id: "by", parentId: "de" },
    { id: "apac", parentId: null },
  ];
  it("never offers a value itself or anything under it as its new parent", () => {
    expect(reparentChoices(rows, "eu").map((r) => r.id)).toEqual(["apac"]);
    expect(reparentChoices(rows, "de").map((r) => r.id)).toEqual(["eu", "apac"]);
  });
  it("stops on a cycle in the data instead of looping", () => {
    expect([...descendants([{ id: "a", parentId: "b" }, { id: "b", parentId: "a" }], "a")]).toEqual(["b"]);
  });
  it("keys the tree by the ref the parent column holds", () => {
    const values = asScopeValues([{ id: "u1", ref: "country:DE", values: { type: "country", value: "DE", label: "Germany", parent: "region:EU" } }], "parent", "type");
    expect(values[0]).toEqual({ id: "country:DE", type: "country", value: "DE", label: "Germany", parentId: "region:EU", ref: "country:DE" });
  });
});

describe("import", () => {
  const body = {
    dry_run: true,
    applied: false,
    summary: { create: 1, update: 1, unchanged: 1, error: 1 },
    rows: [
      { line: 2, op: "create", id: null, ref: "country:FR", changes: { value: [null, "FR"] }, error: null },
      { line: 3, op: "update", id: "r2", changes: { label: ["Germany", "Deutschland"] }, error: null },
      { line: 4, op: "unchanged", id: "r3", changes: {}, error: null },
      { line: 5, op: "error", id: null, changes: {}, error: "parent 'region:XX' does not exist" },
    ],
  };
  it("reads the per-row diff, with before and after per column and the error sentence", () => {
    const r = readImport(body);
    expect(r.lines[1].changes).toEqual([{ column: "label", before: "Germany", after: "Deutschland" }]);
    expect(r.lines[3].errors).toEqual(["parent 'region:XX' does not exist"]);
    expect(importCounts(r.lines)).toEqual({ create: 1, update: 1, unchanged: 1, error: 1 });
  });
  it("offers Apply only when no row fails and something changes", () => {
    const r = readImport(body);
    expect(canApply(r.lines)).toBe(false);
    expect(canApply(r.lines.slice(0, 3))).toBe(true);
    expect(canApply(r.lines.slice(2, 3))).toBe(false);
  });
  it("reads the diff a refused apply carries", () => {
    expect(importOf({ state: "error", status: 400, message: "m", body })?.lines).toHaveLength(4);
    expect(importOf({ state: "error", status: 400, message: "m", body: { error: "not CSV" } })).toBeNull();
  });
});

describe("history", () => {
  it("reads who, when, before and after, and the reason", () => {
    const h = readHistory({ history: [{ audit_id: 9, at: "2026-12-10T05:00:00Z", actor: { sub: "accounts.google.com:1", email: "admin@example.com", kind: "person" }, action: "scope value changed", reason: "RITM7", before: { label: "EU" }, after: { label: "Europe" } }] });
    expect(h[0]).toEqual({ at: "2026-12-10T05:00:00Z", who: "admin@example.com", action: "scope value changed", before: { label: "EU" }, after: { label: "Europe" }, reason: "RITM7" });
    expect(changedKeys(h[0].before, h[0].after)).toEqual(["label"]);
    expect(() => readHistory({})).toThrow(/history/);
  });
});

describe("the remembered reason", () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
  };
  it("prefills the last reason used and never overwrites it with an empty one", () => {
    const s = store();
    expect(lastReason(s)).toBe("");
    rememberReason(s, " RITM42 ");
    rememberReason(s, "   ");
    expect(s.m.get(REASON_KEY)).toBe("RITM42");
    expect(lastReason(s)).toBe("RITM42");
  });
  it("starts empty when the browser refuses storage", () => {
    const refusing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    expect(lastReason(refusing)).toBe("");
    expect(() => rememberReason(refusing, "x")).not.toThrow();
  });
});

describe("the editor's doors on the wire", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("keeps a refusal's body so the counts reach the dialog", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "in use", references: { grants: 1 } }), { status: 409, headers: JSON_TYPE })));
    const r = await deleteRow("scope_values", "r1", { version: 2, reason: "RITM1" });
    expect(referencesOf(r)).toEqual({ grants: 1 });
  });
  it("sends the delete's version, reason and retire on the query", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ retired: true }), { status: 200, headers: JSON_TYPE }));
    vi.stubGlobal("fetch", f);
    await deleteRow("scope_values", "r1", { version: 2, reason: "RITM1", retire: true });
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("/api/authz/tables/scope_values/rows/r1?version=2&reason=RITM1&retire=true");
  });
  it("uploads a CSV as text/csv with the dry-run flag", async () => {
    const f = vi.fn(async (..._a: unknown[]) => new Response(JSON.stringify({ rows: [], applied: false }), { status: 200, headers: JSON_TYPE }));
    vi.stubGlobal("fetch", f);
    await importRows("scope_values", "type,value\ncountry,FR\n", { dryRun: true });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/authz/tables/scope_values/import?dry_run=true");
    expect(init.headers).toEqual({ "content-type": "text/csv" });
    expect(init.body).toBe("type,value\ncountry,FR\n");
  });
  it("reads a not-served editor door as not available, from the router's own 404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "this service has no address GET /api/authz/tables" }), { status: 404, headers: JSON_TYPE })));
    expect((await call("tables", readTables)).state).toBe("unavailable");
  });
  it("never downloads an error page as the export", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "needs the identity permission" }), { status: 403, headers: JSON_TYPE })));
    const r = await exportRows("users");
    expect(r.state).toBe("error");
  });
});
