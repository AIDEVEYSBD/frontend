import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));

import { SilenceLine } from "@/components/runs";
import { silenceLine, silenceOf } from "@/lib/silent-run";

const now = Date.parse("2026-12-24T08:00:00Z");
const run = { silent: { since: "2026-12-24T07:47:30Z", closes_at: "2026-12-25T07:52:30Z" } };

describe("a run whose agent has gone quiet", () => {
  it("says since when, and when it closes in the reader's zone", () => {
    expect(silenceLine(silenceOf(run)!, now, "Asia/Kolkata")).toBe("No word from the agent for 12 min. Closes at 25 December 2026, 13:22 IST if it stays quiet.");
    expect(silenceLine({ since: "2026-12-23T13:00:00Z", closesAt: "" }, now)).toBe("No word from the agent for 19 h.");
    expect(silenceLine({ since: "2026-12-24T04:48:00Z", closesAt: "" }, now)).toBe("No word from the agent for 3 h 12 min.");
  });
  it("says nothing while the agent reports, or for an older service", () => {
    expect([silenceOf({ silent: null }), silenceOf({}), silenceOf(null)]).toEqual([null, null, null]);
  });
  it("is drawn in the waiting tone, not as a fault", () => {
    const html = renderToStaticMarkup(h(SilenceLine, { silence: silenceOf(run)! }));
    expect(html).toContain("text-queue");
    expect(html).not.toMatch(/text-(err|warn)/);
  });
});
