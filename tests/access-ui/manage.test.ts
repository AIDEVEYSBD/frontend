import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { changeUser, readEffect, readGrants, readUsers, removeAllAccess, type App, type Grant, type Machine, type Scopes, type User } from "@/lib/api/access-ui";
import { approvers } from "@/components/access/people-logic";
import { addedLine, addressesOf, allRemovedLine, beneath, giveBody, holders, inviteText, newDraft, placeProblems, placesOf, principalOf, stepProblems, typeCode } from "@/components/access/manage/logic";
import { actsText, effectLine } from "@/components/access/manage/parts";
import { whyText } from "@/components/access/manage/why";
import { appsHeldLines, limitProblems, limitText, minutesText, sessionsShown } from "@/components/access/manage/sessions-view";
import { IDLE_HEADER, idleFetch } from "@/lib/idle";
import type { Session } from "@/lib/api/pending";

const NOW = Date.parse("2026-12-23T00:00:00Z");
const grant = (id: string, kind: string, who: string, more: Partial<Grant> = {}) => ({ id, principal: { kind, id: who, label: who }, app: "sast", role: "viewer", scopes: [], global: true, state: "live", ticket: "R", revokedAt: null, expiresAt: null, ...more }) as Grant;

describe("people, groups and machines are never mixed", () => {
  const from = {
    users: [{ id: "u1", name: "Ana", email: "ana@x.com", state: "active" } as User], signedIn: [], reviews: null, machines: [{ id: "m1", kind: "api_key", name: "build bot", ref: "k1", boundApp: null, createdAt: null } as Machine],
    grants: [grant("1", "user", "u1"), grant("2", "group", "g1"), grant("3", "machine", "m1"), grant("4", "machine", "m1", { state: "revoked" }), grant("5", "machine", "m1", { expiresAt: "2026-12-01T00:00:00Z" })],
  };
  it("lists each kind on its own with only the access that runs", () => {
    expect(holders("user", from, NOW).map((h) => h.key)).toEqual(["user:u1"]);
    expect(holders("group", from, NOW).map((h) => h.key)).toEqual(["group:g1"]);
    expect(holders("machine", from, NOW).map((h) => [h.key, h.grants.map((g) => g.id)])).toEqual([["machine:m1", ["3"]]]);
  });
});

describe("adding people by email", () => {
  it("someone who has not arrived is never matched to another person's sign-in by address", () => {
    const other = { sub: "s-old", email: "ana@x.com", name: "Old Ana", team: "Claims", team_from: "set", disabled_at: "2026-01-01T00:00:00Z", last_seen: null, sessions: 0 };
    const users = [{ id: "u9", name: "Ana", email: "ana@x.com", state: "active", invite: { email: "ana@x.com", addedBy: "Admin", addedAt: null, expiresAt: null, expired: false } } as User];
    const [row] = holders("user", { users, signedIn: [other], reviews: null, machines: [], grants: [] }, NOW);
    expect([row.signedIn, row.held]).toEqual([null, false]);
  });
  it("reads what people paste", () => {
    expect(addressesOf("Ana Rao <Ana@X.com>\nbo@x.com; bo@x.com, nope")).toEqual({ people: [{ email: "ana@x.com", name: "Ana Rao" }, { email: "bo@x.com" }], bad: ["nope"] });
  });
  it("says until when an invite runs", () => {
    const i = { email: "a@x.com", addedBy: "Admin", addedAt: null, expiresAt: "2027-01-06T12:00:00Z", expired: false };
    expect(inviteText(i)).toMatch(/^Not signed in yet, expires 6 Jan/);
    expect(inviteText({ ...i, expired: true })).toMatch(/^Not signed in yet, expired 6 Jan/);
  });
  it("says what became of each", () => {
    const d = (result: "added" | "exists" | "refused") => ({ email: "a@x.com", result, why: null, userId: null, name: null, lastSignIn: null, expired: false });
    expect(addedLine([d("added"), d("added"), d("exists"), d("refused")])).toBe("2 added, 1 was on the list already, 1 not added.");
  });
});

