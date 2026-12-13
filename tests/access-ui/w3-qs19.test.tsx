import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { JobsAnswer, readJobs } from "@/components/jobs";

/**
 * W3-access-ui-13 (QS-19): at I2 the backend mounts `GET /api/queue/jobs` as a not-built route that answers 501
 * (tests/security/test_console.py names components/jobs.tsx for it). The jobs list reads that 501 as not available,
 * stops asking, and turns its filters off, which is what QS-19 asks of a page over a missing door.
 */

const ROOT = path.join(__dirname, "..", "..");
afterEach(() => vi.unstubAllGlobals());

describe("W3-access-ui-13: the jobs list over the queue's not-built door", () => {
  it("W3-access-ui-13: a 501 from GET /api/queue/jobs reads as not available, not as an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "not built yet", code: "not_built" }), { status: 501, headers: { "content-type": "application/json" } })));
    const r = await readJobs({ limit: 50 });
    expect(r).toEqual({ state: "unavailable", method: "GET", path: "/api/queue/jobs", status: 501 });
    expect(renderToStaticMarkup(createElement(JobsAnswer, { read: r })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).toBe(
      "Not available on this service yet GET /api/queue/jobs answered 501",
    );
  });

  it("W3-access-ui-13: on that answer the list stops polling and its status and agent filters are disabled", () => {
    const src = readFileSync(path.join(ROOT, "components/jobs.tsx"), "utf8");
    expect(src).toMatch(/const unserved = read\?\.state === "unavailable";/);
    expect(src).toMatch(/if \(unserved\) return;\s*const id = setInterval/);
    expect(src.match(/disabled=\{unserved\}/g)?.length).toBe(2);
  });

  it("W3-access-ui-13: Explain calls the served GET /api/authz/explain, no other address", () => {
    const src = readFileSync(path.join(ROOT, "lib/api/access-ui.ts"), "utf8");
    expect(src).toMatch(/explain: \{ method: "GET", path: "\/api\/authz\/explain" \}/);
  });
});

describe("W3-access-ui-12 (browser pass): the transcript's refusals filter names the errors it holds", () => {
  it("W3-access-ui-12: the family that gathers denied, contract.breach and error is labelled Refused and errors", async () => {
    const { FILTERS } = await import("@/components/runs");
    const fam = FILTERS.find((f) => f.id === "refused");
    expect(fam?.kinds).toEqual(["denied", "contract.breach", "error"]);
    expect(fam?.label).toBe("Refused and errors");
  });
});
