import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * W3-access-ui-43, -44, -45 and -46 over authz's wave 3 answers, recorded in a scratch copy of authz's workspace by
 * fixtures/record_authz_signin_answers.py: SSO entry decisions and a tagged check (43), the whiteboard's scope tree and grants
 * (44), a flagged mover and a disabled leaver with flagged grants (45), and `attributes.entra` beside a custom field (46).
 */

let roles: { permissions: string[]; appRoles: string[] } = { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] };
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: roles }) }));
vi.mock("@/components/drill", () => ({
  DrillModal: ({ title, subtitle, children }: { title: string; subtitle?: string; children: unknown }) =>
    createElement("div", { role: "dialog", "aria-label": title }, createElement("p", null, subtitle ?? ""), children as never),
}));

import { changeRow, entraOf, entraText, readDecisionPage, readGrant, readReviews, readRowAnswer, readScopeValue, readTables, readUser, type Grant } from "@/lib/api/access-ui";
import { DecisionDetail, DecisionTable } from "@/components/access/decisions";
import { Tree } from "@/components/access/editor/tree";
import { ScopeTree } from "@/components/access/scopes";
import { ScopeChips, scopeGroups } from "@/components/access/parts";
import { FLAG_LINE, GrantDetail } from "@/components/access/grants";
import { UserModal, UserTable } from "@/components/access/users";
import { ReviewList } from "@/components/access/reviews";
import { grantState, nestedLine } from "@/components/access/logic";
import { ENTRA_COLUMN, entraColumn, fieldChange, formatCell, reparentChoices } from "@/components/access/editor/logic";
import { ReasonProvider } from "@/components/access/editor/reason";

type Answer = { status: number; body?: unknown };
const A = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "authz-signin-answers.json"), "utf8")) as Record<string, Answer>;
const body = (k: string) => A[k].body as Record<string, unknown>;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/\s+/g, " ").trim();
const render = (el: unknown) => renderToStaticMarkup(createElement(ReasonProvider, null, el as never));
const NOW = Date.parse("2026-12-11T12:00:00Z");

afterEach(() => {
  vi.unstubAllGlobals();
  roles = { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] };
});

describe("W3-access-ui-43: the decision log shows sign-in decisions", () => {
  it("SSO entries and refusals show via sso and the app; the tagged check shows via check; nothing throws", () => {
    const sso = readDecisionPage(body("decisions_sso")).decisions;
    const check = readDecisionPage(body("decisions_board")).decisions;
    expect(sso.length).toBe(3);
    expect(new Set(sso.map((d) => d.via))).toEqual(new Set(["sso"]));
    expect(sso.some((d) => d.allowed) && sso.some((d) => !d.allowed)).toBe(true);
    expect(check[0].via).toBe("check");
    const html = render(createElement(DecisionTable, { rows: [...sso, ...check], onOpen: () => {} }));
    const rows = html.match(/<tr[^>]*cursor-pointer[\s\S]*?<\/tr>/g) ?? [];
    expect(rows.length).toBe(4);
    for (const [i, d] of [...sso, ...check].entries()) {
      expect(text(rows[i])).toContain(d.app as string);
      expect(text(rows[i])).toContain(` ${d.via} `);
      expect(text(rows[i])).toContain(d.allowed ? "allowed" : "refused");
    }
  });

  it("the drill-down names the caller (the app's SSO client), the reason and the request", () => {
    const refused = readDecisionPage(body("decisions_sso")).decisions.find((d) => !d.allowed)!;
    const t = text(render(createElement(DecisionDetail, { d: refused })));
    expect(t).toContain("Via sso");
    expect(t).toContain("Caller machine:sso_client:entry-client");
    expect(t).toContain(`Reason ${refused.reason}`);
    expect(t).toContain("Request GET /api/sso/authorize");
    const tagged = readDecisionPage(body("decisions_board")).decisions[0];
    expect(text(render(createElement(DecisionDetail, { d: tagged })))).toContain("granted by row1");
  });
});

