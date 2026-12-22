import { afterEach, describe, expect, it, vi } from "vitest";
import { AUTHZ, call, classify, doorUrl, grantBody, readDecision, readDecisionPage, readGrant, readMe, readReviews, readScopeTree, readUser, readUserDetail, readUsers } from "@/lib/api/access-ui";
import { endOfDay, flatten, grantLive, grantProblems, grantState, scopeForest, scopePath } from "@/components/access/logic";

/** Saros answers JSON with its content type; the shell's client reads a body as JSON only when it says so. */
const JSON_TYPE = { "content-type": "application/json" };

const NOW = Date.parse("2026-12-10T12:00:00Z");
const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(NOW + offsetDays * DAY).toISOString();

/* Shapes as api/authz.md section 3 writes them. */
const GRANT = {
  id: "3f0c",
  principal: { kind: "user", id: "u1", label: "Admin" },
  app: "saros",
  role: "auditor",
  actions: ["view", "identity"],
  scopes: [{ id: "s-de", type: "country", value: "DE", label: "Germany", parent: { id: "s-eu", type: "region", value: "EU" }, ref: "country:DE" }],
  global: false,
  granted_via: "RITM0012345",
  granted_by: { sub: "user:u0", name: "Second Admin" },
  granted_at: "2026-12-01T09:00:00Z",
  expires_at: "2027-03-01T00:00:00Z",
  review_due_at: null,
  review_flag: false,
  reviewed_at: null,
  reviewed_by: null,
  revoked_at: null,
  revoked_by: null,
  revoke_reason: null,
  live: true,
  state: "live",
};

describe("classify", () => {
  const door = AUTHZ.users;
  it("reads the router's own 404 as not served", () => {
    expect(classify(404, { error: "this service has no address GET /api/authz/users" }, door)).toEqual({ state: "unavailable", method: "GET", path: "/api/authz/users", status: 404 });
  });
  // W3-access-ui-09: console-ia §4 (binding by CONTRACTS §2.13) lists FastAPI's bare {"detail":"Not Found"} among the answers
  // that serve nothing (shell's `servesNothing`), so a door answering it reads as not served; a 404 with any other sentence is
  // a real refusal and reads as an error naming its status.
  it("reads a bare FastAPI 404 as not served, and a 404 with another sentence as a real refusal", () => {
    expect(classify(404, { detail: "Not Found" }, door)).toEqual({ state: "unavailable", method: "GET", path: "/api/authz/users", status: 404 });
    expect(classify(404, { error: "there is no user 'u9'" }, door)).toEqual({ state: "error", status: 404, message: "there is no user 'u9' (404 from GET /api/authz/users)", body: { error: "there is no user 'u9'" } });
  });
  it("reads 501 as not served", () => {
    expect(classify(501, { error: "not built", phase: 9 }, door)?.state).toBe("unavailable");
  });
  it("reads the router's 405 as not served", () => {
    expect(classify(405, { error: "/api/authz/grants does not take POST" }, AUTHZ.grantCreate)?.state).toBe("unavailable");
  });
  it("reads a record-level 404 as an error with the service's sentence", () => {
    expect(classify(404, { error: "no grant 9" }, AUTHZ.grantRevoke)).toEqual({ state: "error", status: 404, message: "no grant 9 (404 from POST /api/authz/grants/{id}/revoke)", body: { error: "no grant 9" } });
  });
  it("reads refusals (403 self-grant, 409 last admin) as errors with the reason, never as unavailable", () => {
    const self = classify(403, { error: "you cannot grant to yourself" }, AUTHZ.grantCreate);
    expect(self).toEqual({ state: "error", status: 403, message: "you cannot grant to yourself (403 from POST /api/authz/grants)", body: { error: "you cannot grant to yourself" } });
    expect(classify(409, { error: "the last live global platform_admin grant" }, AUTHZ.grantRevoke)?.state).toBe("error");
  });
  it("names the status when Saros answered without a sentence", () => {
    expect(classify(500, { request_id: "r1" }, door)).toEqual({ state: "error", status: 500, message: "the service did not answer GET /api/authz/users (500)", body: { request_id: "r1" } });
  });
  // W-access-ui-18 (d): an answer with none of Saros's error shape (a proxy's page, an empty 405) was refused on the way.
  it("reads an answer without Saros's error shape as refused before reaching Saros", () => {
    expect(classify(500, "<html>", door)).toEqual({ state: "error", status: 500, message: "Refused before reaching Saros (status 500) on GET /api/authz/users." });
    expect(classify(405, "", AUTHZ.grantCreate)).toEqual({ state: "error", status: 405, message: "Refused before reaching Saros (status 405) on POST /api/authz/grants." });
  });
  it("passes a success", () => {
    expect(classify(201, {}, door)).toBeNull();
  });
});

describe("doorUrl", () => {
  it("fills path parameters and drops empty query values", () => {
    expect(doorUrl(AUTHZ.grantRevoke, { id: "g/1" })).toBe("/api/authz/grants/g%2F1/revoke");
    expect(doorUrl(AUTHZ.grants, {}, { principal: "u1", app: "", role: undefined, state: "all" })).toBe("/api/authz/grants?principal=u1&state=all");
  });
});

