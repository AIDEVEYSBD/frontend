import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AUTHZ, readPersonRoleSource, readRoleSource, type Grant, type PersonRoleSource, type Read, type RoleSource } from "@/lib/api/access-ui";
import { ageText, bindingText, iamRoleOf, ignoredLine, personIam, readStatus, seedSource, shortRole } from "@/components/access/role-source";
import { RoleSourceBlock, RoleSourceProblem } from "@/components/access/role-source-parts";

/**
 * The port of console commit 5597797 (roles from Google Cloud IAM, and where each comes from) onto the rebuild's
 * role-source switch: IAM bindings become Saros grants (gcp-iam), applied within about a minute; the console reads the
 * page's role source and one person's IAM roles, and never says "read live".
 */
const P = "projects/p1/roles/";
const PAGE = {
  mode: "iam",
  iam: {
    project: "p1",
    roles: [{ role: "platform_admin", iam_role: `${P}agentFactoryPlatformAdmin` }, { role: "operator", iam_role: `${P}agentFactoryOperator` }],
    state: "live", age_s: 40, error: null, ignored_conditional: 2, ever_read: true,
    change_url: "https://console.cloud.google.com/iam-admin/iam?project=p1",
  },
};
const grant = (id: string, role: string, ticket: string | null, over: Partial<Grant> = {}): Grant => ({
  id, principal: { kind: "user", id: "u1", label: "Ana" }, app: "saros", role, actions: null, scopes: [], global: true, ticket,
  grantedBy: null, grantedAt: null, expiresAt: null, reviewDueAt: null, reviewFlag: null, reviewedAt: null, reviewedBy: null,
  revokedAt: null, revokedBy: null, revokeReason: null, state: "live", requestId: null, breakGlassReason: null, ...over,
});
const name = (r: string) => (r === "operator" ? "Operator" : r === "auditor" ? "Auditor" : r);

describe("reading the role source", () => {
  it("reads the page's IAM block", () => {
    const rs = readRoleSource(PAGE);
    expect(rs.mode).toBe("iam");
    expect(rs.iam).toMatchObject({ project: "p1", state: "live", ageS: 40, ignoredConditional: 2, everRead: true, changeUrl: PAGE.iam.change_url });
    expect(rs.iam?.roles).toEqual([{ role: "platform_admin", iamRole: `${P}agentFactoryPlatformAdmin` }, { role: "operator", iamRole: `${P}agentFactoryOperator` }]);
  });
  it("map mode has no IAM block", () => {
    expect(readRoleSource({ mode: "map", iam: null })).toEqual({ mode: "map", iam: null });
    expect(readPersonRoleSource({ mode: "map", iam: null })).toEqual({ mode: "map", iam: null });
  });
  it("refuses a shape it cannot read, so the read fails loudly", () => {
    expect(() => readRoleSource({})).toThrow();
    expect(() => readRoleSource({ mode: "iam", iam: null })).toThrow();
    expect(() => readRoleSource({ mode: "iam", iam: { ...PAGE.iam, state: "fresh" } })).toThrow();
    expect(() => readPersonRoleSource({ mode: "iam", iam: { state: "read", roles: "none" } })).toThrow();
    expect(() => readPersonRoleSource({ mode: "iam", iam: { state: "read", roles: [{ role: "operator", source: "map" }] } })).toThrow();
  });
  it("keeps only Google Cloud's own page as the change link", () => {
    expect(readRoleSource({ mode: "iam", iam: { ...PAGE.iam, change_url: "https://evil.example/iam" } }).iam?.changeUrl).toBeNull();
    expect(readRoleSource({ mode: "iam", iam: { ...PAGE.iam, change_url: "javascript:alert(1)" } }).iam?.changeUrl).toBeNull();
  });
  it("names its doors", () => {
    expect(AUTHZ.roleSource).toEqual({ method: "GET", path: "/api/authz/role-source" });
    expect(AUTHZ.userRoleSource).toEqual({ method: "GET", path: "/api/authz/users/{id}/role-source" });
  });
});

