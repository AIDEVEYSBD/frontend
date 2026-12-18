import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { REDIRECTS, resolve } from "@/components/shell/nav";

/**
 * W3-shell-04: the native agent development pages left the console in Wave 3 (CONTRACTS §8, §9.6). Each old address is a
 * redirect to the Workloads register that keeps its query; the modules only those pages drew are gone; no console file
 * links to a deleted page except through such a redirect.
 */

const ROOT = join(__dirname, "..");
const RETIRED = ["/agents", "/agent", "/templates", "/lifecycle", "/builder", "/design", "/workflows"];
const DELETED_MODULES = ["components/agent-config.tsx", "components/agent-document.tsx", "components/agents-list.tsx", "components/unread-fields.tsx"];

/** Runs a page's default export and returns where its redirect() sends the browser. */
async function landing(path: string, searchParams: Record<string, string | string[]>): Promise<string> {
  const page = (await import(/* @vite-ignore */ join(ROOT, "app", path, "page.tsx"))).default as (p: { searchParams: Promise<Record<string, string | string[]>> }) => Promise<unknown>;
  try {
    await page({ searchParams: Promise.resolve(searchParams) });
  } catch (e) {
    const digest = String((e as { digest?: string }).digest ?? "");
    if (digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2];
    throw e;
  }
  throw new Error(`${path} rendered instead of redirecting`);
}

describe("retired native addresses redirect to the Workloads register (W3-shell-04)", () => {
  it.each(RETIRED)("%s lands on /workloads, keeping its query", async (path) => {
    expect(await landing(path, {})).toBe("/workloads");
    // An agent named by id lands on its record on Apps and agents (row 6, 2026-12-18): /workloads?id= is a workload's
    // set-up page, which said "No such workload" for any agent the workloads door does not offer.
    const named = path === "/agent" || path === "/agents" ? "/workloads/triage" : "/workloads?id=triage&tab=a&tab=b";
    expect(await landing(path, { id: "triage", tab: ["a", "b"] })).toBe(named);
    expect(REDIRECTS.find((r) => r.path === path)?.to).toBe("/workloads");
  });

  it("each retired address is in no area and no outside list (the sidebar and the breadcrumb never name it)", () => {
    for (const path of RETIRED) expect(resolve(path, new URLSearchParams(), "").kind, path).toBe("none");
  });

  it("the modules only those pages drew are deleted", () => {
    for (const f of DELETED_MODULES) expect(existsSync(join(ROOT, f)), f).toBe(false);
  });

  it("no console file links to a retired address except one that redirects", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx?|mjs)$/.test(name)) files.push(p);
      }
    };
    for (const d of ["app", "components", "lib"]) walk(join(ROOT, d));
    const link = /["'`](\/(?:agents|agent|templates|lifecycle|builder|design|workflows))(?=[?"'`/#$])/g;
    const linked = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, "utf8").matchAll(link)) linked.add(m[1]);
    // Something still links to some of them (the redirects exist for exactly that); every one it links to redirects.
    expect(linked.size).toBeGreaterThan(0);
    for (const path of linked) {
      expect(RETIRED, path).toContain(path);
      expect(readFileSync(join(ROOT, "app", path, "page.tsx"), "utf8"), path).toMatch(/redirect\((?:id \? recordHref\(id\) : )?keptQuery\("\/workloads"/);
    }
  });
});
