import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WaitingBody } from "@/components/inbox/waiting";
import { rollbackWords } from "@/lib/policy";
import { kindsOf, twoPeopleOf } from "@/lib/use-two-people";
import { settledOutcome } from "@/lib/api/approvals-ui";
import { setBlock, waitingOf } from "@/lib/waiting";

// Deck item 84: loosening waits for a second person, and no screen says it is done meanwhile.
const CHANGE = {
  id: "pc-1", state: "pending", reason: "load test", target: { kind: "limit", id: "lim-1" },
  diff: { changes: [{ field: "amount", label: "limit", from: 100, to: 500 }], summary: ["limit: 100 to 500"] },
};
const WAITS = { said: "Sent for approval: a second person must approve this (limit). Nothing has changed yet.", change: CHANGE, waiting: ["amount"] };

const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
afterEach(() => vi.unstubAllGlobals());

describe("a change that waits for a second person", () => {
  it("is read from the 202, and an applied write is not one", () => {
    expect(waitingOf(WAITS)).toEqual({ id: "pc-1", reason: "load test", rows: [{ label: "limit", from: "100", to: "500" }] });
    expect(waitingOf({ id: "lim-1", amount: 50 })).toBeNull();
    expect(waitingOf(null)).toBeNull();
    // With one person deciding, the change is applied already: that is done, not waiting.
    expect(waitingOf({ ...WAITS, change: { ...CHANGE, state: "applied" } })).toBeNull();
  });

  it("says that nothing has changed, with the difference", () => {
    const out = renderToStaticMarkup(createElement(WaitingBody, { waiting: waitingOf(WAITS)! }));
    expect(out).toContain("Nothing has changed yet: the value in force stays until someone else approves this.");
    expect(out).toContain("100 → 500");
  });

  it("answers an unblock with the change that waits, a block with none, and an answer it cannot read as a failure", async () => {
    answer(202, WAITS);
    expect((await setBlock("agent", "sast", false))?.id).toBe("pc-1");
    answer(200, { agent: { id: "sast", blocked: true } });
    expect(await setBlock("agent", "sast", true, "odd calls")).toBeNull();
    answer(200, {});
    await expect(setBlock("application", "app-1", false)).rejects.toThrow("not known whether its block changed");
  });
});

describe("an approval that could not be applied", () => {
  it("is a failure with its reason, never Approved, on its own and in a batch", () => {
    const failed = { state: "failed", error: "the setting changed after this was proposed" };
    for (const body of [{ result: failed }, failed]) {
      expect(settledOutcome({ ok: true, body })).toMatchObject({ ok: false, conflict: true, message: "Not applied: the setting changed after this was proposed" });
    }
    const applied = { ok: true as const, body: { result: { state: "applied", error: "" } } };
    expect(settledOutcome(applied)).toBe(applied);
  });
});

describe("a rollback says what the service does", () => {
  it("never promises an immediate undo while a second person approves it", () => {
    expect(rollbackWords(true)).toEqual({ what: "Acts at once if it only tightens; otherwise a second person approves it first", confirm: "Roll back" });
    expect(rollbackWords(false).confirm).toBe("Roll back now");
    expect(rollbackWords(null).what).toBe("A second person may have to approve it first");
    // Said before it is pressed: the service refuses the person who attached the agent, or registered the app.
    expect(rollbackWords(true, "attached").what).toBe("Acts at once if it only tightens; otherwise a second person approves it first, and whoever attached the agent can't ask for it");
    expect(rollbackWords(null, "application").what).toBe("A second person may have to approve it first, and whoever registered the app can't ask for it then");
    expect(rollbackWords(false, "attached").what).toBe(rollbackWords(false).what);
  });

  it("asks the setting of the change it is, any of several, and an older service's one switch", () => {
    const set = (over: Record<string, string>) => ({ controls: Object.entries({ two_go_live: "two", two_loosen: "two", two_policy: "two", two_lockdown: "two", two_platform_admin: "two", second_person: "on", ...over }).map(([key, value]) => ({ key, value })) });
    expect(twoPeopleOf(set({}), "policy")).toBe(true);
    expect(twoPeopleOf(set({ two_policy: "one" }), "policy")).toBe(false);
    expect(twoPeopleOf(set({ two_policy: "one" }), "policy", "loosen")).toBe(true);
    expect(twoPeopleOf(set({ second_person: "off" }), "go_live")).toBe(true);
    expect(twoPeopleOf({ controls: [{ key: "second_person", value: "off" }] }, "go_live")).toBe(false);
    expect([kindsOf("release"), kindsOf("limit"), kindsOf("workload_runner"), kindsOf("tool_server")]).toEqual([["lockdown"], ["loosen"], ["policy"], ["policy"]]);
  });

  it("reads the control, and an answer without it as unknown", () => {
    expect(twoPeopleOf({ controls: [{ key: "second_person", value: "on" }] })).toBe(true);
    expect(twoPeopleOf({ controls: [{ key: "second_person", value: "off" }] })).toBe(false);
    expect(twoPeopleOf({ controls: [] })).toBeNull();
    expect(twoPeopleOf(null)).toBeNull();
  });
});

/**
 * Every caller of an address that can answer 202 must read the answer. A new caller that ignores it fails here: a write to
 * one of these addresses has `waits(`, `waitingOf(` or `sentForApprovalOf(` in the same statement or the few lines after it.
 */
describe("no caller of these addresses takes a 202 for done", () => {
  const ROOT = join(__dirname, "..");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !/backend\.d\.ts$/.test(f) ? [p] : [];
    });
  const WRITES = [
    /"(PATCH|PUT|DELETE)",\s*[`"]\/api\/(limits|alerts\/rules|tools\/egress-hosts|tool-budgets)/,
    /"POST",\s*[`"]\/api\/controls\/import"/,
    /"POST",\s*[`"]\/api\/workloads\/[^`"]*\/spending\/restart/,
    /"PUT",\s*EGRESS_HOSTS_PATH/,
    /"POST",\s*[`"]\/api\/alerts\/actions/,
    /sendTo(<unknown>)?\("(alertRulesSave|workloadRulesSave)"/,
    /setAttachedPolicy\(\{[^}]*\bblocked\b/,
    /patchApplication\([^)]*\bblocked\b/,
    /setBlock\("/,
    /"(PATCH)",\s*EDIT_SOURCE\[kind\],\s*resubmitBody/,
    /"(PUT|DELETE)",\s*[`"]\/api\/tool-prices/,
  ];
  // Reads the answer some way of its own, checked by hand: alerts.tsx reads it where the mutation settles.
  const READS = /waits\(|waitingOf\(|sentForApprovalOf\(/;

  it("finds the callers, and each reads the answer", () => {
    const callers: string[] = [];
    const deaf: string[] = [];
    for (const path of [...files(join(ROOT, "components")), ...files(join(ROOT, "lib")), ...files(join(ROOT, "app"))]) {
      const lines = readFileSync(path, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (/^\s*(\*|\/\/|\/\*)/.test(line) || !WRITES.some((w) => w.test(line))) return;
        const at = `${relative(ROOT, path)}:${i + 1}`;
        callers.push(at);
        const near = lines.slice(Math.max(0, i - 1), i + (/alertRulesSave/.test(line) ? 20 : 4)).join("\n");
        if (!READS.test(near)) deaf.push(at);
      });
    }
    // Fewer since the shared budgets went with their writes; the restart of an app's count is the newest.
    expect(callers.length).toBeGreaterThanOrEqual(10);
    expect(deaf).toEqual([]);
  });
});