describe("the page's lines", () => {
  const iam = readRoleSource(PAGE).iam!;
  it("says how IAM was read, never 'read live'", () => {
    expect(readStatus(iam)).toEqual({ tone: "ok", label: "IAM read", line: "Read from Google Cloud 40 seconds ago." });
    expect(readStatus({ ...iam, state: "stale", ageS: 180, error: "answered 503" })).toEqual({
      tone: "warn", label: "IAM not reachable", line: "Google Cloud could not be asked; the read from 3 minutes ago is in use. answered 503",
    });
    expect(readStatus({ ...iam, state: "unread", everRead: true, error: null }).line).toContain("Saros takes back the roles it gave from IAM");
    expect(readStatus({ ...iam, state: "unread", everRead: false, error: "no identity" }).line).toBe("Not read yet: roles already given from IAM stay as they are until it is read. no identity");
    for (const s of ["live", "stale", "unread"] as const) expect(readStatus({ ...iam, state: s }).line).not.toMatch(/read live/i);
  });
  it("names ignored conditional bindings, the custom role behind a Saros role, and a grant's seed", () => {
    expect(ignoredLine(0)).toBe("");
    expect(ignoredLine(1)).toBe("One conditional binding is ignored: Saros does not evaluate IAM conditions.");
    expect(ignoredLine(2)).toContain("2 conditional bindings are ignored");
    expect(iamRoleOf(readRoleSource(PAGE), "operator")).toBe("agentFactoryOperator");
    expect(iamRoleOf(readRoleSource(PAGE), "auditor")).toBeNull();
    expect(iamRoleOf({ mode: "map", iam: null }, "operator")).toBeNull();
    expect(iamRoleOf(null, "operator")).toBeNull();
    expect(shortRole(`${P}x`)).toBe("x");
    expect(seedSource("gcp-iam")).toBe("Google Cloud IAM");
    expect(seedSource("env-seed")).toBe("IAP_ROLE_MAP");
    expect(seedSource("RITM1")).toBeNull();
    expect(ageText(null)).toBe("an unknown time");
  });
});

describe("personIam: one person's grants against what IAM gives them", () => {
  const read = (x: unknown) => readPersonRoleSource(x).iam!;
  it("names the binding behind each IAM grant, and what is still to apply or to end", () => {
    const iam = read({ mode: "iam", iam: { state: "read", read_state: "live", age_s: 5, why: null, change_url: PAGE.iam.change_url, roles: [
      { role: "operator", source: "group", via: `${P}agentFactoryOperator`, member: "group:ops@example.com" },
      { role: "auditor", source: "domain", via: `${P}agentFactoryAuditor`, member: "domain:corp.example.com" },
    ] } });
    const v = personIam([grant("g1", "operator", "gcp-iam"), grant("g2", "platform_admin", "gcp-iam"), grant("g3", "auditor", "env-seed")], iam, name);
    expect(v.byGrant.g1).toEqual({ text: "From Google Cloud IAM, through IAM group ops@example.com (agentFactoryOperator).", tone: "dim" });
    expect(v.byGrant.g2).toEqual({ text: "Google Cloud IAM no longer gives this role: Saros takes it back within about a minute.", tone: "warn" });
    expect(v.byGrant.g3).toBeUndefined();
    expect(v.coming).toEqual(["Google Cloud IAM gives Auditor, through IAM domain corp.example.com: Saros applies it within about a minute of their next request."]);
    expect(v.note).toBeNull();
  });
  it("an answered empty list is no IAM role; a pending or revoked grant is not counted", () => {
    const iam = read({ mode: "iam", iam: { state: "read", roles: [] } });
    const v = personIam([grant("g1", "operator", "gcp-iam", { state: "pending" }), grant("g2", "auditor", "gcp-iam", { revokedAt: "2026-12-01T00:00:00Z" })], iam, name);
    expect(v).toEqual({ byGrant: {}, coming: [], note: null });
  });
  it("an unread policy is a failure, never none; not applicable says why", () => {
    const unread = personIam([grant("g1", "operator", "gcp-iam")], read({ mode: "iam", iam: { state: "unread", why: "answered 403" } }), name);
    expect(unread.note).toEqual({ tone: "err", text: "Their roles in Google Cloud IAM could not be read: answered 403" });
    expect(unread.byGrant).toEqual({});
    const na = personIam([], read({ mode: "iam", iam: { state: "not_applicable", why: "a user with an Entra object id gets no role from Google Cloud IAM" } }), name);
    expect(na.note?.tone).toBe("faint");
  });
  it("words each binding", () => {
    expect(bindingText({ source: "iam", member: "user:ana@example.com" })).toBe("bound to them in IAM");
    expect(bindingText({ source: "group", member: "group:eng@example.com" })).toBe("through IAM group eng@example.com");
  });
});