describe("giving access", () => {
  const full = { ...newDraft("user", "user:u1", "Ana"), app: "sast", role: "viewer", ticket: "R1" };
  it("has no default place and sends nothing until one is picked", () => {
    expect(full.where).toBeNull();
    expect(giveBody(full)).toBeNull();
    for (const where of [null, []]) expect(stepProblems(2, { ...full, where }, NOW)).toHaveLength(1);
    expect(giveBody({ ...full, where: "everywhere" })).toEqual({ principal: { user: "u1" }, app: "sast", role: "viewer", granted_via: "R1", everywhere: true });
  });
  it("names a key by its own id and a group with its label", () => {
    expect(principalOf({ who: "key:k9", label: "bot" })).toEqual({ key: "k9" });
    expect(principalOf({ who: "group:g1", label: "Analysts" })).toEqual({ group: "g1", label: "Analysts" });
  });
  it("wants dates ahead, and no ticket", () => {
    expect(stepProblems(3, { ...full, ticket: "", ends: "2026-01-01" }, NOW)).toEqual(["The end date must be in the future."]);
  });
});

describe("scopes", () => {
  const scopes = { types: [], values: [{ id: "1", type: "country", value: "DE", label: null, parentId: null, ref: "country:DE" }, { id: "2", type: "country", value: "BE", label: null, parentId: "1", ref: "country:BE" }, { id: "3", type: "country", value: "BB", label: null, parentId: "2", ref: "country:BB" }] } as Scopes;
  it("reads one place per line, with its code and its name", () => {
    expect(placesOf("FR = France\n\nNorth Rhine")).toEqual([{ value: "FR", label: "France" }, { value: "North Rhine", label: "North Rhine" }]);
    expect(typeCode("Business area")).toBe("business_area");
  });
  it("names what stops them", () => {
    expect(placeProblems(placesOf("DE\nFR\nFR\n**"), "country", scopes)).toEqual(["DE exists already.", "FR is on the list twice.", '"**" needs a letter or a digit.']);
    expect([...beneath("1", scopes.values)]).toEqual(["2", "3"]);
  });
});

describe("who gains and who loses", () => {
  const none = { people: 0, groups: 0, machines: 0 };
  it("is one plain line", () => {
    expect(effectLine({ gains: { people: 3, groups: 1, machines: 0 }, loses: { ...none, machines: 1 } })).toBe("3 people, 1 group gain access; 1 machine loses access.");
    expect(effectLine({ gains: none, loses: none })).toBe("Nobody gains or loses access by this.");
    expect(effectLine({ gains: none, loses: none, complete: false })).toBe("Somebody may gain or lose access: this could not be checked in full.");
    expect(effectLine({ gains: { ...none, people: 1 }, loses: none, complete: false })).toBe("1 person gains access. This list is not complete.");
    expect(readEffect({ counts: {}, rows: [], notes: [], complete: false }).complete).toBe(false);
    expect(actsText([{ action: "view", means: "View", where: Array.from({ length: 11 }, (_, i) => `P${i}`) }])).toBe("View at P0, P1, P2, P3, P4, P5, P6, P7, P8, P9 and more places");
    expect(actsText([{ action: "run", means: "Run a scan.", where: ["Germany", "France"] }, { action: "view", means: "View", where: ["Everywhere"] }])).toBe("Run a scan at Germany, France; View everywhere");
  });
});

