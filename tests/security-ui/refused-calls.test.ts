import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { RefusedCallsButton, RefusedCallsTable, doorName, refusedCallsOf } from "@/components/security/refused-calls";
import { html, textOf } from "./harness";

const me = vi.hoisted(() => ({ permissions: ["view", "audit.read"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: null, loaded: true, can: (x: string) => me.permissions.includes(x), signOut: async () => {} }),
}));
afterEach(() => void (me.permissions = ["view", "audit.read"]));

const line = { door: "/api/a2a/gateway", address: "10.10.18.5", key_prefix: "afatt_q1w2e3r4", reason: "wrong key", status: 401, times: 1200, first_at: "2026-12-23T01:00:00Z", last_at: "2026-12-23T01:40:00Z" };

describe("refused calls", () => {
  it("shows when, how many, where to, where from, the key's start and why", () => {
    const text = textOf(html(createElement(RefusedCallsTable, { calls: refusedCallsOf({ items: [line, { ...line, key_prefix: "", reason: "no key" }], more: true }) })));
    for (const x of ["1,200", "Agents' models", "10.10.18.5", "afatt_q1w2e3r4…", "Wrong key", "None sent", "The newest 200 lines"]) expect(text.replace(/&#x27;/g, "'")).toContain(x);
  });
  it("says so when nothing was refused, and never reads a broken answer as nothing", () => {
    expect(textOf(html(createElement(RefusedCallsTable, { calls: { items: [], more: false } })))).toContain("No call was refused");
    expect(() => refusedCallsOf({})).toThrow();
  });
  it("is absent for a person without audit.read", () => {
    expect(html(createElement(RefusedCallsButton))).toContain("Refused calls");
    me.permissions = ["view"];
    expect(html(createElement(RefusedCallsButton))).toBe("");
  });
  it("shows a door it does not know by its address", () => expect(doorName("/api/new")).toBe("/api/new"));
});
