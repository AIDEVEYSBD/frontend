import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { activityLine, activityOf, eventKind, eventText, namesPerson, type Named, type TrailEvent } from "@/components/access/people-logic";

/**
 * Row 39 of the old-vs-new review: a person's Activity, the newest audit events (GET /api/iam/users `events`) that name
 * them. A failed read shows as a failure; "none" only after a read that answered.
 */
const ANA: Named = { subs: ["accounts.google.com:111"], email: "ana@example.com", userId: "u-ana" };
const ev = (id: number, over: Partial<TrailEvent>): TrailEvent => ({ id, at: "2026-12-18T05:00:00Z", kind: "action", sub: null, email: null, detail: {}, ...over });

const SIGNED_IN = ev(1, { kind: "sign_in", sub: "accounts.google.com:111", email: "ana@example.com", detail: { action: "first sign-in" } });
const HELD = ev(2, { kind: "disabled", sub: "accounts.google.com:111", email: "Ana@Example.com", detail: { action: "access held", actor: "boss@example.com" } });
const GRANTED = ev(3, { sub: "boss", email: "boss@example.com", detail: { action: "grant made", actor: "boss@example.com", after: { principal: { user: "u-ana" } } } });
const REVOKED = ev(4, { sub: "boss", detail: { action: "grant revoked", principal: { user: "u-ana" } } });
const SEEDED = ev(5, { sub: "gcp-iam", detail: { action: "grant made", user_id: "u-ana", actor: "gcp-iam" } });
const OTHER = ev(6, { sub: "bob", email: "bob@example.com", detail: { action: "grant made", actor: "bob@example.com", after: { principal: { user: "u-bob" } } } });

describe("namesPerson", () => {
  it("finds what they did and what was done to them", () => {
    for (const e of [SIGNED_IN, HELD, GRANTED, REVOKED, SEEDED]) expect(namesPerson(e, ANA), String(e.id)).toBe(true);
    expect(namesPerson(OTHER, ANA)).toBe(false);
  });
  it("finds a change that names only one of their grants", () => {
    const reviewed = ev(10, { sub: "boss", detail: { action: "grant reviewed", grant: "g-ana-1", actor: "boss@example.com" } });
    expect(namesPerson(reviewed, { ...ANA, grantIds: ["g-ana-1"] })).toBe(true);
    expect(namesPerson(reviewed, ANA)).toBe(false);
    expect(namesPerson(reviewed, { ...ANA, grantIds: ["g-other"] })).toBe(false);
  });
  it("matches an actor named in the detail by address, any case", () => {
    expect(namesPerson(ev(7, { detail: { actor: "ANA@example.com" } }), ANA)).toBe(true);
  });
  it("names nobody from empty values", () => {
    expect(namesPerson(ev(8, { sub: "", email: "" }), { subs: [], email: null, userId: null })).toBe(false);
  });
});

describe("activityOf", () => {
  it("is reading until the read answers", () => {
    expect(activityOf(null, ANA)).toEqual({ state: "reading" });
  });
  it("lists the events that name them among the newest", () => {
    const a = activityOf({ answer: { users: [], events: [SIGNED_IN, OTHER, GRANTED] } }, ANA);
    expect(a).toEqual({ state: "ok", total: 3, mine: [SIGNED_IN, GRANTED] });
    if (a.state === "ok") expect(activityLine(a)).toBe("2 of the latest 3 audit events name them.");
  });
  it("says none only after a read that answered", () => {
    const none = activityOf({ answer: { events: [OTHER] } }, ANA);
    if (none.state !== "ok") throw new Error("expected ok");
    expect(activityLine(none)).toBe("None of the latest 1 audit events names them.");
    const empty = activityOf({ answer: { events: [] } }, ANA);
    if (empty.state !== "ok") throw new Error("expected ok");
    expect(activityLine(empty)).toBe("The audit trail holds no events yet.");
  });
  it("a failed read, an unreachable store or an answer without events is a failure, never none", () => {
    expect(activityOf({ error: "forbidden (403)" }, ANA)).toEqual({ state: "error", text: "The audit trail could not be read: forbidden (403)" });
    expect(activityOf({ answer: { store: "db unreachable", events: [] } }, ANA).state).toBe("error");
    expect(activityOf({ answer: { users: [] } }, ANA).state).toBe("error");
    expect(activityOf({ answer: null }, ANA).state).toBe("error");
  });
});

describe("event words", () => {
  it("says the action and who acted", () => {
    expect(eventText(GRANTED)).toBe("Grant made, by boss@example.com");
    expect(eventText({ ...GRANTED, detail: { ...(GRANTED.detail as object), actor: "env-seed" } })).toBe("Grant made, by the role map");
    expect(eventText(ev(9, { kind: "sign_in", detail: {} }))).toBe("Signed in");
    expect(eventKind("disabled")).toEqual({ word: "Held out", tone: "err" });
    expect(eventKind("sign_in").tone).toBe("ok");
  });
});

describe("the person modal has an Activity section with its own read", () => {
  const src = readFileSync(join(__dirname, "..", "..", "components/access/person-modal.tsx"), "utf8");
  it("reads the users door and derives the state with activityOf", () => {
    expect(src).toContain("<h3 className=\"m-0 text-[13px] font-semibold\">Activity</h3>");
    expect(src).toMatch(/readSignInRegister\(\)\.then\(/);
    expect(src).toMatch(/activityOf\(read, person\)/);
  });
});
