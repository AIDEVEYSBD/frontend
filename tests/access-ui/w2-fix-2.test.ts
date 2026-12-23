import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { keepsLastGood, nextShown, type Shown } from "@/components/access/parts";
import { readAgent, readAgents, explain, type Read } from "@/lib/api/access-ui";
import { AgentPick, AgentsNote } from "@/components/access/agent-pick";
import { agentBlockers, gateToAnswer } from "@/components/runs";
import { gateOf } from "@/lib/api/l5";
import { explainQuery } from "@/components/access/decisions";

/*
 * Fix round 2 (reports/w2-access-ui-verify-2.md). Hooks do not run in this node environment, so each hook's decision is
 * a pure function tested here, and the wiring is pinned over the source; the browser half is the journey's
 * `v2-reload-failure-shows` check (tests/access-ui/editor_journey.py).
 */

const root = path.join(__dirname, "..", "..");
const src = (p: string) => readFileSync(path.join(root, p), "utf8");
const text = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** The Saros router's own answer for an address it does not serve (agentfactory/api/app.py). */
const noAddress = (p: string) => json(404, { error: `this service has no address GET ${p}` });

describe("V2-01 (D-A): a failed reload after a write shows the failure; only a failed poll tick keeps the list", () => {
  const ok: Read<string[]> = { state: "ok", data: ["grant g1 live"] };
  const failed: Read<string[]> = { state: "error", status: 502, message: "The service did not answer (502)." };
  const prev: Shown<string[]> = { read: ok, at: "2026-12-10T10:00:00.000Z", stale: null };
  const deps = ["live"];

  it("keepsLastGood: only a poll tick of the same list keeps the last good answer", () => {
    expect(keepsLastGood("poll", ["live"], deps)).toBe(true);
    expect(keepsLastGood("reload", ["live"], deps)).toBe(false);
    expect(keepsLastGood(null, ["live"], deps)).toBe(false);
    expect(keepsLastGood("poll", ["all"], deps)).toBe(false);
    expect(keepsLastGood("poll", null, deps)).toBe(false);
  });

  it("revoke, then the reload answers 502: the failure replaces the pre-write list (the grant no longer reads live)", () => {
    const after = nextShown(prev, failed, keepsLastGood("reload", ["live"], deps), Date.now());
    expect(after.read).toEqual(failed);
    expect(after.stale).toBeNull();
  });

  it("a failed poll tick keeps the list and marks it stale", () => {
    const after = nextShown(prev, failed, keepsLastGood("poll", ["live"], deps), Date.now());
    expect(after.read).toEqual(ok);
    expect(after.stale?.failed).toEqual(failed);
  });

  it("useRead marks reload() as an explicit reload, a poll tick as a poll, and decides with keepsLastGood", () => {
    const parts = src("components/access/parts.tsx");
    const hook = parts.slice(parts.indexOf("export function useRead"), parts.indexOf("export function StaleLine"));
    expect(hook).toMatch(/const sameList = keepsLastGood\(cause\.current, lastDeps\.current, deps\);/);
    expect(hook).toMatch(/cause\.current = "reload";\s*setTick/);
    expect(hook).toMatch(/if \(cause\.current !== "reload"\) cause\.current = "poll";/);
  });

  /** Every useRead caller under the access pages, by file. */
  const callers = (() => {
    const out: { file: string; call: string }[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(path.join(root, dir))) {
        const rel = path.join(dir, name);
        if (statSync(path.join(root, rel)).isDirectory()) walk(rel);
        else if (rel.endsWith(".tsx")) {
          const text = src(rel);
          for (const m of text.matchAll(/useRead(?:<[^>]*>)?\(([\s\S]*?)\);/g)) if (!m[0].startsWith("useRead<T>")) out.push({ file: rel, call: m[0] });
        }
      }
    };
    walk("components/access");
    return out.filter((c) => !c.file.endsWith("parts.tsx") || !c.call.includes("read: () => Promise"));
  })();

  it("the pages the verifier named (grants, users, apps, scopes, machines, fields, data editor) do not poll, so every failed read of theirs shows", () => {
    const named = ["grants.tsx", "roles-page.tsx", "editor/fields.tsx", "editor/data-editor.tsx"];
    for (const n of named) {
      const mine = callers.filter((c) => c.file.endsWith(n));
      expect(mine.length, n).toBeGreaterThan(0);
      for (const c of mine) expect(c.call, `${n}: ${c.call}`).not.toMatch(/pollMs/);
    }
  });

  it("every polled useRead caller draws the stale line", () => {
    const polled = callers.filter((c) => /pollMs/.test(c.call));
    // The reviews list (the one polled useRead caller) became a filter of Users and access; none is left.
    expect(polled.map((c) => c.file)).toEqual([]);
    for (const c of polled) expect(src(c.file)).toMatch(/<StaleLine stale=\{stale\} \/>/);
    expect(src("components/access/decisions.tsx")).toMatch(/<StaleLine stale=\{shown\.stale\} \/>/);
  });
});

