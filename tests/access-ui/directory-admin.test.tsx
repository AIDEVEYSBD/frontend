import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * W3-access-ui-37, -38, -39 (and the last-admin line of -36, RW-98): the Directory page's mapping, import and moves over the
 * directory's answers, recorded against dev/standins/graph.py and the whiteboard's shape by fixtures/record_directory_admin_answers.py
 * in a scratch copy of directory's workspace.
 */

let roles: { permissions: string[]; appRoles: string[] } = { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] };
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: roles }) }));
vi.mock("@/components/drill", () => ({
  DrillModal: ({ title, href, children }: { title: string; href?: string; children: unknown }) =>
    createElement("div", { role: "dialog", "aria-label": title, "data-href": href ?? "" }, children as never),
}));

import {
  applyDirectoryImport,
  checkDirectory,
  directoryStatusOf,
  previewDirectoryImport,
  readDirectoryCensus,
  readDirectoryMapping,
  readDirectoryMoves,
  sampleDirectoryCensus,
  saveDirectoryMapping,
  type ImportPreview,
} from "@/lib/api/access-ui";
import { MappingTable, carryingText, sourceText, mappingFromRows, MappingCard } from "@/components/access/directory/mapping";
import { PreviewView, applyOff, appliedText, cleaned } from "@/components/access/directory/import";
import { MovesTable, MoveModal, movedText, userHref } from "@/components/access/directory/moves";
import { StatusCard, CheckLines } from "@/components/access/directory/status";
import { ReasonProvider } from "@/components/access/editor/reason";

