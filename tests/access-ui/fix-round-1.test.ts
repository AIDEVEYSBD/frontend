import { afterEach, describe, expect, it, vi } from "vitest";
import { changeField, exportRows, grantBody, isStale, readAllRows, readColumn, readField, readTables, unavailableText, type EditorTable, type Read } from "@/lib/api/access-ui";
import { acceptsWithin, addToList, choicesOf, fieldPatch, isLiveGrant, listOf, removeFromList, sameList, withinOf } from "@/components/access/editor/logic";

/** Saros answers JSON with its content type; the shell's client reads a body as JSON only when it says so. */
const JSON_TYPE = { "content-type": "application/json" };

/* Fix round 1 (reports/w1-access-ui-verify-1.md): list cells keep their elements, `within` limits a picker, field
 * definitions can change, only a real stale 409 offers Reload, whole-table views page to the end, one request path. */

describe("list cells (H1)", () => {
  it("reads the current list from the row, whatever shape it comes in", () => {
    expect(listOf(["read", "scan"])).toEqual(["read", "scan"]);
    expect(listOf([{ id: "region:EU" }, { id: "domain:DLP" }])).toEqual(["region:EU", "domain:DLP"]);
    expect(listOf(null)).toEqual([]);
    expect(listOf("a, b")).toEqual(["a", "b"]);
  });
  it("adding keeps every existing element and never doubles one", () => {
    const start = listOf(["read", "scan"]);
    expect(addToList(start, "triage")).toEqual(["read", "scan", "triage"]);
    expect(addToList(start, "scan")).toEqual(["read", "scan"]);
    expect(addToList(start, "  ")).toEqual(["read", "scan"]);
    expect(start).toEqual(["read", "scan"]);
  });
  it("removing takes out one element and keeps the rest in order", () => {
    expect(removeFromList(["region:EU", "domain:DLP", "country:DE"], "domain:DLP")).toEqual(["region:EU", "country:DE"]);
  });
  it("an unchanged list is recognised, order ignored", () => {
    expect(sameList(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameList(["a", "b"], ["a"])).toBe(false);
  });
});

describe("within: a role's actions are those of its own app", () => {
  const col = readColumn({ name: "actions", type: "list", editable: true, reference: { table: "actions", value: "name", display: "name", within: "app" } });
  it("readColumn keeps `within`", () => {
    expect(col.reference?.within).toBe("app");
    expect(readColumn({ name: "parent", type: "reference", reference: { table: "scope_values", value: "ref" } }).reference?.within).toBeNull();
  });
  it("takes the row's own app and accepts only exact matches", () => {
    const rule = withinOf(col, { app: "sast", name: "scanner" });
    expect(rule).toEqual({ column: "app", value: "sast" });
    expect(acceptsWithin(rule, { app: "sast", name: "triage" })).toBe(true);
    expect(acceptsWithin(rule, { app: "saros", name: "approve" })).toBe(false);
    expect(acceptsWithin(rule, { app: "sast2", name: "x" })).toBe(false);
  });
  it("a new role without an app yet offers nothing", () => {
    const rule = withinOf(col, {});
    expect(rule).toEqual({ column: "app", value: null });
    expect(acceptsWithin(rule, { app: "sast" })).toBe(false);
  });
  it("a column without `within` accepts every row", () => {
    expect(withinOf(readColumn({ name: "scopes", type: "list", reference: { table: "scope_values", value: "ref" } }), {})).toBeNull();
    expect(acceptsWithin(null, { app: "x" })).toBe(true);
  });
});

describe("custom field definitions (M1)", () => {
  const f = readField({ id: "f1", table: "apps", name: "owner", label: "Owner", type: "choice", choices: ["a", "b"], required: false, version: 3 });
  it("reads the version a change must send back", () => {
    expect(f.version).toBe(3);
  });
  it("sends only what changed", () => {
    expect(fieldPatch(f, { label: "Owner", required: false, choices: ["a", "b"] })).toEqual({});
    expect(fieldPatch(f, { label: "Business owner", required: true, choices: ["a", "b", "c"] })).toEqual({ label: "Business owner", required: true, choices: ["a", "b", "c"] });
    expect(fieldPatch({ ...f, choices: null }, { label: "Owner", required: false, choices: null })).toEqual({});
  });
  it("reads choices typed with commas", () => {
    expect(choicesOf(" a, b ,, a ,c")).toEqual(["a", "b", "c"]);
  });
  describe("PATCH /api/authz/fields/{id}", () => {
    afterEach(() => vi.unstubAllGlobals());
    it("sends the change with its version and reason", async () => {
      const fetch = vi.fn(async (..._a: unknown[]) => new Response(JSON.stringify({ id: "f1", table: "apps", name: "owner", label: "Business owner", type: "text", required: true, version: 4 }), { status: 200, headers: JSON_TYPE }));
      vi.stubGlobal("fetch", fetch);
      const r = await changeField("f1", { label: "Business owner", required: true, version: 3, reason: "RITM1" });
      expect(r.state).toBe("ok");
      const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("/api/authz/fields/f1");
      expect(init.method).toBe("PATCH");
      expect(JSON.parse(String(init.body))).toEqual({ label: "Business owner", required: true, version: 3, reason: "RITM1" });
    });
  });
});

describe("Revoke only on live grants (L5)", () => {
  it("reads the state the service sends", () => {
    expect(isLiveGrant({ state: "live" })).toBe(true);
    expect(isLiveGrant({ state: "expired", revoked_at: null })).toBe(false);
    expect(isLiveGrant({ state: "revoked", revoked_at: "2026-12-10T10:00:00Z" })).toBe(false);
  });
  it("without a state, a grant with no revocation time counts as live", () => {
    expect(isLiveGrant({ revoked_at: null })).toBe(true);
    expect(isLiveGrant({ revoked_at: "2026-12-10T10:00:00Z" })).toBe(false);
  });
});

describe("409s (L4)", () => {
  const err = (body: unknown): Read<unknown> => ({ state: "error", status: 409, message: "x", body });
  it("only a stale answer offers Reload", () => {
    expect(isStale(err({ error: "changed by someone else", code: "stale", version: 2 }))).toBe(true);
    expect(isStale(err({ error: "that would make a cycle", code: "cycle" }))).toBe(false);
    expect(isStale(err({ error: "the last live platform admin grant cannot be revoked" }))).toBe(false);
    expect(isStale({ state: "error", status: 400, message: "x", body: { code: "stale" } })).toBe(false);
  });
});

describe("one sentence and one request path (M3)", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("the not-available sentence names the door and the status", () => {
    expect(unavailableText({ method: "GET", path: "/api/authz/tables", status: 404 })).toBe("Not available on this service yet: GET /api/authz/tables answered 404.");
  });
  it("export reads a refusal as any other answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "this service has no address GET /api/authz/tables/x/export.csv" }), { status: 404, headers: JSON_TYPE })));
    const r = await exportRows("x");
    expect(r.state).toBe("unavailable");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "needs identity" }), { status: 403, headers: JSON_TYPE })));
    const r2 = await exportRows("x");
    expect(r2.state === "error" && r2.status === 403 && (r2.body as { error: string }).error).toBe("needs identity");
  });
  it("a grant carries its ticket as the change's reason (L1)", () => {
    expect(grantBody({ principal: { user: "u" }, app: "sast", role: "scanner", where: "everywhere", granted_via: "RITM7", reason: "RITM7" }).reason).toBe("RITM7");
    expect("reason" in grantBody({ principal: { user: "u" }, app: "sast", role: "scanner", where: "everywhere", granted_via: "RITM7", reason: " " })).toBe(false);
  });
});

