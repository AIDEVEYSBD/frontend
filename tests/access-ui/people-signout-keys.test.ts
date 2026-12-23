import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { keysAfterSignOut, keyText, signOutLine, withRevoked } from "@/components/access/people-logic";

/**
 * Row 38 of the old-vs-new review: signing a person out can also revoke their API keys (`?revoke_keys=true`), and the keys
 * that still work afterwards come from the answer (`live_keys`), never assumed to be none.
 */
const KEY = { id: "k1", name: "build bot", prefix: "sk_ab12", agent: null };
const BOUND = { id: "k2", name: "triage", prefix: "sk_cd34", agent: "triage-agent" };

describe("keysAfterSignOut: the answer's keys", () => {
  it("reads the keys revoked and the keys that still work", () => {
    const keys = keysAfterSignOut({ signedOut: 1, user: {}, live_keys: [BOUND], revoked_keys: [KEY] });
    expect(keys.revoked).toEqual([KEY]);
    expect(keys.stillWork).toEqual([{ ...BOUND }]);
  });
  it("empty lists are none", () => {
    expect(keysAfterSignOut({ live_keys: [], revoked_keys: [] })).toEqual({ revoked: [], stillWork: [] });
  });
  it("a missing or malformed list is unknown (null), never none", () => {
    expect(keysAfterSignOut({ signedOut: 1 })).toEqual({ revoked: null, stillWork: null });
    expect(keysAfterSignOut(null)).toEqual({ revoked: null, stillWork: null });
    expect(keysAfterSignOut({ live_keys: "none", revoked_keys: {} })).toEqual({ revoked: null, stillWork: null });
    expect(keysAfterSignOut({ live_keys: [{ name: "no id" }] }).stillWork).toBeNull();
  });
  it("names a key by its name and prefix", () => {
    expect(keyText(KEY)).toBe("build bot (sk_ab12…)");
    expect(keyText({ ...KEY, prefix: "" })).toBe("build bot");
  });
});

describe("signOutLine", () => {
  it("says what was revoked and what still works", () => {
    expect(signOutLine("Ana", true, { revoked: [KEY], stillWork: [] })).toBe(
      "Ana is signed out everywhere and held out until let back in. Revoked: build bot (sk_ab12…). No API key of theirs still works.",
    );
    expect(signOutLine("Ana", false, { revoked: [], stillWork: [KEY, BOUND] })).toBe("Ana is signed out everywhere and held out until let back in. 2 API keys of theirs still work.");
    expect(signOutLine("Ana", false, { revoked: [], stillWork: [KEY] })).toContain("One API key of theirs still works.");
  });
  it("says it is not known when the answer did not list the keys", () => {
    const line = signOutLine("Ana", true, { revoked: null, stillWork: null });
    expect(line).toContain("Which keys were revoked is not known");
    expect(line).toContain("Which of their API keys still work is not known");
    expect(line).not.toContain("No API key");
  });
});

describe("withRevoked: keys revoked one by one after the sign-out", () => {
  it("moves them from still working to revoked, so the closing line counts them", () => {
    const after = withRevoked({ revoked: [], stillWork: [KEY, BOUND] }, ["k1"]);
    expect(after).toEqual({ revoked: [KEY], stillWork: [BOUND] });
    expect(signOutLine("Ana", false, after)).toBe("Ana is signed out everywhere and held out until let back in. Revoked: build bot (sk_ab12…). One API key of theirs still works.");
    expect(signOutLine("Ana", false, withRevoked({ revoked: [], stillWork: [KEY] }, ["k1"]))).toContain("No API key of theirs still works.");
  });
  it("changes nothing when none was revoked, or the list was unknown", () => {
    const keys = { revoked: [], stillWork: [KEY] };
    expect(withRevoked(keys, [])).toBe(keys);
    const unknown = { revoked: null, stillWork: null };
    expect(withRevoked(unknown, ["k1"])).toBe(unknown);
  });
});

describe("disabling a person can revoke the API keys they made", () => {
  const src = readFileSync(join(__dirname, "..", "..", "components/access/manage/drawer.tsx"), "utf8");
  it("asks for the keys only when ticked, and never says they are gone unless the answer lists none left", () => {
    expect(src).toContain("if (r.state !== \"ok\" || !sub || !keys) return r;");
    expect(src).toContain("keysAfterSignOut(await signOutUser(sub, true))");
    expect(src).toContain("if (left.stillWork?.length === 0) return r;");
    expect(src).toContain("Any API key they made keeps working until it is revoked.");
  });
});