describe("how long a sign-in lasts", () => {
  const s = { idleLeast: 5, maxLeast: 15, most: 1440 };
  const cap = { idle: 20, max: 480, set: true, by: null, at: null };
  it("is said in hours and minutes, and whether there is an idle time", () => {
    expect([minutesText(45), minutesText(60), minutesText(90), minutesText(1440)]).toEqual(["45 minutes", "1 hour", "1 hour 30 minutes", "24 hours"]);
    expect(limitText({ idle: 60, max: 60 })).toBe("1 hour, no separate idle time");
    expect(limitText(cap)).toBe("8 hours at most, 20 minutes idle");
  });
  it("names what stops the times being saved", () => {
    expect(limitProblems("20", "480", s, null)).toEqual([]);
    expect(limitProblems("", "60", s, null)).toEqual(["Give both times in whole minutes."]);
    expect(limitProblems("4", "14", s, null)).toHaveLength(2);
    expect(limitProblems("30", "20", s, null)).toEqual(["The idle time cannot be longer than the sign-in itself."]);
    expect(limitProblems("30", "480", s, cap)).toEqual(["An app cannot be looser than Saros: 8 hours at most, 20 minutes idle."]);
  });
  it("says which times each kind of app follows, and names what does not hold", () => {
    const [oidc, saml] = appsHeldLines({ oidc: ["longest", "idle"], saml: ["longest"] });
    expect(oidc).toEqual({ held: true, text: "Apps that sign in with OpenID Connect follow both times. Idle counts only for an app that checks with Saros while it is used." });
    expect(saml.held).toBe(false);
    expect(saml.text).toContain("follow the longest time. The idle time does not reach them");
    expect(appsHeldLines({ oidc: [], saml: [] }).every((l) => l.text.includes("do not follow these times"))).toBe(true);
  });

  it("tells the service how long nobody has been there, on its own requests only", async () => {
    const seen: [string, string | null][] = [];
    const f = idleFetch((async (i: RequestInfo | URL, init?: RequestInit) => (seen.push([String(i instanceof Request ? i.url : i), new Headers(init?.headers).get(IDLE_HEADER)]), new Response())) as typeof fetch, () => 95_500, "http://x");
    await f("/api/ui");
    await f("/api/authz/grants", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    await f("/page");
    await f("https://elsewhere.example/api/ui");
    expect(seen.map(([, v]) => v)).toEqual(["95", "95", null, null]);
  });
  it("lists live sessions first, then the latest seen, by kind and words", () => {
    const row = (id: string, kind: string, state: string, at: string) => ({ id, kind, state, started_at: at, last_seen_at: at, principal: { id, name: `Name ${id}` }, client: { name: "Browser", kind: "browser" }, target: { id: "c", name: "Console", kind: "console" }, issued_by: { name: "x" } }) as unknown as Session;
    const all = [row("a", "person", "expired", "2026-12-23T10:00:00Z"), row("b", "person", "active", "2026-12-23T08:00:00Z"), row("c", "agent", "active", "2026-12-23T09:00:00Z")];
    expect(sessionsShown(all, "all", "").map((x) => x.id)).toEqual(["c", "b", "a"]);
    expect(sessionsShown(all, "person", "name b").map((x) => x.id)).toEqual(["b"]);
  });
});

describe("someone who may only read sees no button that changes anything", () => {
  const src = (f: string) => readFileSync(`components/access/manage/${f}.tsx`, "utf8");
  it("the pages offer their changes only with the permission", () => {
    expect(src("people-page")).toContain('{may && view === "people" && <Button');
    expect(src("people-page")).toContain("...(may ? [");
    expect(src("scopes-page")).toContain('action={may && <Button variant="primary"');
    expect(src("drawer")).toContain("{!off && <Button variant={out");
    expect(src("sessions-view")).toContain('right={may && s && <Button');
    for (const f of ["people-page", "scopes-page", "drawer", "sessions-view", "everywhere"]) expect(src(f), f).not.toMatch(/disabled=\{!may/);
  });
});

describe("the new screens keep to the design system's kit", () => {
  const dir = "components/access/manage";
  it.each(readdirSync(dir).filter((f) => f.endsWith(".tsx")))("%s: no older components, raw colours or typed symbols", (f) => {
    const src = readFileSync(`${dir}/${f}`, "utf8");
    expect(src).not.toMatch(/from "(\.\.\/)+(ui|bits|forms|select|overlays|filters|drill)"/);
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/);
    expect(src).not.toMatch(/[\u2190-\u21ff\u2713\u2714\u2717\u26a0\u2605]/);
  });
});

describe("long lists are read whole", () => {
  afterEach(() => vi.unstubAllGlobals());
  /** A service that serves `all` in pages of `size`, as authz does. */
  const serve = (key: string, all: unknown[], size: number, fail = -1) => {
    const asked: number[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const from = Number(new URL(url, "http://x").searchParams.get("offset") ?? 0);
      asked.push(from);
      return from === fail ? new Response(JSON.stringify({ error: "down" }), { status: 500, headers: { "content-type": "application/json" } }) : new Response(JSON.stringify({ [key]: all.slice(from, from + size), total: all.length }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    return asked;
  };
  const grants = Array.from({ length: 2300 }, (_, i) => ({ id: `g${i}`, principal: { kind: "user", id: "u", label: "U" }, app: "saros", role: "auditor", scopes: [], global: true, state: "live" }));
  it("grants past the first thousand", async () => {
    const asked = serve("grants", grants, 1000);
    const r = await readGrants({ state: "live" });
    expect(r.state === "ok" && r.data.length).toBe(2300);
    expect(asked).toEqual([0, 1000, 2000]);
  });
  it("people past the first five hundred, and only as many as asked for", async () => {
    const users = Array.from({ length: 501 }, (_, i) => ({ id: `u${i}`, name: "N", state: "active" }));
    serve("users", users, 500);
    const r = await readUsers();
    expect(r.state === "ok" && r.data.length).toBe(501);
    const asked = serve("users", users, 500);
    await readUsers({ limit: 500 });
    expect(asked).toEqual([0]);
  });
  it("a page that fails fails the read; it is never shown short", async () => {
    serve("grants", grants, 1000, 1000);
    expect((await readGrants()).state).toBe("error");
  });
});

describe("who can approve", () => {
  const saros = [{ name: "saros", roles: [{ name: "platform_admin", actions: ["iam", "approve", "view"] }, { name: "governance_admin", actions: ["iam", "approve"] }, { name: "auditor", actions: ["view"] }] }] as unknown as App[];
  const admin = (id: string, role = "platform_admin", kind = "user") => ({ ...grant(`${id}-${role}`, kind as "user", id), app: "saros", role });
  it("leaves out the asker and the person the access is for", () => {
    expect(approvers(saros, [admin("ana"), admin("bo"), admin("cy")], { userId: "ana" }, "bo")).toEqual(["cy"]);
  });
  it("names nobody who cannot open a request, and no machine", () => {
    const gov = admin("gov", "governance_admin");
    expect(approvers(saros, [admin("ana"), gov, admin("key", "platform_admin", "machine")], {}, null, "any")).toEqual(["ana"]);
    expect(approvers(saros, [gov, admin("gov", "auditor")], {}, null, "any")).toEqual(["gov"]);
    expect(approvers(saros, [admin("ana"), gov, admin("gov", "auditor")], {})).toEqual(["ana"]); // only a platform admin makes another
  });
  it("a link that waits for a second admin is not called done", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "u1", name: "A", state: "active", pending: [{ op: "link", request_id: "r1" }] }), { status: 200, headers: { "content-type": "application/json" } })));
    const r = await changeUser("u1", { entra_oid: "x" });
    vi.unstubAllGlobals();
    expect(r.state === "ok" && r.data.waiting).toBe(true);
  });
});