describe("V2-02 (D-B) / W-access-ui-47: every caller of GET /api/agents and /api/agents/{id} says not available on the router's 404", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("readAgents: the router's 404 is not available; a served list reads; a fault is an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => noAddress("/api/agents")));
    const na = await readAgents();
    expect(na).toEqual({ state: "unavailable", method: "GET", path: "/api/agents", status: 404 });
    expect(text(createElement(AgentsNote, { read: na }))).toBe("Not available on this service yet: GET /api/agents answered 404.");
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { agents: [{ id: "triage", name: "Triage" }] })));
    expect(await readAgents()).toMatchObject({ state: "ok", data: [{ id: "triage" }] });
    vi.stubGlobal("fetch", vi.fn(async () => json(500, { error: "the registry did not answer" })));
    const bad = await readAgents();
    expect(bad).toMatchObject({ state: "error", status: 500 });
    expect(text(createElement(AgentsNote, { read: bad }))).toMatch(/^the agents could not be read: the registry did not answer/);
  });

  it("the agent pick (evidence, ledger, frameworks) reads through readAgents, retries a failure, and is off when not available", () => {
    const pick = src("components/access/agent-pick.tsx");
    expect(pick).toContain("readAgents()");
    expect(pick).toContain('if (r.state === "error") asked.current = false;');
    expect(pick).toContain('disabled={read?.state === "unavailable" && !options.length}'); // external agents are read from another door
    expect(pick).not.toContain("listAgents");
    // Before any read it draws the pick and no line.
    expect(text(createElement(AgentPick, { value: "", onChange: () => {}, all: "All agents" }))).not.toMatch(/could not|Not available/);
  });

  it("BOM and attestations read their agent lists through readAgents and say not available (no red failure)", () => {
    for (const f of ["components/bom.tsx", "components/attestations.tsx"]) {
      const s = src(f);
      expect(s, f).toContain("readAgents().then((r) => !stop && setAgentsRead(r))");
      expect(s, f).not.toMatch(/listAgents\(/);
    }
    // W3-access-ui-21: the BOM's pick is now the register's; on the router's 404 it says not available, no red failure.
    expect(src("components/bom.tsx")).toContain('if (read?.state === "unavailable") return <ReadNote read={read} />;');
    expect(src("components/attestations.tsx")).toContain("<AgentsNote read={agentsRead} />");
  });

  it("the run launcher (/runs?agent=) reads GET /api/agents/{agent} through readAgent: not available keeps Run off saying so", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => noAddress("/api/agents/triage")));
    const na = await readAgent("triage");
    expect(na).toEqual({ state: "unavailable", method: "GET", path: "/api/agents/{agent}", status: 404 });
    expect(agentBlockers(na)).toEqual([{ part: "agent", why: "Not available on this service yet: GET /api/agents/{agent} answered 404." }]);
    vi.stubGlobal("fetch", vi.fn(async () => json(404, { error: "there is no agent 'gone'" })));
    expect(agentBlockers(await readAgent("gone"))).toEqual([{ part: "agent", why: expect.stringContaining("there is no agent 'gone'") }]);
    expect(src("components/runs.tsx")).not.toMatch(/getJson<[^>]*>\(`\/api\/agents\//);
  });

  it("no access-ui file calls GET /api/agents or /api/agents/{id} except through readAgents / readAgent", () => {
    const files = ["components/access/agent-pick.tsx", "components/bom.tsx", "components/attestations.tsx", "components/runs.tsx", "components/evidence.tsx", "components/chain.tsx", "components/frameworks.tsx"];
    for (const f of files) expect(src(f), f).not.toMatch(/listAgents\(|getJson[^;]*\/api\/agents\/\$\{encodeURIComponent\(agentId\)\}`/);
  });
});

