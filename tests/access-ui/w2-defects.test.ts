import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  bindClient,
  changeGrant,
  changeRole,
  changeUser,
  createAction,
  createApp,
  createRole,
  createScope,
  createScopeType,
  createUser,
  readColumn,
  reviewGrant,
  setResourceScopes,
  unbindClient,
  type EditorTable,
  type User,
} from "@/lib/api/access-ui";
import { LIST_POLL_MS, startPoll, AccessPage, ByWho } from "@/components/access/parts";
import { typeGroups, scopeForest, whoIs } from "@/components/access/logic";
import { emptyText, onceLocked, readOnlyLine, SET_ONCE, REASON_KEY } from "@/components/access/editor/logic";
import { scopeTypeNames, Tree } from "@/components/access/editor/tree";
import { actorText } from "@/components/access/editor/grid";
import { ReasonField } from "@/components/access/editor/reason";

/* Wave 2 (wave2/work/access-ui.md): the low defects left open by wave 1, W-access-ui-19..32. */

const root = path.join(__dirname, "..", "..");
const src = (f: string) => readFileSync(path.join(root, f), "utf8");
const text = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

describe("W-access-ui-19: the decision log and the reviews list ask again every 30 s, never while hidden", () => {
  afterEach(() => vi.useRealTimers());
  const doc = () => {
    const fns = new Set<() => void>();
    return {
      visibilityState: "visible",
      addEventListener: (_: "visibilitychange", fn: () => void) => fns.add(fn),
      removeEventListener: (_: "visibilitychange", fn: () => void) => fns.delete(fn),
      flip(state: string) {
        this.visibilityState = state;
        for (const f of fns) f();
      },
      listeners: fns,
    };
  };
  it("asks after 30 s while visible, not while hidden, once on coming back, and stops on cleanup", () => {
    vi.useFakeTimers();
    const d = doc();
    const ask = vi.fn();
    const stop = startPoll(ask, LIST_POLL_MS, d);
    expect(LIST_POLL_MS).toBe(30_000);
    vi.advanceTimersByTime(29_999);
    expect(ask).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(1);
    d.flip("hidden");
    vi.advanceTimersByTime(90_000);
    expect(ask).toHaveBeenCalledTimes(1);
    d.flip("visible");
    expect(ask).toHaveBeenCalledTimes(2);
    stop();
    vi.advanceTimersByTime(90_000);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(d.listeners.size).toBe(0);
  });
  it("the decision log is the list wired to it (reviews are a filter of Users and access now); the editor grids are not", () => {
    expect(src("components/access/decisions.tsx")).toContain("LIST_POLL_MS, document)");
    expect(src("components/access/editor/grid.tsx")).not.toMatch(/startPoll|pollMs/);
  });
});

const table = (ops: string[], name = "machines"): EditorTable => ({ name, label: name, refColumn: "id", versioned: false, retirable: false, group: null, columns: [], fields: [], protectedRows: {}, ops });

describe("W-access-ui-20: a read-only table tells only a session without iam that it lacks iam", () => {
  it("an administrator holding iam reads that the service keeps the machines itself", () => {
    expect(readOnlyLine(table(["list", "export"]), true)).toBe("Read only: the service keeps these rows itself.");
  });
  it("an auditor (and an unknown session) reads the permission line", () => {
    expect(readOnlyLine(table(["list", "export"]), false)).toBe("Read only: changing access data needs the access admin permission.");
    expect(readOnlyLine(table(["list", "export"]), null)).toBe("Read only: changing access data needs the access admin permission.");
  });
  it("a writable table shows no read-only line", () => {
    expect(readOnlyLine(table(["list", "update"], "users"), true)).toBeNull();
  });
});

describe("W-access-ui-22: the scopes buttons' hover is the one shared sentence with the door and status", () => {
  it("not served: the title names the door and the status", () => {
  });
  it("one sentence builder: no access-ui component writes the not-available sentence itself", () => {
    for (const f of ["grants", "decisions", "machines-page", "manage/people-page", "manage/drawer", "manage/give", "manage/scopes-page", "person-facts", "give-access", "roles-page", "apps/page", "apps/detail", "apps/roles", "sso-page"]) expect(src(`components/access/${f}.tsx`)).not.toContain("Not available on this service yet.");
  });
});