const A = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "directory-admin-answers.json"), "utf8")) as Record<string, { status: number; body: unknown }>;
const answer = (name: string) => vi.fn(async () => new Response(JSON.stringify(A[name].body), { status: A[name].status, headers: { "content-type": "application/json" } }));
/** The router's own 404 (no such address) and a 501 (not built): both read "not available on this service yet". */
const status = (code: number) =>
  vi.fn(async (url: unknown, init?: RequestInit) =>
    new Response(JSON.stringify({ error: code === 404 ? `this service has no address ${init?.method ?? "GET"} ${new URL(String(url), "http://x").pathname}` : "not built" }), { status: code, headers: { "content-type": "application/json" } }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const render = (el: unknown) => text(renderToStaticMarkup(createElement(ReasonProvider, null, el as never)));
const ok = <T,>(r: { state: string; data?: T }): T => {
  expect(r.state).toBe("ok");
  return (r as { data: T }).data;
};

afterEach(() => {
  vi.unstubAllGlobals();
  roles = { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] };
});

describe("W3-access-ui-37: the attribute mapping", () => {
  it("W3-access-ui-37: the rows (scope type <- attribute, parent, move) and the source, never presented as ABB's", async () => {
    vi.stubGlobal("fetch", answer("mapping_setting"));
    const m = ok(await readDirectoryMapping());
    expect(m.source).toBe("setting");
    const t = text(renderToStaticMarkup(createElement(MappingTable, { mapping: m.mapping, census: null })));
    expect(t).toContain("division onPremisesExtensionAttributes.extensionAttribute2 business_area yes");
    expect(t).toContain("country usageLocation — yes");
    expect(sourceText(m)).toContain("the deployment's attribute map: a starting point");
    expect(sourceText(m)).not.toContain("ENTRA_SYNC_MAP");
    expect(sourceText(m)).not.toMatch(/ABB/);
    vi.stubGlobal("fetch", answer("mapping_stored"));
    expect(sourceText(ok(await readDirectoryMapping()))).toMatch(/^Saved here .* \(version 1\)\.$/);
  });

  it("W3-access-ui-37: coverage counts as the service counted them; unknown reads unknown, never 0", async () => {
    vi.stubGlobal("fetch", answer("attributes_mirror"));
    const c = ok(await readDirectoryCensus());
    expect(carryingText(c, "department")).toBe("2 of 10");
    expect(carryingText(c, "onPremisesExtensionAttributes.extensionAttribute1")).toBe("10 of 10");
    expect(carryingText(c, "employeeOrgData.division")).toBe("unknown");
    expect(carryingText(null, "department")).toBe("unknown");
    vi.stubGlobal("fetch", answer("attributes_empty"));
    const empty = ok(await readDirectoryCensus());
    expect(carryingText(empty, "department")).toBe("0 of 0");
    const nulls = { source: "mirror" as const, users: null, items: [{ path: "department", carrying: null, distinct: null, mapped_to: null, top: null }] };
    expect(carryingText(nulls, "department")).toBe("unknown");
    const t = text(renderToStaticMarkup(createElement(MappingTable, { mapping: { business_unit: { from: "department", parent: null, move: true } }, census: nulls })));
    expect(t).toContain("unknown");
    expect(t).not.toMatch(/\b0\b/);
  });

  it("W3-access-ui-37: save sends the mapping, the version read and the reason; the answer is the saved mapping", async () => {
    const f = answer("mapping_saved");
    vi.stubGlobal("fetch", f);
    const rows = [
      { key: "country", from: " usageLocation ", parent: "", move: true },
      { key: "division", from: "employeeOrgData.division", parent: "business_area", move: false },
      { key: "", from: "", parent: "", move: false },
    ];
    const saved = ok(await saveDirectoryMapping(mappingFromRows(rows), 0, " RITM0042810 "));
    expect(saved.version).toBe(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toMatch(/\/api\/directory\/mapping$/);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual({
      mapping: { country: { from: "usageLocation", move: true }, division: { from: "employeeOrgData.division", parent: "business_area", move: false } },
      expected_version: 0,
      reason: "RITM0042810",
    });
  });

  it("W3-access-ui-37: a bad path's 400 sentence and a stale version's 409 are shown as the service said them", async () => {
    vi.stubGlobal("fetch", answer("mapping_bad_path"));
    const bad = await saveDirectoryMapping({ country: { from: "nowhere.at.all", parent: null, move: false } }, 1, "");
    expect(bad.state === "error" && bad.message).toBe(`${(A.mapping_bad_path.body as { error: string }).error} (400 from PUT /api/directory/mapping)`);
    expect(bad.state === "error" && bad.message).toContain("Saros does not read from Graph");
    vi.stubGlobal("fetch", answer("mapping_stale"));
    const stale = await saveDirectoryMapping({}, 0, "");
    expect(stale.state === "error" && stale.message).toContain("reload it and try again");
    vi.stubGlobal("fetch", answer("attributes_sample_bad"));
    const sample = await sampleDirectoryCensus({ x: { from: "nowhere", parent: null, move: false } });
    expect(sample.state === "error" && sample.status).toBe(400);
    vi.stubGlobal("fetch", answer("attributes_sample"));
    expect(ok(await sampleDirectoryCensus()).source).toBe("sample");
  });

  it("W3-access-ui-37: 404 and 501 read as not available; Edit is off; the auditor sees Edit off with the permission", async () => {
    for (const code of [404, 501]) {
      vi.stubGlobal("fetch", status(code));
      const r = await readDirectoryMapping();
      expect(r).toEqual({ state: "unavailable", method: "GET", path: "/api/directory/mapping", status: code });
      const t = render(createElement(MappingCard, { read: r, census: null, onSaved: () => {} }));
      expect(t).toContain(`Not available on this service yet: GET /api/directory/mapping answered ${code}.`);
    }
    roles = { permissions: ["view", "identity"], appRoles: ["auditor"] };
    vi.stubGlobal("fetch", answer("mapping_stored"));
    const html = renderToStaticMarkup(createElement(ReasonProvider, null, createElement(MappingCard, { read: await readDirectoryMapping(), census: null, onSaved: () => {} })));
    const edit = html.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Edit mapping(?:(?!<\/button>)[\s\S])*<\/button>/)![0];
    expect(edit).toContain('aria-disabled="true"');
    expect(A.mapping_auditor_refused.status).toBe(403);
  });
});

describe("W3-access-ui-38: the dry-run import", () => {
  const preview = () => A.import_preview.body as unknown;

  it("W3-access-ui-38: preview: new values with parents, the ambiguous value, the text that is not a key; it writes nothing", async () => {
    const f = answer("import_preview");
    vi.stubGlobal("fetch", f);
    const p = ok(await previewDirectoryImport());
    expect((f.mock.calls[0] as unknown as [string, RequestInit])[1].method).toBe("POST");
    const t = text(renderToStaticMarkup(createElement(PreviewView, { p, choices: { parents: {}, keys: {}, moves: [] }, onChoices: () => {} })));
    expect(t).toContain("division:Div1 under business_area:BA1");
    expect(t).toContain("business_unit:BU1 under division:Div1");
    expect(t).toContain("division:Div3: Entra shows it under more than one business_area");
    expect(t).toContain("“R&D”");
    expect(t).not.toMatch(/delete|remove/i);
    expect(p.digest).toHaveLength(64);
    expect(preview()).toBeTruthy();
  });

  it("W3-access-ui-38: Apply is off until a preview exists and every ambiguous value has a parent", async () => {
    vi.stubGlobal("fetch", answer("import_preview"));
    const p = ok(await previewDirectoryImport());
    expect(applyOff(null, { parents: {}, keys: {}, moves: [] })).toBe("Preview first: Apply acts on a preview.");
    expect(applyOff(p, { parents: {}, keys: {}, moves: [] })).toBe("Choose a parent for Div3.");
    expect(applyOff(p, { parents: { Div3: "BA1" }, keys: {}, moves: [] })).toBeNull();
    expect(applyOff({ ...p, open: false } as ImportPreview, { parents: { Div3: "BA1" }, keys: {}, moves: [] })).toContain("no longer open");
  });

  it("W3-access-ui-38: apply sends the preview id, its digest, the choices and the reason; the result says nothing was deleted", async () => {
    vi.stubGlobal("fetch", answer("import_preview"));
    const p = ok(await previewDirectoryImport());
    const f = answer("import_applied");
    vi.stubGlobal("fetch", f);
    const a = ok(await applyDirectoryImport(p, cleaned({ parents: { Div3: "BA1" }, keys: { "R&D": " RnD ", other: " " }, moves: [] }), "RITM0042811"));
    expect(JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({
      preview_id: p.id,
      expected_digest: p.digest,
      choices: { parents: { Div3: "BA1" }, keys: { "R&D": "RnD" } },
      reason: "RITM0042811",
    });
    expect(appliedText(a)).toBe("Imported: 12 values created, 0 moved. Nothing was deleted.");
  });

  it("W3-access-ui-38: refusals show the service's sentence: no parent chosen, changed since the preview, no longer open", async () => {
    vi.stubGlobal("fetch", answer("import_preview"));
    const p = ok(await previewDirectoryImport());
    for (const [name, words] of [
      ["import_apply_needs_parent", "choose the parent of division:Div3"],
      ["import_apply_digest_changed", "changed since this preview"],
      ["import_apply_not_open", "no longer open"],
    ] as const) {
      vi.stubGlobal("fetch", answer(name));
      const r = await applyDirectoryImport(p, { parents: {}, keys: {}, moves: [] }, "");
      expect(r.state === "error" && r.message).toContain(words);
    }
  });

  it("W3-access-ui-38: 404 and 501 read as not available", async () => {
    for (const code of [404, 501]) {
      vi.stubGlobal("fetch", status(code));
      expect(await previewDirectoryImport()).toEqual({ state: "unavailable", method: "POST", path: "/api/directory/import/preview", status: code });
    }
  });
});

describe("W3-access-ui-39: flagged moves and leavers", () => {
  it("W3-access-ui-39: the mover (attribute before -> after) and the leaver (disabled), each with live grants", async () => {
    vi.stubGlobal("fetch", answer("moves_open"));
    const d = ok(await readDirectoryMoves("open"));
    expect(d.items.map((m) => m.kind)).toEqual(["leaver", "move"]);
    const t = text(renderToStaticMarkup(createElement(MovesTable, { items: d.items, state: "open", onOpen: () => {} })));
    expect(t).toContain("U1 business_area: BA1 → BA2");
    expect(t).toContain("U5 left Entra");
    expect(t).toContain("disabled");
    expect(movedText(d.items[1])).toBe("business_area: BA1 → BA2");
  });

  it("W3-access-ui-39: a row opens a modal with Go to page (the user), its live grants, and the one line that revoking is a person's", async () => {
    vi.stubGlobal("fetch", answer("moves_open"));
    const m = ok(await readDirectoryMoves("open")).items[1];
    const html = renderToStaticMarkup(createElement(ReasonProvider, null, createElement(MoveModal, { move: m, onClose: () => {}, onCleared: () => {} })));
    expect(html).toContain(`data-href="${userHref(m.person.user_id).replace(/&/g, "&amp;")}"`);
    expect(userHref(m.person.user_id)).toBe(`/access/users?user=${m.person.user_id}`);
    const t = text(html);
    expect(t).toContain(m.live_grants[0]);
    expect(t).toContain("Revoking is a person's decision, in Grants.");
    expect(t).toContain("Clear the review flag");
  });

  it("W3-access-ui-39: clearing goes through PATCH /api/authz/users/{id} review_flag false (the move's review address)", async () => {
    vi.stubGlobal("fetch", answer("moves_open"));
    const m = ok(await readDirectoryMoves("open")).items[1];
    expect((A.moves_open.body as { items: { review: string }[] }).items[1].review).toBe(`/api/authz/users/${m.person.user_id}`);
    const f = answer("clear_flag");
    vi.stubGlobal("fetch", f);
    const { changeUser } = await import("@/lib/api/access-ui");
    const r = await changeUser(m.person.user_id, { review_flag: false }, "RITM1");
    expect(r.state).toBe("ok");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toMatch(new RegExp(`/api/authz/users/${m.person.user_id}$`));
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toMatchObject({ review_flag: false });
    vi.stubGlobal("fetch", answer("moves_after_clear"));
    expect(ok(await readDirectoryMoves("open")).items.map((x) => x.kind)).toEqual(["leaver"]);
  });

  it("W3-access-ui-39: the empty list reads No moves flagged.; one line says the sync never changes grants", async () => {
    vi.stubGlobal("fetch", answer("moves_empty"));
    const d = ok(await readDirectoryMoves("open"));
    expect(text(renderToStaticMarkup(createElement(MovesTable, { items: d.items, state: "open", onOpen: () => {} })))).toBe("No moves flagged.");
    const src = readFileSync(path.join(__dirname, "..", "..", "components/access/directory/moves.tsx"), "utf8");
    expect(src).toContain("The sync flags people for review; it never changes grants.");
  });

  it("W3-access-ui-39: 404 and 501 read as not available", async () => {
    for (const code of [404, 501]) {
      vi.stubGlobal("fetch", status(code));
      expect(await readDirectoryMoves("open")).toEqual({ state: "unavailable", method: "GET", path: "/api/directory/moves", status: code });
    }
  });
});

describe("W3-access-ui-36 (RW-98): the last platform admin Entra shows leaving, and Check connection", () => {
  it("W3-access-ui-36: status names the kept admin in one line; absent when unset", () => {
    const s = directoryStatusOf(A.status_last_admin_kept.body);
    expect(s.last_admin_kept).toBeTruthy();
    const t = text(renderToStaticMarkup(createElement(StatusCard, { s })));
    expect(t).toContain("Entra shows the last platform admin leaving");
    expect(t).toContain(s.last_admin_kept!);
    expect(text(renderToStaticMarkup(createElement(StatusCard, { s: { ...s, last_admin_kept: null } })))).not.toContain("last platform admin");
  });

  it("W3-access-ui-36: Check connection: one line per check, the fix on a failed line", async () => {
    vi.stubGlobal("fetch", answer("check_ok"));
    const good = ok(await checkDirectory());
    expect(good.ok).toBe(true);
    expect(good.lines.map((l) => l.name)).toEqual(["settings", "credential", "graph permission", "clock"]);
    vi.stubGlobal("fetch", answer("check_denied"));
    const bad = ok(await checkDirectory());
    expect(bad.ok).toBe(false);
    const t = text(renderToStaticMarkup(createElement(CheckLines, { lines: bad.lines })));
    expect(t).toContain("Failed graph permission");
    expect(t).toContain("User.Read.All");
    vi.stubGlobal("fetch", answer("check_auditor_refused"));
    const refused = await checkDirectory();
    expect(refused.state === "error" && refused.status).toBe(403);
  });

  it("W3-access-ui-37/38/39: the fixture names no person: addresses at example.com only, and no secret", () => {
    const raw = JSON.stringify(A);
    for (const m of raw.match(/[\w.+-]+@[\w.-]+/g) ?? []) expect(m).toMatch(/@example\.com$/);
    expect(raw).not.toMatch(/client_secret|entra-graph-secret/);
  });
});