describe("call", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: typeof body === "string" ? { "content-type": "text/html" } : JSON_TYPE })));
  it("maps a served answer", async () => {
    answer(200, { users: [{ id: "u1", email: "a@example.com", name: "A", state: "active" }] });
    const r = await readUsers();
    expect(r.state === "ok" && r.data[0]).toMatchObject({ id: "u1", name: "A", state: "active" });
  });
  it("reports an unserved door from the real 404", async () => {
    answer(404, { error: "this service has no address GET /api/authz/users" });
    expect((await readUsers()).state).toBe("unavailable");
  });
  it("never turns an answer without its list into an empty list", async () => {
    answer(200, { something: [] });
    expect((await readUsers()).state).toBe("error");
  });
  it("reports a body that is not JSON", async () => {
    answer(200, "<html>");
    expect((await call("me", (b) => b)).state).toBe("error");
  });
  it("reports a network failure with the door", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    const r = await readUsers();
    expect(r.state === "error" && r.message).toContain("GET /api/authz/users");
  });
  it("makes the scope tree unavailable when either of its two doors is", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.startsWith("/api/authz/scope-types") ? new Response(JSON.stringify({ types: [{ name: "country" }] }), { headers: JSON_TYPE }) : new Response(JSON.stringify({ error: "this service has no address GET /api/authz/scopes" }), { status: 404, headers: JSON_TYPE }),
      ),
    );
    const r = await readScopeTree();
    expect(r.state === "unavailable" && r.path).toBe("/api/authz/scopes");
  });
  it("sends the request body as JSON", async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(GRANT), { status: 201, headers: JSON_TYPE }));
    vi.stubGlobal("fetch", f);
    await call("grantCreate", readGrant, { body: { a: 1 } });
    expect(f.mock.calls[0][1]?.method).toBe("POST");
    expect(f.mock.calls[0][1]?.body).toBe('{"a":1}');
  });
});

describe("mappers", () => {
  it("keeps unknowns null, never zero or now", () => {
    expect(readUser({ id: "u1" })).toMatchObject({ id: "u1", name: "u1", entraOid: null, lastSeenAt: null, state: null, reviewFlag: null, held: null });
  });
  it("reads a grant as the spec writes it", () => {
    expect(readGrant(GRANT)).toMatchObject({
      id: "3f0c",
      principal: { kind: "user", id: "u1", label: "Admin" },
      app: "saros",
      role: "auditor",
      global: false,
      ticket: "RITM0012345",
      grantedBy: "Second Admin",
      scopes: [{ id: "s-de", ref: "country:DE", parentId: "s-eu" }],
      state: "live",
      reviewDueAt: null,
    });
  });
  it("refuses a grant without a principal, app or role", () => {
    expect(() => readGrant({ ...GRANT, principal: undefined })).toThrow();
    expect(() => readGrant({ ...GRANT, role: undefined })).toThrow();
  });
  it("reads a user's detail with grants and groups", () => {
    const d = readUserDetail({ user: { id: "u1", name: "A" }, grants: [GRANT], groups_seen: [] });
    expect(d.grants?.length).toBe(1);
    expect(d.groupsSeen).toEqual([]);
  });
  it("reads the three review groups and refuses an answer missing one", () => {
    expect(readReviews({ due: [GRANT], flagged: [], expiring: [] }).due.length).toBe(1);
    expect(() => readReviews({ due: [] })).toThrow();
  });
  it("refuses a decision without an outcome, and reads its cursor", () => {
    expect(() => readDecision({ id: 1, action: "view", principal: { kind: "user", id: "u1" } })).toThrow();
    const p = readDecisionPage({ decisions: [{ id: 7, at: "2026-12-10T10:00:00Z", principal: { kind: "user", id: "u1", label: "A" }, app: "saros", action: "deploy", allowed: false, reason: "no live grant", grants: [], via: "gate", skipped: 0 }], next: 6 });
    expect(p.decisions[0]).toMatchObject({ id: "7", allowed: false, via: "gate" });
    expect(p.next).toBe("6");
  });
  it("reads my access per app with where each action is held, and keeps a missing list null", () => {
    const me = readMe({ user: { id: "u1" }, grants: [], groups: [], apps: { saros: { actions: { view: ["global"], approve: ["country:DE"] } } } });
    expect(me.apps).toEqual([{ app: "saros", actions: [{ action: "view", where: ["global"] }, { action: "approve", where: ["country:DE"] }] }]);
    expect(readMe({}).grants).toBeNull();
    expect(readMe({}).apps).toBeNull();
  });
  it("leaves optional fields out of a grant request rather than sending them empty", () => {
    expect(grantBody({ principal: { user: "u1" }, app: "saros", role: "auditor", where: "everywhere", granted_via: "RITM1" })).toEqual({ principal: { user: "u1" }, app: "saros", role: "auditor", everywhere: true, granted_via: "RITM1" });
    // An empty list is never turned into everywhere: it goes as it is and the service refuses it.
    expect(grantBody({ principal: { user: "u1" }, app: "saros", role: "auditor", where: [], granted_via: "RITM1" })).toEqual({ principal: { user: "u1" }, app: "saros", role: "auditor", scopes: [], granted_via: "RITM1" });
    expect(grantBody({ principal: { group: "g" }, app: "sast", role: "analyst", where: ["country:DE"], granted_via: "RITM2", expires_at: "2027-01-01T23:59:59Z" })).toMatchObject({ scopes: ["country:DE"], expires_at: "2027-01-01T23:59:59Z" });
  });
});

