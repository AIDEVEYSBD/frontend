import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { KINDS, pageHref } from "@/components/inbox/model";

/**
 * W-shell-16 (G-shell-02, REQ-385): every `/api/...` address the console's code names is one the integrated backend
 * mounts. The backend's list is tests/fixtures/backend-routes.json, written from the backend tree by
 * tests/fixtures/backend-routes.gen.py (surface `all`, the contract's not-built 501 doors marked). Comments and type
 * declarations (`*.d.ts`, the typed client's path table) are not callers and are not read.
 */

const ROOT = join(__dirname, "..");
type Route = { path: string; methods: string[]; not_built: string[] };
const ROUTES = (JSON.parse(readFileSync(join(ROOT, "tests/fixtures/backend-routes.json"), "utf8")) as { routes: Route[] }).routes;
const MATCHERS = ROUTES.map((r) => ({ r, re: new RegExp(`^${r.path.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[^}]+\}/g, "[^/]+")}$`) }));

function sources(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
    }
  };
  for (const d of ["app", "components", "lib"]) walk(join(ROOT, d));
  return out;
}

/** Replace each `${...}` (nested braces included) with "X". */
function flatten(template: string): string {
  let out = "";
  for (let i = 0; i < template.length; i++) {
    if (template[i] === "$" && template[i + 1] === "{") {
      let depth = 1;
      i += 2;
      while (i < template.length && depth > 0) {
        if (template[i] === "{") depth++;
        else if (template[i] === "}") depth--;
        if (depth > 0) i++;
      }
      out += "X";
    } else out += template[i];
  }
  return out;
}

