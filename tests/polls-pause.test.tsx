import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * W-shell-09 (QJ-P2): Overview's and Dashboards' polls go through useResource, which asks nothing while the tab is
 * hidden (tests/shell-resource.test.ts "polls run while visible, not while hidden"); no timer of their own is left.
 * The reads are recorded here, never sent. The hidden-tab browser count is in reports/w2-shell.md (fix round 1).
 */

const reads = vi.hoisted(() => ({ calls: [] as { path: string | null; opts: unknown }[] }));
vi.mock("@/components/shell/resource", async (orig) => ({
  ...((await orig()) as object),
  useResource: (path: string | null, _read: unknown, opts: unknown) => {
    reads.calls.push({ path, opts });
    return { status: "loading", data: undefined, error: null, refreshing: false, reload: () => {} };
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboards", useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ prefetch() {}, push() {}, replace() {} }) }));

const ROOT = join(__dirname, "..");

function Probe({ use }: { use: () => unknown }) {
  use();
  return null;
}
const draw = (use: () => unknown) => {
  reads.calls = [];
  renderToStaticMarkup(createElement(Probe, { use }));
  return reads.calls;
};

describe("Overview's and Dashboards' polls pause while the tab is hidden (W-shell-09)", () => {
  it("the estate figures are a useResource poll on the window's address", async () => {
    const { useFigures } = await import("@/components/overview-data");
    const tz = `&tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`;
    expect(draw(() => useFigures("7d"))).toEqual([{ path: `/api/estate?window=7d${tz}`, opts: { pollMs: 15_000 } }]);
    expect(draw(() => useFigures("30d", 30_000))).toEqual([{ path: `/api/estate?window=30d${tz}`, opts: { pollMs: 30_000 } }]);
  });

  it("what waits on a person: the inbox and the attention queue, both polled through useResource; the dashboards ask no attention", async () => {
    const { useWaiting } = await import("@/components/overview-data");
    expect(draw(() => useWaiting())).toEqual([
      { path: "/api/approvals", opts: { pollMs: 15_000 } },
      { path: "/api/attention", opts: { pollMs: 15_000 } },
    ]);
    expect(draw(() => useWaiting(30_000, { attention: false }))).toEqual([
      { path: "/api/approvals", opts: { pollMs: 30_000 } },
      { path: null, opts: { pollMs: 30_000 } },
    ]);
  });

  it("the cloud findings card polls through useResource once a minute", async () => {
    const { CloudFindingsCard } = await import("@/components/dashboards-parts");
    reads.calls = [];
    renderToStaticMarkup(createElement(CloudFindingsCard, { now: 0 }));
    expect(reads.calls).toEqual([{ path: "/api/security/findings", opts: { pollMs: 60_000 } }]);
  });

  it("no timer of their own is left in Overview's or Dashboards' files", () => {
    for (const f of ["components/overview.tsx", "components/overview-data.tsx", "components/overview-parts.tsx", "components/dashboards.tsx", "components/dashboards-data.tsx", "components/dashboards-parts.tsx"]) {
      expect(readFileSync(join(ROOT, f), "utf8"), f).not.toMatch(/setInterval\(/);
    }
  });
});
