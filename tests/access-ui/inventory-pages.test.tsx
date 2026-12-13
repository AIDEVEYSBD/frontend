import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ownedSources, ROOT } from "./owned";

/**
 * W3-access-ui-21 and W3-access-ui-V1-05: the bill of materials over the register, connected sources and the dependency map, over
 * workloads' own answers recorded by fixtures/record_inventory_answers.py in a scratch copy of workloads' workspace (its harness's
 * people written as role addresses at example.com).
 */

vi.mock("@/components/drill", async (actual) => ({
  ...(await actual<object>()),
  DrillModal: ({ title, href, children }: { title: string; href?: string; children: unknown }) =>
    createElement("div", { role: "dialog", "aria-label": title, "data-href": href ?? "" }, children as never),
}));

import {
  downloadWorkloadCycloneDx,
  readRegister,
  readSavedAgentBom,
  readWorkloadBom,
  readWorkloadSources,
  workloadBomOf,
  workloadSourcesOf,
  type Read,
  type WorkloadSources,
} from "@/lib/api/access-ui";
import { WorkloadBomView, WorkloadPick, bomNode } from "@/components/bom";
import { depMapOf } from "@/lib/api/l7";
import { EDGE_KIND_TEXT, KIND_TITLE, groupByLayer } from "@/lib/dependencies";

type Answer = { status: number; content_type: string; body: unknown };
const I = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "inventory-answers.json"), "utf8")) as Record<string, Answer> & { agent: string; application: string };
const reply = (a: Answer) =>
  vi.fn(async (_u: unknown) => new Response(typeof a.body === "string" ? a.body : JSON.stringify(a.body), { status: a.status, headers: { "content-type": a.content_type } }));
