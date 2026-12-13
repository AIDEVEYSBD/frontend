import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import answers from "./fixtures/knowledge-answers.json";
import { putDomain, putStoreDomain, readDomains, type KnowledgeDomain } from "@/lib/api/access-ui";

// The real DrillModal portals into document.body; here it is the dialog element and its body, as the browser gets them.
vi.mock("@/components/drill", async (actual) => ({
  ...(await actual<object>()),
  DrillModal: ({ title, children }: { title: string; children: unknown }) => createElement("div", { role: "dialog", "aria-label": title }, children as never),
}));
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: { permissions: ["view", "configure"], appRoles: ["platform_admin"] } }) }));
import { DomainDialog, DomainFacts, domainIdOf, domainOfStore, savePlan, splitUseCases } from "@/components/access/knowledge-domains";

/*
 * W-access-ui-08 (fix round 2): the knowledge page shows and edits a store's domain (api/knowledge.md §9.2), over knowledge's
 * own answers (fixtures/knowledge-answers.json, recorded by fixtures/record_knowledge_answers.py).
 */

const root = path.join(__dirname, "..", "..");
const src = (p: string) => readFileSync(path.join(root, p), "utf8");
const text = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const K = answers.domains;

describe("W-access-ui-08: a store's domain on the knowledge page", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("the domain shows: name, owner and use cases for a store in it; No domain for one in none", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(K.domains.status, K.domains.body)));
    const r = await readDomains();
    expect(r.state).toBe("ok");
    const domains = (r as { data: KnowledgeDomain[] }).data;
    const inIt = domainOfStore(domains, K.stores.network);
    expect(inIt).toMatchObject({ id: K.stores.domain, name: "Network", owner: "network team", useCases: ["firewall-review"] });
    expect(text(createElement(Fragment, null, createElement(DomainFacts, { domain: inIt })))).toBe("Network owner network team serves firewall-review");
    expect(domainOfStore(domains, K.stores.loose)).toBeNull();
    expect(text(createElement(DomainFacts, { domain: null }))).toBe("No domain");
    // The page draws it beside the corpus pick, for the corpus chosen.
    expect(src("components/knowledge.tsx")).toContain("<StoreDomain store={ns} />");
  });

  it("no domains on record is an empty list, not a failure; a service without the route says not available", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(K.domains_none.status, K.domains_none.body)));
    expect(await readDomains()).toEqual({ state: "ok", data: [] });
    vi.stubGlobal("fetch", vi.fn(async () => json(404, { error: "this service has no address GET /api/knowledge/domains" })));
    expect(await readDomains()).toEqual({ state: "unavailable", method: "GET", path: "/api/knowledge/domains", status: 404 });
  });

  it("the modal sends name, owner and use cases in the route's body, then puts a store with no domain in the new one", async () => {
    const sent: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      sent.push({ url: String(url), method: String(init?.method), body: JSON.parse(String(init?.body)) });
      return String(url).endsWith("/domain") ? json(K.store_domain_put.status, K.store_domain_put.body) : json(K.domain_put.status, K.domain_put.body);
    }));
    const put = await putDomain(K.stores.domain, { name: " Network ", owner: "network team", useCases: splitUseCases("firewall-review, ,") });
    expect(put).toMatchObject({ state: "ok", data: { id: K.stores.domain, name: "Network" } });
    const placed = await putStoreDomain(K.stores.network, K.stores.domain);
    expect(placed).toEqual({ state: "ok", data: { store: K.stores.network, domain: K.stores.domain } });
    expect(sent).toEqual([
      { url: `/api/knowledge/domains/${K.stores.domain}`, method: "PUT", body: { name: "Network", owner: "network team", use_cases: ["firewall-review"] } },
      { url: `/api/knowledge/stores/${K.stores.network}/domain`, method: "PUT", body: { domain: K.stores.domain } },
    ]);
    // The dialog's Save is those two calls (the second only for a store not yet in a domain), its fields prefilled from the domain.
    const s = src("components/access/knowledge-domains.tsx");
    expect(s).toContain("const put = await putDomain(id, { name, owner, useCases: splitUseCases(useCases) });");
    expect(s).toContain("const placed = await putStoreDomain(store, id);");
    const dialog = renderToStaticMarkup(createElement(DomainDialog, { store: K.stores.network, domain: { id: K.stores.domain, name: "Network", owner: "network team", useCases: ["firewall-review"], stores: [], workloads: [], updatedBy: "", updatedAt: null }, onClose: () => {}, onSaved: () => {} }));
    expect(dialog).toContain('value="Network"');
    expect(dialog).toContain('value="network team"');
    expect(dialog).toContain('value="firewall-review"');
    expect(domainIdOf("Network & Firewall")).toBe("network-firewall");
    // A new name whose id is an existing domain joins it and never overwrites its owner and use cases.
    const network = { id: "network", name: "Network", owner: "network team", useCases: ["firewall-review"], stores: [], workloads: [], updatedBy: "", updatedAt: null };
    expect(savePlan(null, "network", [network])).toEqual({ putDomain: false, placeStore: true, joins: network });
    expect(savePlan(null, "finance", [network])).toEqual({ putDomain: true, placeStore: true, joins: null });
    expect(savePlan(network, "network", [network])).toEqual({ putDomain: true, placeStore: false, joins: null });
    expect(s).toContain("if (plan.putDomain) {");
  });

  it("a 403 shows the service's sentence; so do a 400 naming the field and a 404 unknown domain", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(K.domain_put_viewer.status, K.domain_put_viewer.body)));
    const refused = await putDomain(K.stores.domain, { name: "Network", owner: "someone", useCases: [] });
    expect(refused).toMatchObject({ state: "error", status: 403 });
    expect((refused as { message: string }).message).toContain("this needs the 'configure' permission, which your role does not hold");
    vi.stubGlobal("fetch", vi.fn(async () => json(K.domain_bad.status, K.domain_bad.body)));
    expect(((await putDomain(K.stores.domain, { name: "", owner: "x", useCases: [] })) as { message: string }).message).toContain("give the domain a name of 1 to 120 characters");
    vi.stubGlobal("fetch", vi.fn(async () => json(K.store_domain_unknown.status, K.store_domain_unknown.body)));
    expect(((await putStoreDomain(K.stores.network, "dom-none")) as { message: string }).message).toContain("there is no knowledge domain 'dom-none'");
    // The dialog shows the failure's sentence in red (role alert); Edit needs configure.
    const s = src("components/access/knowledge-domains.tsx");
    expect(s).toContain("setError(failedText(put));");
    expect(s).toMatch(/text-err" role="alert">\s*\{error\}/);
    expect(s).toContain('permission="configure" onClick={() => setEditing(true)}');
  });
});

