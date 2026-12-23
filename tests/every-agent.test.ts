import { afterEach, describe, expect, it, vi } from "vitest";
import { readEveryAgent } from "@/lib/api/all-agents";

/* The agent filters offer attached agents beside those built in Saros: the evidence, ledger, framework and deliverable pages take either id. */

const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const serve = (register: Response, built: Response) =>
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => (String(input instanceof Request ? input.url : input).includes("/api/workloads/register") ? register : built));
afterEach(() => vi.unstubAllGlobals());

const WORKLOADS = { workloads: [{ id: "scan", kind: "agent", name: "Scanner", state: "approved" }, { id: "app-1", kind: "application", name: "Chat", state: "approved" }] };

describe("every agent to filter by", () => {
  it("lists attached agents and built ones, by name, and no application", async () => {
    serve(json(200, WORKLOADS), json(200, { agents: [{ id: "triage", name: "Triage" }, { id: "scan", name: "old" }] }));
    expect(await readEveryAgent()).toEqual({ agents: [{ id: "scan", name: "Scanner" }, { id: "triage", name: "Triage" }], failed: null });
  });
  it("still lists attached agents where built agents are not served", async () => {
    serve(json(200, WORKLOADS), json(404, { detail: "Not Found" }));
    const r = await readEveryAgent();
    expect(r.agents.map((a) => a.id)).toEqual(["scan"]);
    expect(r.failed).toBeNull();
  });
  it("says so when one of the two could not be read", async () => {
    serve(json(500, { error: "down" }), json(200, { agents: [{ id: "triage", name: "Triage" }] }));
    const r = await readEveryAgent();
    expect(r.agents.map((a) => a.id)).toEqual(["triage"]);
    expect(r.failed).toMatchObject({ state: "error", status: 500 });
  });
});