const routerNotFound = () => vi.fn(async (_u: unknown) => new Response(JSON.stringify({ detail: "Not Found" }), { status: 404, headers: { "content-type": "application/json" } }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const ok = <T,>(r: Read<T>): T => {
  expect(r.state).toBe("ok");
  return (r as { data: T }).data;
};
const src = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
const view = (bom: unknown, sources: Read<WorkloadSources> | null, onNode = (_n: string) => {}) =>
  renderToStaticMarkup(createElement(WorkloadBomView, { bom: workloadBomOf(bom), sources, onNode }));

afterEach(() => vi.unstubAllGlobals());

describe("W3-access-ui-21: the bill of materials of a registered workload", () => {
  it("an attached agent: models, tools, servers with their pinned digests, its store, from GET /api/workloads/register/{id}/bom", async () => {
    const f = reply(I.bom);
    vi.stubGlobal("fetch", f);
    const b = ok(await readWorkloadBom(I.agent));
    expect(String(f.mock.calls[0][0])).toBe(`/api/workloads/register/${I.agent}/bom`);
    await readWorkloadBom("a b/c");
    expect(String(f.mock.calls[1][0])).toBe("/api/workloads/register/a%20b%2Fc/bom");
    expect(b).toMatchObject({ workload: I.agent, kind: "agent", version: 1, knowledge: ["con-store"], approved_by: "second.admin@example.com" });
    const sources = { state: "ok" as const, data: workloadSourcesOf(I.sources.body) };
    const t = text(view(I.bom.body, sources));
    expect(t).toContain("Console agent");
    expect(t).toContain("approved version 1");
    expect(t).toContain("chat-small");
    expect(t).toContain("invcon.scan");
    expect(t).toContain("notify.send");
    expect(t).toContain("Inventory tools");
    expect(t).toContain("https://inventory.example.org/mcp");
    expect(t).toContain("built in: no list to pin");
    expect(t).toContain("con-store");
    const pin = (I.bom.body as { servers: { id: string; tool_list_digest: string }[] }).servers.find((s) => s.id === "invcon")!.tool_list_digest;
    expect(view(I.bom.body, sources)).toContain(pin);
  });

  it("an application: its model and prompt, no tools, and its empty sources said as none", () => {
    const t = text(view(I.bom_application.body, { state: "ok", data: workloadSourcesOf(I.sources_application.body) }));
    expect(t).toContain("Console bot");
    expect(t).toContain("application");
    expect(t).toContain("It holds no tools.");
    expect(t).toContain("It has no connected sources.");
    expect(t).toContain("0 live sources");
  });

  it("CycloneDX: a download through getBlob of ?format=cyclonedx, the document workloads wrote", async () => {
    const f = reply(I.bom_cyclonedx);
    vi.stubGlobal("fetch", f);
    const d = ok(await downloadWorkloadCycloneDx(I.agent));
    expect(String(f.mock.calls[0][0])).toBe(`/api/workloads/register/${I.agent}/bom?format=cyclonedx`);
    const doc = JSON.parse(await d.blob.text()) as { bomFormat: string; specVersion: string; metadata: { component: { "bom-ref": string } } };
    expect(doc).toMatchObject({ bomFormat: "CycloneDX", specVersion: "1.6" });
    expect(doc.metadata.component["bom-ref"]).toBe(`workload:${I.agent}`);
    expect(src("lib/api/access-ui.ts")).toMatch(/export function downloadWorkloadCycloneDx[\s\S]{0,400}?url, \(\) => getBlob\(url\)\)/);
  });

  it("refusals in the service's words: 404 for a declared workload and before approval, 400 for another format", async () => {
    vi.stubGlobal("fetch", reply(I.bom_declared));
    const declared = await readWorkloadBom("con_declared");
    expect(declared).toMatchObject({ state: "error", status: 404 });
    expect(declared.state === "error" && declared.message).toContain("is a declared workload: it holds no key, so Saros sees none of what it is made of");
    vi.stubGlobal("fetch", reply(I.bom_before_approval));
    const early = await readWorkloadBom(I.agent);
    expect(early.state === "error" && early.message).toContain("has no approved version yet");
    vi.stubGlobal("fetch", reply(I.bom_bad_format));
    const other = await downloadWorkloadCycloneDx(I.agent);
    expect(other).toMatchObject({ state: "error", status: 400 });
    expect(other.state === "error" && other.message).toContain("format is json or cyclonedx");
    // The page shows a refusal as the service's sentence in a banner, never an empty bill.
    expect(src("components/bom.tsx")).toMatch(/bom\.state === "error"\)\s*return \(\s*<Banner tone="err" title="Could not read the bill of materials">\s*\{bom\.message\}/);
  });

  it("connected sources: each live or file, with where it is read from and why", async () => {
    const f = reply(I.sources);
    vi.stubGlobal("fetch", f);
    const s = ok(await readWorkloadSources(I.agent));
    expect(String(f.mock.calls[0][0])).toBe(`/api/workloads/register/${I.agent}/sources`);
    expect(s.counts).toEqual({ live: 2, file: 1 });
    const html = view(I.bom.body, { state: "ok", data: s });
    expect((html.match(/data-source-mode="live"/g) ?? []).length).toBe(2);
    expect((html.match(/data-source-mode="file"/g) ?? []).length).toBe(1);
    const t = text(html);
    expect(t).toContain("live NIST feed in con-store https://feeds.example.org/nist.json");
    expect(t).toContain("file Handbook in con-store an uploaded copy, kept as it was uploaded");
    expect(t).toContain("2 live sources");
    expect(t).toContain("1 file sources");
  });

  it("sources not read yet, failed, or not served: said, never drawn as none or zero", () => {
    expect(text(view(I.bom.body, null))).toContain("unknown live sources");
    expect(text(view(I.bom.body, { state: "error", status: 500, message: "boom" }))).toContain("The connected sources could not be read");
    expect(text(view(I.bom.body, { state: "unavailable", method: "GET", path: "/api/workloads/register/{id}/sources", status: 404 }))).toMatch(/not available/i);
  });

  it("a drill-down per node: each row opens the node's modal (Go to page /dependencies?node=) for a node the map holds", async () => {
    const opened: string[] = [];
    const html = view(I.bom.body, null, (n) => opened.push(n));
    for (const label of ["Model chat-small", "Tool invcon.scan", "Tool notify.send", "Server Inventory tools", "Knowledge store con-store"]) expect(html).toContain(`aria-label="${label}"`);
    const ids = [bomNode.model("chat-small"), bomNode.tool("invcon.scan"), bomNode.server("invcon"), bomNode.store("con-store")];
    const nodes = new Set((I.dependencies.body as { nodes: { id: string }[] }).nodes.map((n) => n.id));
    for (const id of ids) expect(nodes.has(id), id).toBe(true);
    const page = src("components/bom.tsx");
    expect(page).toContain("{node && <DependencyNodeModal node={node} onClose={() => setNode(null)} />}");
    const { DependencyNodeModal } = await import("@/components/dependencies");
    vi.stubGlobal("fetch", reply(I.dependencies));
    const modal = renderToStaticMarkup(createElement(DependencyNodeModal, { node: "server:invcon", onClose: () => {} }));
    expect(modal).toContain('data-href="/dependencies?node=server%3Ainvcon"');
    expect(opened).toEqual([]);
    // Each row button's onOpen, pressed: it hands its own node to the modal (the view has no hooks, so its tree is walked as returned).
    const buttons: { label: string; onOpen: () => void }[] = [];
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== "object" || !("props" in n)) return;
      const props = (n as { props: Record<string, unknown> }).props;
      if (typeof props.onOpen === "function" && typeof props.label === "string") buttons.push({ label: props.label, onOpen: props.onOpen as () => void });
      Object.values(props).forEach(walk);
    };
    walk(WorkloadBomView({ bom: workloadBomOf(I.bom.body)!, sources: null, onNode: (n) => opened.push(n) }));
    for (const b of buttons) b.onOpen();
    expect(Object.fromEntries(buttons.map((b, i) => [b.label, opened[i]]))).toMatchObject({
      "Model chat-small": "model:chat-small", "Tool invcon.scan": "tool:invcon.scan", "Server Inventory tools": "server:invcon", "Knowledge store con-store": "store:con-store",
    });
  });

  it("the pick lists the register's agents and applications; a failure or a router 404 is said", async () => {
    vi.stubGlobal("fetch", reply(I.register));
    const r = await readRegister();
    const rows = ok(r);
    expect(rows.map((w) => w.id)).toEqual(expect.arrayContaining([I.agent, I.application]));
    const t = text(renderToStaticMarkup(createElement(WorkloadPick, { read: r, value: "", onChange: () => {} })));
    expect(t).toContain("Choose a registered agent or application");
    expect(text(renderToStaticMarkup(createElement(WorkloadPick, { read: { state: "ok", data: [] }, value: "", onChange: () => {} })))).toContain("No workload is registered yet.");
    expect(text(renderToStaticMarkup(createElement(WorkloadPick, { read: { state: "error", status: 500, message: "boom" }, value: "", onChange: () => {} })))).toContain("The register could not be read");
    vi.stubGlobal("fetch", routerNotFound());
    const na = await readRegister();
    expect(na).toEqual({ state: "unavailable", method: "GET", path: "/api/workloads/register", status: 404 });
    expect(text(renderToStaticMarkup(createElement(WorkloadPick, { read: na, value: "", onChange: () => {} })))).toMatch(/Not available on this service yet: GET \/api\/workloads\/register answered 404/);
  });
});

