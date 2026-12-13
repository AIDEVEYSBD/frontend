import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { pageHref, serviceItems, type Kind } from "@/components/inbox/model";

/* W-approvals-ui-24, -68: every "Go to page" is a route of the navigation, and every such route is a page under app/. */

const routeExists = (href: string): boolean => {
  const path = href.split(/[?#]/)[0].replace(/^\//, "");
  const dynamic = path.replace(/^workloads\/[^/]+$/, "workloads/[id]");
  return existsSync(`app/${dynamic}/page.tsx`) || (path === "" && existsSync("app/page.tsx"));
};

const CASES: [Kind, string, Record<string, unknown>][] = [
  ["run_gate", "/runs?id=r1", {}],
  ["budget_hold", "/runs?id=run-9", { run: "run-9" }],
  ["attachment", "/workloads/x1", {}],
  ["workload", "/workloads/x1", {}],
  ["policy_change", "/policy", { target_kind: "attached" }],
  ["use_case", "/workloads#use-cases", {}],
  ["tool_server", "/configuration?tab=tools", {}],
  ["peer", "/configuration?tab=sources#peer-x1", {}],
  ["model_connection", "/configuration?tab=providers#model-connections", {}],
  ["approval_request", "/workloads/claims-bot", {}],
  ["workload_budget_hold", "/workloads/claims-bot", {}],
  ["routing", "/workloads/claims-bot", {}],
  ["grant", "/access/grants", {}],
  ["dataset", "/datasets", {}],
];

/* W3-approvals-ui-12: peers and model connections moved (W-shell-19, W-shell-06): a peer's row is on the sources tab,
   the connections panel on the providers tab; both anchors are rendered by their owners' components. */
describe("Go to page for a peer and a model connection", () => {
  it("lands on the element the owning component renders", () => {
    expect(readFileSync("components/peers.tsx", "utf8")).toContain('id={`peer-${p.id}`}');
    expect(readFileSync("components/configuration.tsx", "utf8")).toMatch(/<Panel id="model-connections"/);
    expect(readFileSync("components/configuration.tsx", "utf8")).toMatch(/id: "sources",\s*panels: \["sources", "peers", "egress"\]/);
    expect(readFileSync("components/configuration.tsx", "utf8")).toMatch(/id: "providers",\s*panels: \["vertex", "model-connections", "providers"\]/);
  });
});

describe("Go to page", () => {
  it.each(CASES)("a %s item links %s, a page that exists", (kind, href, detail) => {
    const id = kind === "run_gate" ? "r1" : "x1";
    const [i] = serviceItems([{ kind, id, subject: { type: "workload", id: kind.startsWith("work") || kind === "approval_request" || kind === "routing" ? "claims-bot" : id, name: "n" }, detail }]);
    expect(pageHref(i)).toBe(href);
    expect(routeExists(href)).toBe(true);
  });

  it("the acceptance page's own links point at pages that exist", () => {
    const src = readFileSync("components/acceptance.tsx", "utf8");
    const hrefs = [...src.matchAll(/href[=:]\s*\{?["'`](\/[^"'`$]*)["'`]/g)].map((m) => m[1]);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const h of hrefs) expect(routeExists(h), h).toBe(true);
  });
});
