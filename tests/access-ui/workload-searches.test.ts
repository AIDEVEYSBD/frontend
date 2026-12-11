import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import answers from "./fixtures/knowledge-answers.json";
import { readWorkloadSearchById, readWorkloadSearches } from "@/lib/api/access-ui";
import { PassageList, SearchRow, kindText, passageFrom, searchLine } from "@/components/access/workload-searches";

/*
 * W-access-ui-04 (fix round 2): a workload's searches drill-down (api/knowledge.md §9.6), over knowledge's own answers
 * (fixtures/knowledge-answers.json, recorded by fixtures/record_knowledge_answers.py).
 */

const root = path.join(__dirname, "..", "..");
const src = (p: string) => readFileSync(path.join(root, p), "utf8");
const text = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const S = answers.searches;

describe("W-access-ui-04: a workload's searches, with the passages, source and section of each", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("from the recorded answer the modal lists each search with its workload kind, and opening one lists passage, source and section", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked.push(String(url));
      return String(url).includes("/searches/") ? json(S.one.status, S.one.body) : json(S.listed.status, S.listed.body);
    }));
    const list = await readWorkloadSearches(S.workload);
    expect(asked[0]).toBe(`/api/knowledge/searches?workload=${S.workload}&limit=50`);
    expect(list.state).toBe("ok");
    const [s] = (list as { data: { searches: Parameters<typeof searchLine>[0][] } }).data.searches;
    expect(s.workload).toEqual({ kind: "application", id: S.workload });
    expect(kindText(s.workload.kind)).toBe("Application");
    expect(kindText("agent")).toBe("Agent");
    expect(searchLine(s)).toBe("answered · 2 returned");
    const row = text(createElement("table", null, createElement("tbody", null, createElement(SearchRow, { s, open: false, onToggle: () => {} }))));
    expect(row).toContain(`Application ${S.workload}`);
    expect(row).toContain("answered · 2 returned");
    const one = await readWorkloadSearchById(S.search);
    expect(asked[1]).toBe(`/api/knowledge/searches/${S.search}`);
    const passages = (one as { data: { passages: Parameters<typeof passageFrom>[0][] } }).data.passages;
    expect(passages.map((p) => [p.rank, p.source])).toEqual([[1, "access-policy"], [2, "incident-response"]]);
    const drawn = text(createElement(PassageList, { passages }));
    expect(drawn).toContain(`1 passage ${passages[0].passage} from access-policy, no section (${passages[0].store}, document ${passages[0].document} v1)`);
    expect(drawn).toContain("incident-response");
    expect(passageFrom({ ...passages[0], section: "Scope" })).toMatch(/^access-policy, section Scope \(/);
  });

  it("an empty answer says there are none", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(S.listed_none.status, S.listed_none.body)));
    expect(await readWorkloadSearches("app-none")).toEqual({ state: "ok", data: { searches: [], scoped: false } });
    expect(text(createElement(PassageList, { passages: [] }))).toBe("This search handed over no passage.");
    const s = src("components/access/workload-searches.tsx");
    expect(s).toContain('{workload ? "This workload has made no search." : "No workload has made a search."}');
  });

  it("a 501 (or the router's 404) says not available; a search that is not there is the service's sentence", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(501, { error: "not built" })));
    expect(await readWorkloadSearches("x")).toEqual({ state: "unavailable", method: "GET", path: "/api/knowledge/searches", status: 501 });
    vi.stubGlobal("fetch", vi.fn(async () => json(404, { error: "this service has no address GET /api/knowledge/searches" })));
    expect(await readWorkloadSearches("x")).toMatchObject({ state: "unavailable", status: 404 });
    vi.stubGlobal("fetch", vi.fn(async () => json(S.missing.status, S.missing.body)));
    const missing = await readWorkloadSearchById("kws-none");
    expect(missing).toMatchObject({ state: "error", status: 404 });
    expect((missing as { message: string }).message).toContain("there is no search 'kws-none'");
    // The modal draws not available with ReadNote and a failure in red; never "no searches".
    const s = src("components/access/workload-searches.tsx");
    expect(s).toContain('read.state === "error" ? <p className="text-[11.5px] text-err">The searches could not be read: {read.message}</p> : <ReadNote read={read} />');
  });

  it("opens from each agent on retrieval access (kind agent) and from the knowledge page (every workload)", () => {
    const ra = src("components/retrieval-access.tsx");
    expect(ra).toContain('<WorkloadSearches workload={{ kind: "agent", id: searchesOf }} name={names.agent(searchesOf)} onClose={() => setSearchesOf(null)} />');
    expect(ra).toContain("onClick={() => setSearchesOf(grp.agent)}");
    const k = src("components/knowledge.tsx");
    expect(k).toContain("{searchesOpen && <WorkloadSearches onClose={() => setSearchesOpen(false)} />}");
    // A drill-down is a modal (shared DrillModal), never a navigation.
    expect(src("components/access/workload-searches.tsx")).toContain("<DrillModal");
  });
});