describe("W-access-ui-74 / 37: Explain asks the door as authz serves it (GET /api/authz/explain?principal=user:<id>&app&action&scope|resource)", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("the question carries principal, app, action and scope (or resource); empty optional fields are left out", async () => {
    expect(explainQuery({ principal: " user:u1 ", app: "sast", action: "triage", scope: "country:DE", resource: "" })).toEqual({ principal: "user:u1", app: "sast", action: "triage", scope: "country:DE", resource: undefined });
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: RequestInfo | URL) => {
      seen.push(String(u));
      return json(200, { allowed: true, reason: "granted by triager (country:DE, region:EU)", grants: ["g-1"], logged: false });
    }));
    const r = await explain(explainQuery({ principal: "user:u1", app: "sast", action: "triage", scope: "", resource: "workload:w1" }));
    expect(r).toMatchObject({ state: "ok", data: { allowed: true, reason: "granted by triager (country:DE, region:EU)", grants: ["g-1"], because: [], holds: [], blocked: null } });
    const url = new URL(seen[0], "http://x");
    expect(url.pathname).toBe("/api/authz/explain");
    expect(Object.fromEntries(url.searchParams)).toEqual({ principal: "user:u1", app: "sast", action: "triage", resource: "workload:w1" });
  });
});

describe("V2-03 (D-C): a withheld inbox row (engine's withheld_gate) is never handed to the answer dialog", () => {
  const GATE = JSON.parse(readFileSync(path.join(root, "tests/access-ui/fixtures/withheld-gate.json"), "utf8")) as { full: unknown; withheld: unknown };
  const suspension = { raw: { node: "review", approvers: ["platform_admin"] }, node: "review", approvers: ["platform_admin"], prompt: "" };

  it("guard: the shell's decoder gives the withheld asks as \"\" with its reason in `withheld` (I3), and keeps the evidence marker", () => {
    const row = gateOf(GATE.withheld);
    expect(row.asks).toBe("");
    expect(row.withheld).toBe("needs replay.read");
    expect(row.evidence.decided).toEqual({ withheld: "needs replay.read" });
  });

  it("the banner builds the gate from the stripped suspension instead: no marker and no \"[object Object]\" reach the dialog", () => {
    const g = gateToAnswer(gateOf(GATE.withheld), "run-g1", "scan-agent", suspension);
    expect(JSON.stringify(g)).not.toMatch(/\[object Object\]|needs replay\.read/);
    expect(g).toMatchObject({ run: "run-g1", agent: "scan-agent", node: "review", approvers: ["platform_admin"] });
  });

  it("a whole inbox row is used as it is; no row falls back to the suspension", () => {
    const whole = gateOf(GATE.full);
    expect(gateToAnswer(whole, "run-g1", "scan-agent", suspension)).toBe(whole);
    expect(gateToAnswer(null, "run-g1", "scan-agent", suspension)).toMatchObject({ run: "run-g1", node: "review" });
  });
});