describe("grantState", () => {
  const g = (o: Partial<{ revokedAt: string | null; expiresAt: string | null; reviewDueAt: string | null; reviewFlag: boolean | null; state: string | null }>) => ({ revokedAt: null, expiresAt: null, reviewDueAt: null, reviewFlag: null, ...o });
  it("orders what matters most first", () => {
    expect(grantState(g({ revokedAt: iso(-1), expiresAt: iso(-2) }), NOW)).toBe("revoked");
    expect(grantState(g({ expiresAt: iso(-1), reviewDueAt: iso(-3) }), NOW)).toBe("expired");
    expect(grantState(g({ reviewDueAt: iso(-1), reviewFlag: true }), NOW)).toBe("review overdue");
    expect(grantState(g({ reviewFlag: true, expiresAt: iso(3) }), NOW)).toBe("flagged");
    expect(grantState(g({ expiresAt: iso(10) }), NOW)).toBe("expiring");
    expect(grantState(g({ reviewDueAt: iso(10) }), NOW)).toBe("review soon");
    expect(grantState(g({ expiresAt: iso(100) }), NOW)).toBe("active");
    expect(grantState(g({}), NOW)).toBe("active");
  });
  it("takes the service's word for revoked and expired", () => {
    expect(grantState(g({ state: "revoked" }), NOW)).toBe("revoked");
    expect(grantState(g({ state: "expired", expiresAt: iso(5) }), NOW)).toBe("expired");
  });
  it("says whether a grant still lets its holder act", () => {
    expect(grantLive(g({ expiresAt: iso(1) }), NOW)).toBe(true);
    expect(grantLive(g({ expiresAt: iso(-1) }), NOW)).toBe(false);
    expect(grantLive(g({ revokedAt: iso(-1) }), NOW)).toBe(false);
  });
});

describe("scopes", () => {
  const v = (id: string, type: string, value: string, parentId: string | null = null) => ({ id, type, value, label: null, parentId, ref: `${type}:${value}` });
  it("builds the tree with depths, siblings in order, parents of another type allowed", () => {
    const { roots, broken } = scopeForest([v("de", "country", "DE", "eu"), v("eu", "region", "EU"), v("fr", "country", "FR", "eu"), v("in", "country", "IN")]);
    expect(broken).toEqual([]);
    expect(flatten(roots).map((n) => `${n.depth}:${n.value.value}`)).toEqual(["0:IN", "0:EU", "1:DE", "1:FR"]);
  });
  it("shows a value whose parent is missing or looped as a root, and names it", () => {
    const { roots, broken } = scopeForest([v("a", "t", "A", "b"), v("b", "t", "B", "a"), v("c", "t", "C", "gone")]);
    expect(broken.sort()).toEqual(["a", "b", "c"]);
    expect(flatten(roots).length).toBe(3);
  });
  it("gives a value's path and stops at a loop", () => {
    expect(scopePath("de", [v("eu", "region", "EU"), v("de", "country", "DE", "eu")])).toEqual(["EU", "DE"]);
    expect(scopePath("a", [v("a", "t", "A", "b"), v("b", "t", "B", "a")])).toEqual(["B", "A"]);
  });
});

describe("grant form", () => {
  const base = { principalId: "u1", app: "saros", role: "auditor", expiresAt: "", reviewDueAt: "", ticket: "RITM1" };
  it("accepts a complete form", () => {
    expect(grantProblems(base, NOW)).toEqual([]);
  });
  it("requires the ticket, as the service does", () => {
    expect(grantProblems({ ...base, ticket: " " }, NOW)).toEqual(["Give the ticket that asked for this grant."]);
  });
  it("accepts today as an expiry: a day means its end", () => {
    expect(grantProblems({ ...base, expiresAt: "2026-12-10" }, NOW)).toEqual([]);
  });
  it("refuses a past expiry and missing choices, and leaves the review-after-expiry call to the service", () => {
    expect(grantProblems({ ...base, expiresAt: "2026-12-01" }, NOW)).toContain("The expiry must be a date in the future.");
    expect(grantProblems({ ...base, expiresAt: "2027-01-01", reviewDueAt: "2027-02-01" }, NOW)).toEqual([]);
    expect(grantProblems({ ...base, principalId: "", role: "" }, NOW)).toEqual(["Choose who the grant is for.", "Choose the role."]);
  });
  it("sends a day as its end in UTC, and nothing for an empty field", () => {
    expect(endOfDay("2027-01-31")).toBe("2027-01-31T23:59:59Z");
    expect(endOfDay("")).toBeNull();
  });
});
