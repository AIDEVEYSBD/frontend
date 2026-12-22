import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { changeUser, readGrants, readUsers, type App, type Grant, type Machine, type Scopes, type User } from "@/lib/api/access-ui";
import { approvers } from "@/components/access/people-logic";
import { addedLine, addressesOf, beneath, giveBody, holders, newDraft, placeProblems, placesOf, principalOf, stepProblems, typeCode } from "@/components/access/manage/logic";
import { actsText, effectLine } from "@/components/access/manage/parts";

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
  it("reads what people paste", () => {
    expect(addressesOf("Ana Rao <Ana@X.com>\nbo@x.com; bo@x.com, nope")).toEqual({ people: [{ email: "ana@x.com", name: "Ana Rao" }, { email: "bo@x.com" }], bad: ["nope"] });
  });
  it("says what became of each", () => {
    const d = (result: "added" | "exists" | "refused") => ({ email: "a@x.com", result, why: null, userId: null, name: null, lastSignIn: null });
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
  it("wants dates ahead and a ticket", () => {
    expect(stepProblems(3, { ...full, ticket: "", ends: "2026-01-01" }, NOW)).toEqual(["The end date must be in the future.", "Give the ticket that asked for this access."]);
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
    expect(actsText([{ action: "run", means: "Run a scan.", where: ["Germany", "France"] }, { action: "view", means: "View", where: ["Everywhere"] }])).toBe("Run a scan at Germany, France; View everywhere");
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
  const saros = [{ name: "saros", roles: [{ name: "platform_admin", actions: ["iam"] }] }] as unknown as App[];
  const admin = (id: string) => ({ ...grant(id, "user", id), app: "saros", role: "platform_admin" });
  it("leaves out the asker and the person the access is for", () => {
    expect(approvers(saros, [admin("ana"), admin("bo"), admin("cy")], { userId: "ana" }, "bo")).toEqual(["cy"]);
  });
  it("a link that waits for a second admin is not called done", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "u1", name: "A", state: "active", pending: [{ op: "link", request_id: "r1" }] }), { status: 200, headers: { "content-type": "application/json" } })));
    const r = await changeUser("u1", { entra_oid: "x" });
    vi.unstubAllGlobals();
    expect(r.state === "ok" && r.data.waiting).toBe(true);
  });
});