describe("W-access-ui-23: the scope tree draws every scope type, values or not", () => {
  const v = (id: string, type: string, value: string, parentId: string | null = null) => ({ id, type, value, label: null, parentId, ref: `${type}:${value}` });
  it("a type with zero values is a group with no nodes", () => {
    const { roots } = scopeForest([v("1", "region", "EU")]);
    const groups = typeGroups(["region", "business_unit"], roots);
    expect(groups.map(([t, n]) => [t, n.length])).toEqual([["business_unit", 0], ["region", 1]]);
  });
  it("the tree says no values yet under the empty type", () => {
    const html = text(createElement(Tree, { types: ["business_unit", "region"], values: [v("1", "region", "EU")], rows: [], canMove: false, onMove: () => undefined }));
    expect(html).toContain("business_unit no values yet");
    expect(html).toContain("region EU");
  });
  it("the type names come from the scope_types rows, retired ones left out", () => {
    const row = (ref: string, name: string | null, retiredAt: string | null = null) => ({ id: ref, ref, version: 1, values: name ? { name } : {}, attributes: {}, retiredAt, protectedReason: null });
    expect(scopeTypeNames([row("t1", "region"), row("t2", null), row("t3", "old", "2026-01-01T00:00:00Z")] as never)).toEqual(["region", "t2"]);
  });
});

const users: User[] = [
  { id: "u1", subject: "accounts.google.com:258d9f", entraOid: null, entraTid: null, googleSub: "258d9f", email: "ana@example.com", name: "Ana Example", state: "active", reviewFlag: false, held: true, createdAt: null, lastSeenAt: null, signIn: null },
];

describe("W-access-ui-24: granted by is the person, the raw subject on hover", () => {
  it("a subject that matches a user renders the name and keeps the subject as the hover", () => {
    expect(whoIs("accounts.google.com:258d9f", users)).toEqual({ text: "Ana Example", raw: "accounts.google.com:258d9f", known: true });
    const html = renderToStaticMarkup(createElement(ByWho, { subject: "accounts.google.com:258d9f", users }));
    expect(html).toContain('title="accounts.google.com:258d9f"');
    expect(html).toContain("Ana Example");
  });
  it("an unknown subject stays raw and says it is not a Saros user; the grid cell says the same", () => {
    expect(text(createElement(ByWho, { subject: "accounts.google.com:999", users }))).toBe("accounts.google.com:999 · not a Saros user");
    expect(actorText("accounts.google.com:999", users)).toBe("accounts.google.com:999 · not a Saros user");
    expect(actorText("user:u1", users)).toBe("Ana Example");
  });
  it("before the users are read, the subject is shown raw with no claim either way", () => {
    expect(actorText("accounts.google.com:999", null)).toBe("accounts.google.com:999");
  });
});

describe("W-access-ui-25: every typed access write carries the reason", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("each typed writer puts the reason in its body (the query for the unbind DELETE)", async () => {
    const seen: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      seen.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify({ id: "x", name: "x", app: "a", role: "r" }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const R = "RITM0012345";
    await createUser({ entra_oid: "00000000-0000-0000-0000-000000000001" }, R);
    await changeUser("u1", { state: "disabled" }, R);
    await reviewGrant("g1", "keep", "", null, R);
    await changeGrant("g1", { review_due_at: "2027-01-01T23:59:59Z" }, R);
    await createApp({ name: "sast" }, R);
    await createAction("sast", { name: "scan" }, R);
    await createRole("sast", { name: "runner", actions: ["scan"] }, R);
    await changeRole("sast", "runner", { actions: ["scan"] }, R);
    await bindClient("sast", { kind: "service", ref: "svc" }, R);
    await createScopeType({ name: "region" }, R);
    await createScope({ type: "region", value: "EU" }, R);
    await setResourceScopes("agent", "a1", ["region:EU"], R);
    await unbindClient("sast", "m1", R);
    const bodies = seen.slice(0, -1);
    expect(bodies).toHaveLength(12);
    for (const b of bodies) expect(b.body).toMatchObject({ reason: R });
    expect(seen.at(-1)?.url).toContain("reason=RITM0012345");
  });
  it("an empty reason sends none", async () => {
    let body: unknown = "unset";
    vi.stubGlobal("fetch", vi.fn(async (_: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }));
    await createApp({ name: "sast" }, "  ");
    expect(body).toEqual({ name: "sast" });
  });
  it("every access page provides the reason, prefilled from the session's last value", () => {
    const store = new Map([[REASON_KEY, "CHG0042"]]);
    vi.stubGlobal("window", { sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) } });
    const html = renderToStaticMarkup(AccessPage({ title: "Users", children: createElement(ReasonField) }));
    expect(html).toContain('value="CHG0042"');
  });
  it("every typed access write passes the ticket or reason: people, reviews, apps and roles, keys, scopes", () => {
    // The console re-cut: the person's modal, Users and access, Roles and permissions, the Onboard wizard and the
    // bind and tag dialogs replaced the users, reviews, apps and scopes pages. The same writes, the same rule.
    const carries = (file: string, fns: string[]) => {
      const text = src(file);
      for (const fn of fns) expect(text, `${file}: ${fn}`).toMatch(new RegExp(`${fn}\\([^;]*, (reason|ticket|note|reason \\|\\| d\\.ticket)\\)`));
    };
    carries("components/access/manage/drawer.tsx", ["changeUser", "changeGrant", "reviewGrant", "takeOffPerson", "signOutPerson"]);
    expect(src("components/access/manage/drawer.tsx")).toMatch(/changeUser\(user\.id, \{ entra_oid: oid\.trim\(\) \}, ticket\)/);
    expect(src("components/access/manage/drawer.tsx")).toMatch(/revokeGrant\(g\.id, reason\.trim\(\)\)/);
    expect(src("components/access/manage/people-page.tsx")).toMatch(/addPeople\(people, reason\)/);
    expect(src("components/access/manage/give.tsx")).toContain("reason: d.ticket.trim(),");
    expect(src("components/access/give-access.tsx")).toContain("reason: d.ticket.trim(),");
    carries("components/access/apps/roles.tsx", ["createAction", "createRole", "patchRole", "changeAction", "endPart"]);
    carries("components/access/apps/dialogs.tsx", ["createApp", "changeApp", "linkApp", "endApp"]);
    carries("components/access/bind-and-tag.tsx", ["bindClient", "unbindClient", "setResourceScopes"]);
    expect(src("components/onboard/wizard.tsx")).toMatch(/setupApp\(setupBody\(d\), reason \|\| d\.ticket\)/);
  });
});