describe("the page's IAM block", () => {
  const html = (read: Read<RoleSource> | null) => renderToStaticMarkup(createElement(RoleSourceBlock, { read }));
  it("shows the project, the read, the ignored bindings and Google Cloud's page under iam", () => {
    const out = html({ state: "ok", data: readRoleSource(PAGE) });
    expect(out).toContain("Roles from Google Cloud IAM");
    expect(out).toContain("Project p1");
    expect(out).toContain("IAM read");
    expect(out).toContain("applied within about a minute");
    expect(out).toContain("2 conditional bindings are ignored");
    expect(out).toContain('href="https://console.cloud.google.com/iam-admin/iam?project=p1"');
    expect(out).toContain('target="_blank"');
  });
  it("shows nothing under the role map, and the failure when the read failed", () => {
    expect(html({ state: "ok", data: { mode: "map", iam: null } })).toBe("");
    expect(html(null)).toBe("");
    const failed = html({ state: "error", status: 500, message: "boom (500 from GET /api/authz/role-source)" });
    expect(failed).toContain("Where roles come from could not be read: boom");
    expect(failed).toContain('role="alert"');
    expect(renderToStaticMarkup(createElement(RoleSourceProblem, { read: { state: "unavailable", method: "GET", path: "/api/authz/role-source", status: 404 } }))).toContain("Not available on this service yet");
  });
});

describe("where the pieces are used", () => {
  const src = (f: string) => readFileSync(join(__dirname, "..", "..", f), "utf8");
  it("the person modal reads one person's IAM roles only under iam, and labels seeded grants by their source", () => {
    const m = src("components/access/person-modal.tsx");
    expect(m).toMatch(/iamOn \? readUserRoleSource\(row\.id\)/);
    expect(m).toContain("{seedShort(g.ticket)}");
    expect(m).not.toContain("set by the deployment");
    expect(m).toMatch(/iamOn && g\.ticket === IAM_SEED && changeUrl/);
  });
  it("the People list labels a seeded grant from granted_via alone and never reads a person's IAM roles", () => {
    const p = src("components/access/people.tsx");
    expect(p).toContain("seedSource(g.ticket)");
    expect(p).not.toContain("readUserRoleSource");
    expect(p).toContain("<RoleSourceBlock read={roleSource.read} />");
  });
  it("the roles page names the IAM custom role under each Saros role", () => {
    expect(src("components/access/roles-page.tsx")).toContain("iamRoleOf(source, r.name)");
  });
  it("none of it says the policy is read live", () => {
    // roles-page.tsx says "read live" of who may approve (the live grants), not of IAM; it is left out here.
    for (const f of ["components/access/role-source.ts", "components/access/role-source-parts.tsx", "components/access/person-modal.tsx", "components/access/people.tsx"])
      expect(src(f), f).not.toMatch(/read live|break-glass admins/i);
  });
});

// Keep the type import used: a person's answer under the role map.
const _map: PersonRoleSource = { mode: "map", iam: null };
void _map;
