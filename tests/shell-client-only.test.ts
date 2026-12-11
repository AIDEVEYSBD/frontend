import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { request } from "@/lib/api/shell";

/**
 * W-shell-23, the G-shell-09 review check (REQ-646): the console asks the service through one client. fetch is called
 * only in lib/api/shell.ts (and server-side in lib/forward.ts, which proxy.ts and the root layout use). Every shell
 * file, the fallback ones included, goes through getJson / sendJson / sendText / getBlob / openStream, or `request`
 * for the older layers that read the Response themselves. Other teams' files that still call fetch are listed with
 * the patch request sent (reports/w2-shell.md); no shell file may join it.
 *
 * The list is the union of what still calls fetch here and in the owners' current workspaces, so it holds on this
 * workspace and on the merged tree alike: in the owners' wave 2 copies 20 of these files no longer call fetch, and
 * security-ui's new components/security/registers-export.tsx does (verify-2, W-shell-23). Whether a listed file still
 * calls fetch is the owner's to close, so the second test checks only that the list cannot hide a shell file.
 */

const ROOT = join(__dirname, "..");

export const OTHER_TEAMS: Record<string, string> = {
  "components/knowledge.tsx": "access-ui",
  "components/fetch-modal.tsx": "access-ui",
  "components/identity-page.tsx": "access-ui",
  "components/datasets.tsx": "access-ui",
  "components/bom.tsx": "access-ui",
  "components/explore.tsx": "access-ui",
  "components/ingress-activity.tsx": "access-ui",
  "components/runs.tsx": "access-ui",
  "lib/api/access-ui.ts": "access-ui",
  "components/drift.tsx": "approvals-ui",
  "components/evals.tsx": "approvals-ui",
  "lib/api/pending.ts": "approvals-ui",
  "lib/api/approvals-ui.ts": "approvals-ui",
  "components/attached-agents.tsx": "onboarding",
  "components/peers.tsx": "onboarding",
  "components/vendor-connectors.tsx": "onboarding",
  "lib/api/onboarding.ts": "onboarding",
  "components/policy.tsx": "security-ui",
  "components/model-clearance.tsx": "security-ui",
  "components/model-connections.tsx": "security-ui",
  "components/guardian.tsx": "security-ui",
  "components/control.tsx": "security-ui",
  "components/finops.tsx": "security-ui",
  "components/run-limits.tsx": "security-ui",
  "components/vertex-detected.tsx": "security-ui",
  "components/providers.tsx": "security-ui",
  "lib/use-models.ts": "security-ui",
  "lib/api/security-ui.ts": "security-ui",
  "components/security/registers-export.tsx": "security-ui",
};

/**
 * Shell's own console paths by name (WAVE1's shell row, contracts/16-wave2.md section 1.2's shell row, and the layer):
 * none may be listed as another team's. Shell's fallback paths are covered by the first test, which they pass.
 */
const SHELL_NAMED = [
  /^components\/(chrome|nav-icons|ui|forms|section|drill|overlays|page-tabs|brand)\.tsx$/,
  /^components\/shell\//,
  /^app\/(layout|page)\.tsx$/,
  /^app\/(overview|dashboards|chat|ask|configuration|settings)\//,
  /^lib\/(page-groups|permissions|use-session|site|assistant|assistant-cards|use-assistant)\.ts$/,
  /^lib\/api\/(client|sse|shell)\.ts$/,
  /^components\/(overview|overview-data|overview-parts|dashboards|dashboards-data|dashboards-parts|assistant|assistant-cards|assistant-charts|assistant-thread|ask|ask-page|chat|chat-pane|chat-workload|configuration|settings|landing|landing-flow|landing-motion)\.tsx$/,
];
const TEAMS = new Set(["access-ui", "approvals-ui", "onboarding", "security-ui"]);

/** The two files that call fetch by design. */
const LAYER = new Set(["lib/api/shell.ts", "lib/forward.ts"]);

function callers(): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(n) && !n.endsWith(".d.ts")) {
        // A call, not a mention: `fetch(` with no letter, dot or backtick before it (prefetch, `fetch("...")` in prose), or
        // `globalThis.fetch(`; never `fetch()` written in a comment.
        const code = readFileSync(p, "utf8");
        if (/(?<![\w`.])fetch\((?!\))|globalThis\s*\.\s*fetch\(/.test(code)) out.push(relative(ROOT, p));
      }
    }
  };
  for (const d of ["app", "components", "lib"]) walk(join(ROOT, d));
  if (/(?<![\w`])fetch\(/.test(readFileSync(join(ROOT, "proxy.ts"), "utf8"))) out.push("proxy.ts");
  return out;
}

describe("one HTTP client (W-shell-23, G-shell-09)", () => {
  const found = callers();

  it("no shell file calls fetch outside the layer: every caller left is another team's, listed with its patch request", () => {
    expect(found.filter((f) => !LAYER.has(f) && !(f in OTHER_TEAMS))).toEqual([]);
  });

  it("the list cannot hide a shell file: each entry names one of the four other console teams and none is a shell path", () => {
    expect(Object.entries(OTHER_TEAMS).filter(([f, team]) => !TEAMS.has(team) || LAYER.has(f) || SHELL_NAMED.some((re) => re.test(f)))).toEqual([]);
    expect(SHELL_NAMED.some((re) => re.test("components/assistant-cards.tsx")) && SHELL_NAMED.some((re) => re.test("components/shell/app-shell.tsx"))).toBe(true);
  });
});

describe("request(): the older layers' raw call, through the shell (W-shell-23)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("two identical plain GETs in flight are one request; each caller reads its own copy", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (calls.push(u), new Response('{"a":1}', { headers: { "content-type": "application/json" } }))));
    const [a, b] = await Promise.all([request("/api/x", { cache: "no-store" }), request("/api/x", { cache: "no-store" })]);
    expect(calls).toEqual(["/api/x"]);
    expect(await a.json()).toEqual({ a: 1 });
    expect(await b.json()).toEqual({ a: 1 });
  });

  it("a write, a GET with its own headers or redirect rule, goes as it is and is never shared", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => (calls.push([u, init]), new Response("{}"))));
    await Promise.all([request("/api/x", { method: "POST", body: "{}" }), request("/api/x", { method: "POST", body: "{}" })]);
    await Promise.all([request("/api/y", { headers: { accept: "text/event-stream" } }), request("/api/y", { headers: { accept: "text/event-stream" } })]);
    await request("/api/assistant", { redirect: "manual" });
    expect(calls.map(([u]) => u)).toEqual(["/api/x", "/api/x", "/api/y", "/api/y", "/api/assistant"]);
    expect(calls[4][1]).toEqual({ redirect: "manual" });
  });
});
