import { afterEach, describe, expect, it, vi } from "vitest";

/* W3-approvals-ui-14: /evals reads two addresses on arrival however many agents there are: GET /api/evals (every set with
   its latest score and suite mark, quality/evals.py `set_rows`) and GET /api/agents (retired marks). The per-agent
   GET /api/agents/{id}/eval-sets fan-out it replaced asked once per agent. */

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/evals" }));

// The typed client binds fetch when it is made, so its read is counted here, where it is the one call per load.
const agentsRead = vi.hoisted(() => ({ n: 0 }));
vi.mock("@/lib/api/l2", async (orig) => ({
  ...(await orig<typeof import("@/lib/api/l2")>()),
  listAgents: async () => {
    agentsRead.n += 1;
    return [{ id: "triage" }, { id: "intake" }, { id: "old", retired: { at: "2026-12-01T00:00:00Z", by: "admin", reason: "replaced" } }];
  },
}));

import { readEvalsPage } from "@/components/evals";

afterEach(() => vi.unstubAllGlobals());

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

/** The I2 answers: three agents, one retired; two sets, newest first. */
function serve(evals: Response | null = null) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://console.invalid");
    calls.push(url.pathname + url.search);
    if (url.pathname === "/api/evals") return evals ?? json({ sets: [
      { id: "s-2", agent: "triage", name: "Triage smoke", model: "small", n: 4, labeled: false, latest: null, suite: true, source: "db" },
      { id: "s-1", agent: "intake", name: "Intake", model: "small", n: 2, labeled: false, latest: { passed: 2, total: 2 }, suite: false, source: "db" },
    ], not_built: ["labels"] });
    return json({ error: `unexpected ${url.pathname}` }, 500);
  });
  return calls;
}

describe("/evals first load (W3-approvals-ui-14)", () => {
  it("reads GET /api/evals and GET /api/agents, and no agent's eval-sets", async () => {
    const calls = serve();
    agentsRead.n = 0;
    const read = await readEvalsPage();
    expect(calls.map((c) => c.split("?")[0])).toEqual(["/api/evals"]);
    expect(agentsRead.n).toBe(1);
    expect(read.sets.map((s) => [s.id, s.suite])).toEqual([["s-2", true], ["s-1", false]]);
    expect(Object.keys(read.retired)).toEqual(["old"]);
    expect(read.failures).toEqual([]);
  });

  it("says the benchmarks were not read when GET /api/evals fails, never an empty list as none", async () => {
    serve(json({ error: "the database is not answering" }, 503));
    const read = await readEvalsPage();
    expect(read.sets).toEqual([]);
    expect(read.failures[0].what).toBe("The benchmarks could not be read");
  });
});