describe("W3-access-ui-V1-11: the domain dialog is valid HTML (no block inside a <p>)", () => {
  it("W3-access-ui-V1-11: its fields, the joins line, Cancel and Save sit in a block body, never in the shell Dialog's <p>", () => {
    const html = renderToStaticMarkup(createElement(DomainDialog, { store: "default", domain: null, existing: [], onClose: () => {}, onSaved: () => {} }));
    expect(html).toContain('role="dialog" aria-label="Put default in a new domain"');
    expect(html).toContain("data-domain-form");
    expect(html).not.toMatch(/<p[^>]*>(?:(?!<\/p>)[\s\S])*<(div|label|ul|ol|table)\b/);
    expect(html).toMatch(/>Cancel</);
    expect(html).toMatch(/>Save</);
    expect(src("components/access/knowledge-domains.tsx")).not.toContain('from "../overlays"');
  });
});

describe("W3-access-ui-V1-10: a store knowledge lists but holds no row (the default before its first source) is refused aloud", () => {
  it("W3-access-ui-V1-10: the domain is saved first (the placing needs it), so a refused placing says both halves", () => {
    // Seen on the merged pair: PUT /api/knowledge/stores/default/domain answered 404 "there is no knowledge store 'default'" on a
    // fresh install, while GET /api/knowledge?namespaces=1 lists default (knowledge/store.py `stores`). Patch request to knowledge.
    const s = src("components/access/knowledge-domains.tsx");
    expect(s.indexOf("const put = await putDomain(")).toBeLessThan(s.indexOf("const placed = await putStoreDomain("));
    expect(s).toContain("setError(`The domain ${id} was saved, but the store was not put in it: ${failedText(placed)}`);");
  });
});