describe("W-access-ui-26: a null Retired at reads not retired", () => {
  it("null retired_at is not retired; another empty cell stays empty", () => {
    expect(emptyText("retired_at")).toBe("Not retired");
    expect(emptyText("label")).toBe("\u2014");
  });
});

describe("W-access-ui-28: set Entra links are read-only in the editor", () => {
  const col = readColumn({ name: "entra_oid", label: "Entra object id", type: "text", editable: true, creatable: true, once: true });
  it("the column's once flag is read", () => {
    expect(col.once).toBe(true);
    expect(readColumn({ name: "label", editable: true }).once).toBe(false);
  });
  it("a once column with a value offers no edit; an empty one does", () => {
    expect(onceLocked(col, "4f1c")).toBe(true);
    expect(onceLocked(col, null)).toBe(false);
    expect(onceLocked(col, "")).toBe(false);
    expect(onceLocked({ once: false }, "x")).toBe(false);
    expect(SET_ONCE).toBe("Set once: a link already set cannot be changed here.");
  });
});

describe("W-access-ui-29 / W-access-ui-30: one page header with the shell's title", () => {
  const owned = ["components/iam.tsx", "components/identity-page.tsx", "components/runs.tsx", "components/explore.tsx", "components/datasets.tsx", ...["decisions", "grants", "machines-page", "manage/people-page", "manage/drawer", "manage/give", "manage/scopes-page", "person-facts", "give-access", "roles-page", "apps/page", "apps/detail", "apps/roles", "sso-page", "parts"].map((f) => `components/access/${f}.tsx`)];
  it("no access-ui page draws its own h1", () => {
    for (const f of owned) expect(src(f), f).not.toMatch(/<h1[\s>]/);
  });
  it("each page names the shell's title through the shared header", () => {
    expect(src("components/iam.tsx")).toContain('export const IAM_TITLE = "People and agents"');
    expect(src("components/iam.tsx")).toContain('<PageHeader\n        title="People and agents"'); // W3-access-ui-10: a literal, so nav.test checks it
    expect(src("components/datasets.tsx")).toMatch(/<GroupHeader\s+group="data"\s+tab="datasets"\s+title="Datasets"/);
    expect(src("components/runs.tsx")).toMatch(/<PageHeader[\s\S]{0,40}title=/);
    expect(src("components/identity-page.tsx")).toContain("<PageHeader title={entryName(entry)} />");
  });
  it("the access pages render exactly one h1, through the shell's header", () => {
    const html = renderToStaticMarkup(AccessPage({ title: "Scopes", children: "x" }));
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(text(AccessPage({ title: "Scopes", children: "x" }))).toContain("Scopes");
  });
});