describe("W3-access-ui-21: the dependency map with the registered workloads", () => {
  const map = depMapOf(I.dependencies.body);
  it("a registered agent and a registered application are on the map, in their columns", () => {
    const cols = groupByLayer(map);
    const ids = (key: string) => cols.find((c) => c.key === key)!.groups.flatMap((g) => g.nodes.map((n) => n.id));
    expect(ids("agents")).toContain(`agent:${I.agent}`);
    expect(ids("applications")).toContain(`application:${I.application}`);
    expect(map.edges.some((e) => e.from === `application:${I.application}` && e.to === "model:chat-small" && e.kind === "uses_model")).toBe(true);
  });

  // access-ui's half, without shell's decoder: a node of kind "store" and a "reads" edge, as workloads answer them (recorded),
  // are drawn in the reached column as knowledge stores and named "reads".
  it("W3-access-ui-21: given a store node and a reads edge, the map draws a knowledge store group and says reads", () => {
    const store = (I.dependencies.body as { nodes: { id: string; kind: string }[] }).nodes.find((n) => n.id === "store:con-store")!;
    const read = (I.dependencies.body as { edges: { from: string; to: string; kind: string }[] }).edges.find((e) => e.to === "store:con-store")!;
    expect([store.kind, read.kind]).toEqual(["store", "reads"]);
    const cols = groupByLayer({ nodes: [...map.nodes.filter((n) => n.id !== store.id), { ...map.nodes.find((n) => n.id === store.id)!, kind: "store" as never }] });
    const reached = cols.find((c) => c.key === "reached")!;
    expect(reached.title).toBe("Models, peers, tools and stores");
    // Other stores may share the group (once shell's decoder reads `store:` nodes, store:docs joins it): only con-store is asserted.
    expect(reached.groups.find((g) => g.kind === "store")).toMatchObject({ title: "Knowledge stores", nodes: expect.arrayContaining([expect.objectContaining({ id: "store:con-store" })]) });
    expect(reached.groups.find((g) => g.kind === "tool")?.nodes.map((n) => n.id) ?? []).not.toContain("store:con-store");
    expect(KIND_TITLE.store).toBe("Knowledge stores");
    expect(EDGE_KIND_TEXT[read.kind as keyof typeof EDGE_KIND_TEXT]).toBe("reads");
  });

  // Strict, and blocked on shell (patch request 25b, lib/api/l7.ts): the decoder reads `store:` nodes as tools and `reads` edges as calls.
  it.fails("W3-access-ui-21 (blocked-on:shell): stores are drawn as knowledge stores and a store read as reads", () => {
    const cols = groupByLayer(map);
    const stores = cols.flatMap((c) => c.groups).find((g) => g.kind === "store");
    expect(stores?.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(["store:con-store"]));
    expect(map.edges.find((e) => e.from === `agent:${I.agent}` && e.to === "store:con-store")?.kind).toBe("reads");
  });
});