describe("whole-table reads (L2)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const table: EditorTable = readTables({ tables: [{ name: "scope_values", columns: [] }] })[0];
  const page = (from: number, n: number, total: number) => ({ rows: Array.from({ length: n }, (_, i) => ({ id: String(from + i), ref: `r${from + i}` })), total, offset: from });
  it("pages until every row is read", async () => {
    const fetch = vi.fn(async (url: unknown) => {
      const offset = Number(new URL(String(url), "http://x").searchParams.get("offset") ?? 0);
      return new Response(JSON.stringify(page(offset, Math.min(500, 1200 - offset), 1200)), { status: 200, headers: JSON_TYPE });
    });
    vi.stubGlobal("fetch", fetch);
    const r = await readAllRows(table);
    expect(r.state === "ok" && r.data.rows.length).toBe(1200);
    expect(r.state === "ok" && r.data.complete).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it("says when it stopped at the cap", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
      const offset = Number(new URL(String(url), "http://x").searchParams.get("offset") ?? 0);
      return new Response(JSON.stringify(page(offset, 500, 50_000)), { status: 200, headers: JSON_TYPE });
    }));
    const r = await readAllRows(table);
    expect(r.state === "ok" && r.data.complete).toBe(false);
    expect(r.state === "ok" && r.data.rows.length).toBe(10_000);
  });
  it("a failed page is the answer, never a partial table", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "boom" }), { status: 500, headers: JSON_TYPE })));
    expect((await readAllRows(table)).state).toBe("error");
  });
});
