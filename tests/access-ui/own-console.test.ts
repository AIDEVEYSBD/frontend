/** A team's own console and the agent that runs its use case: what may be typed, what may be chosen, and what a change would stop. */
import { describe, expect, it } from "vitest";
import { addressProblem, choicesOf, consoleStops, standingOf, workerOf } from "@/lib/own-console";

const row = (o: object) => ({ id: "x", kind: "agent", name: "X", console_url: "", runner: "", retired: null, use_case: null, ...o });
const approved = { id: "u", name: "Case work", state: "approved" };

describe("the address", () => {
  it("takes https alone, and says what is wrong in words", () => {
    for (const ok of ["", "https://desk.example.com", "https://desk.example.com:8443/a?b=1#c", "https://desk.example.com/@me"]) expect(addressProblem(ok, ""), ok).toBeNull();
    for (const bad of ["http://desk.example.com", "javascript:alert(1)", "data:text/html,x", "https:desk.example.com", "ftp://x.example.com"]) expect(addressProblem(bad, ""), bad).toMatch(/https:\/\//);
    expect(addressProblem("desk", "")).toMatch(/whole address/);
    expect(addressProblem("https://me:pw@desk.example.com", "")).toMatch(/user name/);
    expect(addressProblem("https://desk.example.com\\@evil.example.com", "")).not.toBeNull();
  });
  it("lets the one on record stay as it is", () => expect(addressProblem("http://old.example.com", "http://old.example.com")).toBeNull());
  it("stops an address that would stop a working agent's runs", () => {
    expect(consoleStops(workerOf(row({})), "https://a.example.com")).toMatch(/It has none yet/);
    expect(consoleStops(workerOf(row({ use_case: { ...approved, state: "draft" } })), "https://a.example.com")).toMatch(/not approved yet/);
    expect(consoleStops(workerOf(row({ use_case: approved })), "https://a.example.com")).toBeNull();
    expect(consoleStops(workerOf(row({ kind: "declared" })), "https://a.example.com")).toBeNull();
    expect(consoleStops(workerOf(row({ console_url: "https://b.example.com" })), "https://a.example.com")).toBeNull();
  });
  it("does not remove the last thing that makes its runs need approval", () => {
    expect(consoleStops(workerOf(row({ console_url: "https://b.example.com" })), "")).toMatch(/cannot be removed/);
    expect(consoleStops(workerOf(row({ console_url: "https://b.example.com", runner: "a" })), "")).toBeNull();
  });
});

describe("the agent", () => {
  const rows = [row({ id: "desk", kind: "declared", name: "Desk", runner: "a1", console_url: "https://d.example.com" }), row({ id: "a1", name: "One" }), row({ id: "a2", name: "Two" }), row({ id: "a3", name: "Three", use_case: approved }), row({ id: "a4", name: "Four" }), row({ id: "o", kind: "declared", name: "Other", runner: "a4" }), row({ id: "gone", retired: { at: "x" } }), row({ id: "bot", kind: "application" })];
  it("offers live agents, and says why one cannot be chosen", () => {
    const s = standingOf("desk", rows, ["desk"], null)!;
    expect(s.runnerText).toBe("One");
    expect(s.fromDeployment).toBe(true);
    expect(choicesOf(s.me, s.all)).toEqual([{ key: "a1", title: "One" }, { key: "a2", title: "Two" }, { key: "a4", title: "Four", off: "It runs Other already." }, { key: "a3", title: "Three", off: "It has its own use case: Case work." }]);
  });
  it("says who does the work when nobody is named", () => {
    expect(standingOf("o", [row({ id: "o", kind: "declared" })], [], null)!.runnerText).toBe("No agent yet");
    expect(standingOf("x", [row({})], ["x"], null)).toMatchObject({ runnerText: "It runs itself", fromDeployment: false });
    expect(standingOf("missing", rows, [], null)).toBeNull();
  });
});