describe("W3-access-ui-44: scope values whose parent is another type, and the whiteboard's rows", () => {
  const values = (body("scopes").scopes as unknown[]).map(readScopeValue);
  const by = (ref: string) => values.find((v) => v.ref === ref)!;

  it("the scopes page draws Div1 under BA1 and BU1 under Div1", () => {
    const html = render(createElement(ScopeTree, { scopes: { types: [], values }, onAddUnder: () => {} }));
    const order = values.length ? [...html.matchAll(/(business_area:BA1|division:Div1|business_unit:BU1)/g)].map((m) => m[1]) : [];
    expect(order.slice(0, 3)).toEqual(["business_area:BA1", "division:Div1", "business_unit:BU1"]);
  });

  it("the editor's tree nests them under BA1 and names them under their own type instead of saying it has none", () => {
    const types = (body("scope_types").types as { name: string }[]).map((t) => t.name);
    const html = render(createElement(Tree, { types, values, rows: [], canMove: false, onMove: () => {} }));
    expect(html).toMatch(/padding-left:20px"[^>]*data-node="division:Div1"/);
    expect(html).toMatch(/padding-left:36px"[^>]*data-node="business_unit:BU1"/);
    expect(nestedLine("division", values)).toBe("under their parent: Div1 (under business_area:BA1)");
    expect(text(html)).toContain("under their parent: Div1 (under business_area:BA1)");
    expect(nestedLine("nothing_here", values)).toBe("no values yet");
  });

  it("the re-parent picker offers a parent of another type", () => {
    const rows = values.map((v) => ({ id: v.id, parentId: v.parentId }));
    const offered = new Set(reparentChoices(rows, by("division:Div1").id).map((r) => r.id));
    expect(offered.has(by("region:NA").id)).toBe(true);
    expect(offered.has(by("business_unit:BU1").id)).toBe(false);
  });

  it("the grant modal shows each row as its sets per type: {BA1, BA2}×{US}, {BA1}×{US, CA, MX}, {Div1}×{DE, AT}, {BA1}×{DLP}", () => {
    const app = (body("grants_u1").grants as { app: string; role: string }[]).find((g) => g.role === "row1")!.app;
    const grants = (body("grants_u1").grants as { app: string }[]).filter((g) => g.app === app).map(readGrant);
    const shown = (role: string) => {
      const g = grants.find((x) => x.role === role)!;
      const html = render(createElement(ScopeChips, { grant: g }));
      return (html.match(/data-scope-type="[^"]+"[\s\S]*?(?=<span class="flex flex-wrap items-center gap-1" data-scope-type=|$)/g) ?? []).map((grp) =>
        [...grp.matchAll(/>([a-z_]+:[A-Za-z0-9]+)</g)].map((m) => m[1].split(":")[1]).sort().join(","),
      );
    };
    expect(shown("row1")).toEqual(["BA1,BA2", "US"]);
    expect(shown("row2")).toEqual(["BA1", "CA,MX,US"]);
    expect(shown("row3")).toEqual(["AT,DE", "Div1"]);
    expect(shown("row4")).toEqual(["BA1", "DLP"]);
    expect(scopeGroups(grants.find((x) => x.role === "row3")!.scopes).map(([t]) => t)).toEqual(["country", "division"]);
    expect(text(render(createElement(ScopeChips, { grant: grants.find((x) => x.role === "row1")! })))).toMatch(/business_area:BA\d business_area:BA\d × country:US/);
  });
});

describe("W3-access-ui-45: review flags and leavers where grants and users are read", () => {
  const flagged = readUser((body("user_flagged") as { user: unknown }).user);
  const leaver = readUser((body("user_leaver") as { user: unknown }).user);
  const boardGrants = (k: string): Grant[] => ((body(k).grants as unknown[]).map(readGrant)).filter((g) => g.role.startsWith("row"));

  it("Users: the mover carries 'moved in Entra', the leaver 'disabled'; a person with neither carries no flag", () => {
    expect(flagged.reviewFlag).toBe(true);
    expect(leaver.state).toBe("disabled");
    const html = render(createElement(UserTable, { users: [flagged, leaver], searched: false, onOpen: () => {} }));
    const rows = html.match(/<tr[\s\S]*?<\/tr>/g)!.slice(1);
    expect(text(rows[0])).toContain("moved in Entra");
    expect(text(rows[1])).toContain("disabled");
    const plain = readUser((body("users_list").users as unknown[])[0]);
    const quiet = render(createElement(UserTable, { users: [{ ...plain, reviewFlag: false, state: "active" }], searched: false, onOpen: () => {} }));
    expect(text(quiet)).not.toMatch(/moved in Entra|disabled/);
  });

  it("Grants: the mover's and the leaver's grants read flagged, with one line why in the grant modal; an unflagged grant has none", () => {
    for (const k of ["grants_flagged", "grants_leaver"]) {
      const gs = boardGrants(k);
      expect(gs.length, k).toBeGreaterThan(0);
      expect(gs.every((g) => grantState(g, NOW) === "flagged"), k).toBe(true);
    }
    const g = boardGrants("grants_flagged")[0];
    expect(text(render(createElement(GrantDetail, { grant: g, now: NOW, onClose: () => {}, onChanged: () => {} })))).toContain(`Flagged ${FLAG_LINE}`);
    expect(text(render(createElement(GrantDetail, { grant: { ...g, reviewFlag: false }, now: NOW, onClose: () => {}, onChanged: () => {} })))).not.toContain(FLAG_LINE);
  });

  it("Reviews: the flagged grants are drawn under 'Holder moved in Entra', each reading flagged; the group is absent when none is", () => {
    const r = readReviews(body("reviews"));
    expect(r.flagged.length).toBeGreaterThan(0);
    expect(r.flagged.every((g) => g.reviewFlag)).toBe(true);
    const html = render(createElement(ReviewList, { r, within: "30", now: NOW, onOpen: () => {} }));
    const t = text(html);
    expect(t).toContain(`${r.flagged.length} Holder moved in Entra`);
    for (const g of r.flagged) expect(t).toContain(g.principal.label);
    expect(t).toContain("flagged");
    const none = text(render(createElement(ReviewList, { r: { ...r, flagged: [] }, within: "30", now: NOW, onOpen: () => {} })));
    expect(none).not.toContain("Holder moved in Entra");
  });

  it("the IAM data editor's users table carries state and review_flag columns, and the grid's cell text for a set flag is yes", () => {
    const users = readTables(body("users_tables")).find((t) => t.name === "users")!;
    expect(users.columns.map((c) => c.name)).toEqual(expect.arrayContaining(["state", "review_flag"]));
    expect(formatCell(true, "boolean")).toBe("yes");
    expect(formatCell(false, "boolean")).toBe("no");
  });
});

describe("W3-access-ui-46: directory attributes beside custom fields in users.attributes", () => {
  it("Users: the person's Entra attributes show read-only, labelled From Entra; none when the sync wrote none", () => {
    const u = readUser((body("user_flagged") as { user: unknown }).user);
    expect(u.entra).toEqual({ department: "Claims", job_title: "Analyst", office_location: "Zurich" });
    expect(entraText(u.entra)).toBe("department: Claims · job_title: Analyst · office_location: Zurich");
    const html = render(createElement(UserModal, { user: u, now: NOW, onClose: () => {}, onChanged: () => {} }));
    expect(text(html)).toContain("From Entra department: Claims · job_title: Analyst · office_location: Zurich");
    expect(html).not.toMatch(/<input[^>]*Claims/);
    expect(entraOf({})).toBeNull();
    expect(text(render(createElement(UserModal, { user: { ...u, entra: null }, now: NOW, onClose: () => {}, onChanged: () => {} })))).not.toContain("From Entra");
  });

  it("the editor: a custom field's save sends only that field, never entra; the service keeps entra and refuses a change to it", async () => {
    const users = readTables(body("users_tables")).find((t) => t.name === "users")!;
    const row = readRowAnswer(body("users_row"), users)!;
    expect(row.attributes.entra).toBeTruthy();
    const change = fieldChange(row, "attributes.cost_centre", "CC-100", "RITM0960001");
    expect(change.attributes).toEqual({ cost_centre: "CC-100" });
    const f = vi.fn(async () => new Response(JSON.stringify(A.custom_field_save.body), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", f);
    const saved = await changeRow("users", row.id, change);
    expect(saved.state).toBe("ok");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toContain(`/api/authz/tables/users/rows/${row.id}`);
    expect(init.method).toBe("PATCH");
    const sent = JSON.parse(String(init.body));
    expect(sent.values).toEqual({ attributes: { cost_centre: "CC-100" } });
    expect(String(init.body)).not.toContain("entra");
    const after = readRowAnswer(body("users_row_after"), users)!;
    expect(after.attributes).toEqual({ cost_centre: "CC-100", entra: row.attributes.entra });
    expect(A.entra_change_refused.status).toBe(400);
    expect(String(body("entra_change_refused").error)).toContain("written by the Entra directory sync only");
  });

  it("the editor: the From Entra column is read-only (not editable, creatable or sortable, outside the attributes.* field columns)", () => {
    const c = entraColumn();
    expect(c.name).toBe(ENTRA_COLUMN);
    expect(c.editable || c.creatable || c.sortable).toBe(false);
    expect(c.name.startsWith("attributes.")).toBe(false);
  });
});
