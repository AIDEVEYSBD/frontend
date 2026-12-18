import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { agentCardHref, agentTarget, landingOf, recordHref } from "@/lib/agent-link";
import { registerIdsOf } from "@/lib/use-agent-links";

/**
 * Row 6: every "open this agent" link opens the agent's record on Apps and agents when the workload register holds it,
 * and is plain text otherwise. The id is resolved in one place (lib/agent-link.ts); a failed register read is said as
 * the failure, never as "no such workload".
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("where an agent link leads", () => {
  const reg = registerIdsOf({ workloads: [{ id: "sast", kind: "agent" }, { id: "app 1", kind: "application" }, { id: "threat-hunt", kind: "declared" }] });

  it("a register hit opens that workload's record", () => {
    expect(agentTarget("sast", reg)).toEqual({ href: "/workloads/sast", why: "" });
    expect(agentTarget("app 1", reg)).toEqual({ href: "/workloads/app%201", why: "" });
    expect(recordHref("a/b")).toBe("/workloads/a%2Fb");
  });

  it("a miss, an empty register or no id is no link, with the reason", () => {
    expect(agentTarget("native-triage", reg)).toEqual({ href: null, why: "native-triage is not a live workload on the register, so it has no record to open." });
    const scoped = registerIdsOf({ workloads: [{ id: "sast" }], scoped: true });
    expect(agentTarget("hidden-one", scoped)).toEqual({ href: null, why: "hidden-one is not among the workloads on the register you may see." });
    expect(agentTarget("sast", scoped).href).toBe("/workloads/sast");
    expect(agentTarget("sast", registerIdsOf({ workloads: [] })).href).toBeNull();
    expect(agentTarget("sast", registerIdsOf({})).href).toBeNull();
    expect(agentTarget("", reg)).toEqual({ href: null, why: "No agent is named." });
  });

  it("a failed register read is no link and says the failure; a read in flight says it is reading", () => {
    expect(agentTarget("sast", { ids: null, error: "403 Forbidden: needs view" })).toEqual({ href: null, why: "The workload register could not be read: 403 Forbidden: needs view" });
    expect(agentTarget("sast", { ids: null, error: "" })).toEqual({ href: null, why: "Reading the workload register…" });
  });

  it("the in-chat card key is the one place /agent?id= is written", () => {
    expect(agentCardHref("a b")).toBe("/agent?id=a%20b");
  });
});

describe("what a page opened by an id shows", () => {
  it("the record when it is found, even if another read failed", () => {
    expect(landingOf({ answered: true, error: "", found: true })).toBe("found");
    expect(landingOf({ answered: true, error: "the register is down", found: true })).toBe("found");
  });
  it("'no such' only when the read answered and holds no such id", () => {
    expect(landingOf({ answered: true, error: "", found: false })).toBe("missing");
    expect(landingOf({ answered: false, error: "", found: false })).toBe("reading");
  });
  it("the failure, never 'no such', when the read failed", () => {
    expect(landingOf({ answered: false, error: "503 Service Unavailable", found: false })).toBe("failed");
    expect(landingOf({ answered: true, error: "the register is down", found: false })).toBe("failed");
  });
});

describe("no raw agent address outside the helper", () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = path.join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
    });
  it("no component, page or library line writes /agent?id= or /lifecycle?agent= (comments aside)", () => {
    const hits: string[] = [];
    for (const f of ["components", "app", "lib"].flatMap((d) => walk(path.join(ROOT, d)))) {
      const rel = path.relative(ROOT, f);
      if (rel === path.join("lib", "agent-link.ts")) continue;
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          const code = line.trim();
          if (code.startsWith("*") || code.startsWith("//") || code.startsWith("/*")) return;
          if (/\/agent\?id=|\/lifecycle\?agent=/.test(code)) hits.push(`${rel}:${i + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });
  it("the old helper is gone: nothing calls agentHref()", () => {
    const callers = ["components", "app", "lib"].flatMap((d) => walk(path.join(ROOT, d))).filter((f) => /\bagentHref\(/.test(readFileSync(f, "utf8")));
    expect(callers.map((f) => path.relative(ROOT, f))).toEqual([]);
  });
});
