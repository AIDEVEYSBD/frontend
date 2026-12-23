import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * W-shell-78 (fix round 1): the dashboards' cloud findings card draws a failed read with the shared ErrorBlock, so a
 * 503 offers Try again (or the busy countdown when the service sent Retry-After), a 403 offers nothing, and a door
 * that is not served reads "not available on this service yet" with the address. Before, a failure was one red line
 * with no action.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboards",
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ prefetch: () => {}, push: () => {}, replace: () => {} }),
}));

const held: { r: Record<string, unknown> } = { r: {} };
vi.mock("@/components/shell/resource", async (orig) => ({
  ...(await orig<typeof import("@/components/shell/resource")>()),
  useResource: () => held.r,
}));

const failed = (status: number, text: string, extra: Record<string, unknown> = {}) => ({
  status: status === 404 || status === 501 ? "unavailable" : "error",
  data: undefined,
  error: { status, text, method: "GET", path: "/api/security/findings" },
  refreshing: false,
  retryAt: null,
  reload: () => {},
  ...extra,
});

async function draw(r: Record<string, unknown>): Promise<string> {
  held.r = r;
  const { CloudFindingsCard } = await import("@/components/dashboards-parts");
  return renderToStaticMarkup(createElement(CloudFindingsCard, { now: 0 }));
}

describe("the cloud findings card's failure states (W-shell-78)", () => {
  it("a 503 shows the service's sentence and Try again", async () => {
    const html = await draw(failed(503, "No Google Cloud project is set."));
    expect(html).toContain('role="alert"');
    expect(html).toContain("No Google Cloud project is set.");
    expect(html).toContain("Try again");
  });

  it("a security centre this environment has no way to is one neutral line, not a failure and not an empty list", async () => {
    const r = failed(503, "the findings cannot be read: Google Security Command Center could not be reached: TimeoutError: timed out");
    const html = await draw({ ...r, error: { ...r.error, code: "not_connected" } });
    expect(html).toContain("security centre isn’t connected in this environment.");
    expect(html).not.toContain('role="alert"');
    expect(html).not.toMatch(/No cloud security findings|Try again|TimeoutError/);
  });

  it("a 503 with its one automatic retry due shows the countdown, not Try again", async () => {
    const html = await draw(failed(503, "Busy.", { retryAt: Date.now() + 5000 }));
    expect(html).toMatch(/Busy, retrying in \d+ s/);
    expect(html).not.toContain("Try again");
  });

  it("a 403 names the refusal and offers no retry", async () => {
    const html = await draw(failed(403, "You need the view permission."));
    expect(html).toContain("You need the view permission.");
    expect(html).not.toContain("Try again");
    expect(html).not.toContain("<button");
  });

  it("a door that is not served says so, with the address that answered", async () => {
    const html = await draw(failed(404, "no such address"));
    expect(html).toContain("Cloud security findings: not available on this service yet");
    expect(html).toContain("GET /api/security/findings answers 404");
  });
});