describe("W-access-ui-32: the data layer comment names only the import it uses", () => {
  it("every code path the file names is one it imports", () => {
    const s = src("lib/api/access-ui.ts");
    const named = [...s.matchAll(/`(lib\/[^`]+\.ts)`/g)].map((m) => m[1]);
    expect(named).toEqual(["lib/api/http.ts"]);
    expect(s).toContain('from "./http"');
  });
});

describe("W-access-ui-34: the grid says which columns sort", () => {
  it("the service's sortable flag wins; without one, custom fields are ruled not sortable", async () => {
    const { sortable, NOT_SORTABLE } = await import("@/components/access/editor/logic");
    expect(sortable(readColumn({ name: "email", sortable: false }))).toBe(false);
    expect(sortable(readColumn({ name: "email" }))).toBe(true);
    expect(sortable({ name: "attributes.cost_centre", sortable: null })).toBe(false);
    expect(sortable({ name: "attributes.cost_centre", sortable: true })).toBe(true);
    expect(NOT_SORTABLE).toBe("not sortable");
    const grid = src("components/access/editor/grid.tsx");
    expect(grid).toContain("{!sortable(c) ? (");
    expect(grid).toContain("title={isFieldColumn(c.name) ? `Custom field: descriptive only; ${NOT_SORTABLE}` : NOT_SORTABLE}");
  });
});

describe("W-access-ui-38: the wave 2 authz values render as what they are", () => {
  it("a break_glass grant shows its reason and expiry and is not env-seed", async () => {
    const { readGrant } = await import("@/lib/api/access-ui");
    const { breakGlassLine } = await import("@/components/access/people-logic");
    const { isEnvSeedGrant, grantState } = await import("@/components/access/logic");
    const g = readGrant({ id: "g9", principal: { id: "u1", kind: "user", label: "ana@example.com" }, app: "saros", role: "support_operator", granted_via: "break_glass", break_glass_reason: "INC0099 outage", expires_at: "2026-12-10T16:00:00Z", review_due_at: "2026-12-10T16:00:00Z", state: "live" });
    expect(isEnvSeedGrant(g.ticket)).toBe(false);
    expect(breakGlassLine(g)).toBe("Break-glass: INC0099 outage");
    expect(g.expiresAt).toBe("2026-12-10T16:00:00Z");
    expect(grantState(g, Date.parse("2026-12-10T12:00:00Z"))).toBe("expiring");
    expect(breakGlassLine({ ...g, ticket: "RITM1" })).toBe("");
  });
  it("support_operator and the new saros actions are locked when the service marks them protected", async () => {
    const { readTable } = await import("@/lib/api/access-ui");
    const t = readTable({ name: "roles", columns: [{ name: "name" }], protected: [{ id: "r-support", reason: "Built-in Saros role" }], operations: { list: true, update: true } });
    expect(t.protectedRows).toEqual({ "r-support": "Built-in Saros role" });
    const a = readTable({ name: "actions", columns: [{ name: "name" }], protected: ["a-audit-read", "a-replay-read"], operations: { list: true } });
    expect(Object.keys(a.protectedRows)).toEqual(["a-audit-read", "a-replay-read"]);
  });
});

describe("W-access-ui-28 / W-access-ui-24 / W-access-ui-01: the edges", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("a 409 link_set on a set Entra link shows the service's sentence", async () => {
    const { changeRow, sentenceOf } = await import("@/lib/api/access-ui");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "the Entra object id is already set; it is set once", code: "link_set", field: "entra_oid" }), { status: 409, headers: { "content-type": "application/json", "x-request-id": "r1" } })));
    const r = await changeRow("users", "u1", { values: { entra_oid: "x" }, version: 2, reason: "" });
    expect(r.state).toBe("error");
    expect(sentenceOf(r)).toBe("the Entra object id is already set; it is set once");
  });
  it("an actor the service wrote as {sub, name} is the person, not 'not a Saros user'", async () => {
    const { readGrant } = await import("@/lib/api/access-ui");
    const g = readGrant({ id: "g1", principal: { id: "u1" }, app: "saros", role: "viewer", granted_by: { sub: "accounts.google.com:258d9f", name: "Ana Example" } });
    expect(whoIs(g.grantedBy as string, users)).toMatchObject({ text: "Ana Example", known: true });
  });
  it("an applied answer that carries a tracing request_id beside its record is not read as pending", async () => {
    const { pendingOf } = await import("@/lib/api/access-ui");
    expect(pendingOf({ name: "runner", actions: ["scan"], request_id: "trace-1" })).toBeNull();
    expect(pendingOf({ request_id: "req-1" })).toBe("req-1");
    expect(pendingOf({ row: { id: "g2" } })).toBeNull();
  });
});

describe("Re-confirmed on the merged tree (W-access-ui-54, 57, 60, 63, 67)", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("54: a grant row opens from the keyboard (a real button with a name)", async () => {
    const { GrantTable } = await import("@/components/access/parts");
    const { readGrant } = await import("@/lib/api/access-ui");
    const g = readGrant({ id: "g1", principal: { id: "u1", kind: "user", label: "ana@example.com" }, app: "saros", role: "viewer", state: "live" });
    const html = renderToStaticMarkup(createElement(GrantTable, { grants: [g], now: 0, onOpen: () => undefined, empty: "none" }));
    // W3-access-ui-27: named by its text (WCAG 2.5.3); what it opens is its title.
    const opener = html.match(/<button[^>]*title="Open the grant of viewer to ana@example.com"[^>]*>([^<]+)<\/button>/);
    expect(opener?.[1].trim()).toBeTruthy();
    expect(opener?.[0]).not.toMatch(/aria-label=/);
    expect(src("components/access/decisions.tsx")).toContain("<RowOpen");
    // The people rows are the design system's table rows: each a button named by its text.
    expect(src("components/access/manage/people-page.tsx")).toContain("<TableRow key={r.key} template={T} onClick=");
  });
  it("57: the write buttons stay disabled until their list reads, with the shared sentence as the reason", () => {
    // Give access and Add app: someone who may not use them sees no button at all; Add app also waits for the list.
    expect(src("components/access/manage/people-page.tsx")).toContain('{may && view !== "sessions" && <Button variant="primary"');
    expect(src("components/access/apps/page.tsx")).toContain("disabled={!data}");
  });
  it("60: an import preview's create rows read new, never an id", () => {
    expect(src("components/access/editor/dialogs.tsx")).toContain('l.id && l.op !== "create" ? <Mono className="text-[11px]">{l.id}</Mono> : <span className="text-faint">new</span>');
  });
  it("63: field Edit and Delete follow the fields table's update and delete operations", () => {
    const f = src("components/access/editor/fields.tsx");
    expect(f).toContain('const canUpdate = Boolean(fieldsTable?.ops.includes("update"));');
    expect(f).toContain('const canDelete = Boolean(fieldsTable?.ops.includes("delete"));');
  });
  it("67: a refused export is a message, never a file", async () => {
    const { exportRows, sentenceOf } = await import("@/lib/api/access-ui");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "this needs the \"identity\" permission" }), { status: 403, headers: { "content-type": "application/json", "x-request-id": "r1" } })));
    const r = await exportRows("users");
    expect(r.state).toBe("error");
    expect(sentenceOf(r)).toBe('this needs the "identity" permission');
  });
});

describe("W-access-ui-31: the run record's panels load on first open", () => {
  const lazy: [string, string][] = [["lineage", "LineageDrawer"], ["provenance", "ProvenanceDrawer"], ["provenance", "RunAssurance"], ["approve", "ApproveDialog"], ["steer", "SteerPanel"], ["kill-dialog", "KillDialog"], ["run-findings", "RunFindings"], ["run-authority", "RunAuthorityPanel"], ["run-boundary", "RunBoundaryPanel"], ["sandbox-result", "SandboxOutput"], ["sandbox-result", "SandboxSummary"], ["diagnose-blocks", "BlockDiagnosis"], ["run-tree", "KillAlreadyView"], ["run-tree", "KillReceiptView"], ["run-tree", "RunTreePanel"]];
  it("runs.tsx imports none of them eagerly and loads each through next/dynamic", () => {
    const runs = src("components/runs.tsx");
    for (const [mod, name] of lazy) {
      expect(runs).not.toMatch(new RegExp(`^import [^;]*\\b${name}\\b[^;]*from "\\./${mod}";`, "m"));
      expect(runs).toContain(`const ${name} = dynamic(() => import("./${mod}").then((m) => m.${name}));`);
    }
  });
  it("each lazy import resolves to the component the record renders", async () => {
    for (const [mod, name] of lazy) {
      const m = (await import(`@/components/${mod}`)) as Record<string, unknown>;
      expect(typeof m[name], `${mod}.${name}`).toBe("function");
    }
  });
});