/** Strip comments: block comments, whole comment lines, and a trailing `//` comment after code (not `://`). */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !/^\s*(\*|\/\/)/.test(l))
    .map((l) => l.replace(/(^|[^:"'`\\])\/\/\s.*$/, "$1"))
    .join("\n");
}

/**
 * Each `/api/...` literal in code (not comments). A template part inside a segment is "X"; a template part that ends
 * the address (`${qs(q)}`, `${version ? ... : ""}`) is a query or suffix and is dropped when it follows a fixed part.
 */
export function addressesIn(source: string): string[] {
  const code = stripComments(source);
  const found = new Set<string>();
  for (const m of code.matchAll(/(["'])(\/api\/[^"'\s]*)\1|`(\/api\/(?:[^`\\$]|\\.|\$\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|\$(?!\{))*)`/g)) {
    let raw = m[2] ?? flatten(m[3]);
    raw = raw.split("?")[0].split("#")[0];
    // A template part glued to the end of a fixed segment (`/items${qs}`, `/bom${version}`) is a suffix, not a segment.
    raw = raw.replace(/([A-Za-z0-9_-])X$/, "$1");
    found.add(raw);
  }
  return [...found];
}

/**
 * Addresses named as a base that callers append to: the backend serves routes beneath them, not the base itself.
 */
export const BASES: Record<string, string> = {
  "/api/gateway/v1": "lib/api/l4.ts GATEWAY_PATH: the model gateway's OpenAI-compatible base, shown in the gateway panel's snippet",
  "/api/a2a/gateway/v1": "lib/attached.ts: the attached agents' gateway base, written into the attach snippets",
};

/**
 * Addresses a contract names that the backend does not mount yet. The caller draws the door as not available: the
 * backend's catch-all 404 says "this service has no address", which lib/api/shell.ts servesNothing reads as
 * "unavailable", never as an empty answer. Each is a gap in the backend owner's brief, not in the console.
 */
export const UNMOUNTED: Record<string, string> = {
  "/api/assistant/history": "contracts/16 section 6 (a person's own assistant exchanges); components/assistant-history.tsx reads it through useResource and DataState, so the backend's 404 \"no address\" shows as not available on this service yet; the backend half is pipeline's W-pipeline-30 (O-69-pipeline). When it is mounted and the fixture regenerated, the next test fails until this line goes",
  "/api/authz/explain": "contracts/03 section 7 (why a decision would be made); lib/api/access-ui.ts draws it as not available; the backend half is the authz team's W-authz-63. When it is mounted and the fixture regenerated, the next test fails until this line goes",
};

/** The routes an address names: exact, or (an address ending in "/" or a template's trailing part) every route beneath it. */
function routesFor(address: string): Route[] {
  if (address in BASES) return ROUTES.filter((r) => r.path.startsWith(`${address}/`));
  if (address.endsWith("/") || address.endsWith("X") && !MATCHERS.some((m) => m.re.test(address))) {
    const stem = address.replace(/X$/, "");
    return ROUTES.filter((r) => r.path.startsWith(stem));
  }
  return MATCHERS.filter((m) => m.re.test(address)).map((m) => m.r);
}

/**
 * Addresses the console names that the backend serves only as a contract not-built door (501), each shown on screen
 * as not built by its caller (the 501 is read as "not built yet", never as a failure or as data).
 */
export const NOT_BUILT_CALLERS: Record<string, string> = {
  "/api/queue": "lib/api/l2.ts readQueue, called by components/control.tsx (security-ui): the trigger-queue line reads 'Not built.' from the 501 sentence",
  "/api/queue/jobs": "lib/api/l2.ts listJobs, called by components/jobs.tsx (access-ui): shows the 501 sentence 'not built yet: the platform answers 501 to GET /api/queue/jobs'",
  "/api/registers": "lib/api/l8b.ts listRegisters, called by components/deliverables.tsx (approvals-ui): the Registers section meta reads 'not built' (notBuiltDoorOf)",
  "/api/registers/X/items": "lib/api/l8b.ts registerItems: no page calls it; the door table names it for when the registers are built",
  "/api/roster": "components/agents-list.tsx (the native /agents page): the steps line says 'Steps: Not built' once from the 501, and no row offers to open them",
}

describe("every console address is mounted by the backend", () => {
  const all = sources().flatMap((f) => addressesIn(readFileSync(f, "utf8")).map((a) => ({ file: relative(ROOT, f), address: a })));

  it("finds the addresses (the scan works)", () => {
    expect(all.length).toBeGreaterThan(150);
    expect(addressesIn('const x = `/api/runs/${id}/events?x=1`; // `/api/nothing`\n * `/api/also-nothing`')).toEqual(["/api/runs/X/events"]);
    expect(addressesIn('read("/api/guardian/actions?limit=200"); go(\'/api/a#b\'); f(`/api/k/${q({ a: { b: 1 } })}`); g(`/api/r/${n}/items${qs(q)}`)')).toEqual([
      "/api/guardian/actions",
      "/api/a",
      "/api/k/X",
      "/api/r/X/items",
    ]);
  });

  it("each names a route the backend mounts", () => {
    const missing = all.filter(({ address }) => !(address in UNMOUNTED) && routesFor(address).length === 0).map(({ file, address }) => `${file}: ${address}`);
    expect(missing).toEqual([]);
  });

  it("the lists name only addresses the code still uses, and an unmounted address really is unmounted", () => {
    const named = new Set(all.map(({ address }) => address));
    for (const a of [...Object.keys(BASES), ...Object.keys(UNMOUNTED), ...Object.keys(NOT_BUILT_CALLERS)]) expect(named.has(a), a).toBe(true);
    for (const a of Object.keys(UNMOUNTED)) expect(MATCHERS.some((m) => m.re.test(a)), a).toBe(false);
    for (const a of Object.keys(BASES)) expect(routesFor(a).length, a).toBeGreaterThan(0);
  });

  it("an address served only as a not-built door is named here with how its caller shows it", () => {
    const notBuiltOnly = all.filter(({ address }) => {
      const rs = routesFor(address);
      // Not-built only: every method of every route it names is a 501 door (GET /api/agents/{agent} is built, its DELETE is not).
      return rs.length > 0 && rs.every((r) => r.methods.every((m) => r.not_built.includes(m)));
    });
    const unlisted = notBuiltOnly.filter(({ address }) => !(address in NOT_BUILT_CALLERS)).map(({ file, address }) => `${file}: ${address}`);
    expect(unlisted).toEqual([]);
  });
});

/** The app's page routes, as patterns: `app/workloads/[id]/page.tsx` is /workloads/<anything>. */
function pageRoutes(): RegExp[] {
  const out: RegExp[] = [];
  const walk = (dir: string, at: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p, `${at}/${name}`);
      else if (name === "page.tsx") out.push(new RegExp(`^${(at || "/").replace(/\[[^\]]+\]/g, "[^/]+")}$`));
    }
  };
  walk(join(ROOT, "app"), "");
  return out;
}

describe("the inbox's Go to page targets (W-shell-22)", () => {
  it("each kind's pageHref names a page that exists under app/", () => {
    const pages = pageRoutes();
    const sample = { id: "x-1", detail: { run: "r-1", workload_kind: "application" }, subject: { type: "application", id: "s-1", name: "s-1" } };
    const missing = KINDS.flatMap((kind) => {
      const href = pageHref({ ...sample, kind });
      const path = href.split(/[?#]/)[0];
      return pages.some((re) => re.test(path)) ? [] : [`${kind}: ${href}`];
    });
    expect(missing).toEqual([]);
  });
});