describe("why someone can or cannot", () => {
  const apps = [{ name: "sast", label: "Code scanning", roles: [{ name: "viewer", actions: ["view"] }] }] as unknown as App[];
  const ana = { kind: "user" as const, name: "Ana" };
  const say = (e: object, action = "view", placed = false) => whyText(ana, "sast", action, { allowed: false, reason: null, grants: [], because: [], holds: [], blocked: null, beside: [], ...e } as never, apps, placed);
  it("says each case in words", () => {
    expect(say({ allowed: true, because: [grant("1", "user", "ana")] })).toBe("Yes, because of this access:");
    expect(say({ allowed: true })).toBe("Yes. Ana was made with this permission.");
    expect(say({ blocked: "this user is disabled" })).toMatch(/^No\. Ana is disabled/);
    expect(say({ blocked: "this user is held out by an administrator" })).toMatch(/kept out/);
    expect(say({ holds: [grant("1", "user", "ana")] })).toMatch(/^Not everywhere/);
    expect(say({ holds: [grant("1", "user", "ana")] }, "view", true)).toMatch(/other places/);
    expect(say({ holds: [grant("1", "user", "ana")] }, "close")).toBe("No. They have access to Code scanning, but no role that includes this:");
    expect(whyText({ kind: "machine", name: "ci" }, "saros", "identity", { allowed: false, reason: "a key is never let in for 'identity', whatever its role holds", holds: [grant("1", "machine", "ci")] } as never, apps)).toBe("No. It is never let in for this, whatever its role includes.");
    expect(say({})).toBe("No. They have no access to Code scanning.");
  });
});

describe("removing everything", () => {
  it("never says nothing is left while something stays", () => {
    expect(allRemovedLine("Ana", { removed: 2, stays: [] })).toBe("Ana has no access left.");
    expect(allRemovedLine("Ana", { removed: 1, stays: ["Auditor stays: it comes from Google Cloud IAM, and is removed there."] })).toBe("1 piece of access removed from Ana. Auditor stays: it comes from Google Cloud IAM, and is removed there.");
  });
  it("asks about the person by kind and id, and sends the reason only when there is one", async () => {
    const asked = vi.fn(async (..._: unknown[]) => new Response(JSON.stringify({ removed: 3, stays: ["x"] }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", asked);
    const r = await removeAllAccess("user:u1");
    vi.unstubAllGlobals();
    expect(r.state === "ok" && r.data).toEqual({ removed: 3, stays: ["x"] });
    expect(String(asked.mock.calls[0][0])).toContain("/api/authz/principals/user%3Au1/remove-access");
    expect((asked.mock.calls[0][1] as RequestInit).body).toBe("{}");
  });
});
