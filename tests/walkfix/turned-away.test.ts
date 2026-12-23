import { describe, expect, it } from "vitest";
import { turnedAwayAt, type AccessRow } from "@/components/access/people-logic";

const row = (over: object) => ({ grants: [], held: false, user: { state: "active", turnedAwayAt: "2026-12-23T04:00:00Z" }, ...over }) as unknown as AccessRow;
const saros = { app: "saros", role: "operator", global: true, state: "live" };

describe("someone who signed in and was turned away", () => {
  it("is said until they hold a Saros role", () => {
    expect(turnedAwayAt(row({}))).toBeTruthy();
    expect(turnedAwayAt(row({ grants: [{ ...saros, state: "pending" }] }))).toBeTruthy();
    expect(turnedAwayAt(row({ grants: [{ ...saros, global: false }] }))).toBeTruthy();
    expect(turnedAwayAt(row({ grants: [saros] }))).toBeNull();
    expect(turnedAwayAt(row({ user: { state: "active" } }))).toBeNull();
    expect(turnedAwayAt(row({ user: { state: "disabled", turnedAwayAt: "2026-12-23T04:00:00Z" } }))).toBeNull();
  });
});