describe("W3-access-ui-V1-05: a saved agent's BOM reads not available on the router's 404, and no owned file reads /api/agents raw", () => {
  it("readSavedAgentBom goes through readDoor: router 404 is not available; the service's 404 is its sentence", async () => {
    vi.stubGlobal("fetch", routerNotFound());
    expect(await readSavedAgentBom("triage", undefined, (b) => b)).toEqual({ state: "unavailable", method: "GET", path: "/api/agents/{agent}/bom", status: 404 });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "there is no agent 'gone'" }), { status: 404, headers: { "content-type": "application/json" } })));
    const gone = vi.fn(async () => new Response(JSON.stringify({ error: "there is no agent 'gone'" }), { status: 404, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", gone);
    expect(await readSavedAgentBom("gone", 2, (b) => b)).toMatchObject({ state: "error", status: 404, message: expect.stringContaining("there is no agent 'gone'") });
    expect(String((gone.mock.calls[0] as unknown[])[0])).toMatch(/^\/api\/agents\/gone\/bom\?version=2$/);
  });

  it("W3-access-ui-V2-05: a saved agent id that needs escaping is sent as one path segment", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: "there is no agent 'a b/c?d'" }), { status: 404, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", f);
    await readSavedAgentBom("a b/c?d", undefined, (b) => b);
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe("/api/agents/a%20b%2Fc%3Fd/bom");
  });

  it("the pin: in every owned file, an /api/agents address in code is written only inside a readDoor( call (item 22's pin widened to raw paths)", () => {
    /** Lines of code (comments dropped) that write an /api/agents address outside readDoor(. */
    const raw = (code: string) =>
      code
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .map((l) => l.replace(/(^|[^:"'`])\/\/.*$/, "$1"))
        .filter((l) => /[`"']\/api\/agents\b/.test(l) && !l.includes("readDoor("));
    expect(ownedSources().flatMap((f) => raw(src(f)).map((l) => `${f}: ${l.trim()}`))).toEqual([]);
    // Mutation: the old read (a path held in a variable, then getJson) is caught.
    const old = "  const path = `/api/agents/${encodeURIComponent(agent)}/bom`;\n  const d = await getJson<Record<string, unknown>>(path, {});";
    expect(raw(`${src("components/bom.tsx")}\n${old}`)).toHaveLength(1);
    expect(raw('void fetch("/api/agents");')).toHaveLength(1);
    expect(src("components/bom.tsx")).toContain("readSavedAgentBom(agent, versionNumber, savedBomOf)");
  });
});
