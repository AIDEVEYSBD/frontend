import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";

/* W3-approvals-ui-26: a finding shows `citation_valid` in three distinct states, its `citations` with their verdicts, and
   `verification` and `missing_checks`, fed the finding view I2 serves (results/findings.py `_view`). */

vi.mock("@/lib/workloads", async (real) => ({ ...(await real<Record<string, unknown>>()), useWorkloadOffers: () => ({ status: "ready", data: [], error: null, refreshing: false, reload() {} }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/findings" }));
vi.mock("@/components/drill", async () => ({ ...(await import("./support")), DrillLink: ({ href, children }: { href: string; children: unknown }) => createElement("a", { href }, children as never), useDrill: () => ({ open() {} }) }));

import { FindingView } from "@/components/findings";
import { citationLine, citationState } from "@/components/finding-marks";
import type { Finding } from "@/lib/api/pending";
import { html, textOf } from "./support";

/** The I2 view of one finding: every key `_view` writes, nothing the console invents. */
const served = (extra: Record<string, unknown> = {}): Finding =>
  ({
    id: "f-1",
    run: "run-1",
    agent: "sast",
    workload: "sast",
    title: "SQL injection",
    severity: "high",
    status: "open",
    evidence: [],
    evidence_cited: false,
    workload_version: 3,
    verification: "unverified",
    missing_checks: ["reachability", "exploit replay"],
    citation_valid: null,
    created_at: "2026-12-10T10:00:00Z",
    updated_at: "2026-12-10T10:00:00Z",
    history: [],
    ...extra,
  }) as Finding;

const marks = (markup: string) => [...markup.matchAll(/data-citation="(\w+)"/g)].map((m) => m[1]);

describe("citation_valid", () => {
  it("renders true, false and null as three distinct states; null never as valid", () => {
    const valid = html(createElement(FindingView, { finding: served({ citation_valid: true, citations: [{ store: "policies", source: "pol-1", version: 2, valid: true, reason: "", in_use: 2 }] }), onChanged() {} }));
    const invalid = html(createElement(FindingView, { finding: served({ citation_valid: false, citations: [{ store: "policies", source: "pol-1", version: 1, valid: false, reason: "version 1 of 'pol-1' is superseded; version 2 is in use", in_use: 2 }] }), onChanged() {} }));
    const none = html(createElement(FindingView, { finding: served({ citation_valid: null }), onChanged() {} }));
    expect(marks(valid)).toEqual(["valid"]);
    expect(marks(invalid)).toEqual(["invalid"]);
    expect(marks(none)).toEqual(["none"]);
    expect(textOf(valid)).toContain("Citations hold");
    expect(textOf(invalid)).toContain("Citation not valid");
    expect(textOf(none)).toContain("Cites no knowledge");
    expect(textOf(none)).not.toContain("Citations hold");
    expect(citationState({})).toBeNull();
  });

  it("lists each citation with its verdict, the reason when it does not hold, and a malformed one by what it named", () => {
    const f = served({
      citation_valid: false,
      citations: [
        { store: "policies", source: "pol-1", version: 2, valid: true, reason: "", in_use: 2 },
        { store: "policies", source: "pol-9", version: 1, valid: false, reason: "version 1 of 'pol-9' is superseded; version 2 is in use", in_use: 2 },
        { cited: "pol-x", valid: false, in_use: null, reason: "a knowledge citation names its store, source and version (a whole number)" },
      ],
    });
    const text = textOf(html(createElement(FindingView, { finding: f, onChanged() {} })));
    expect(text).toContain("policies / pol-1 v2: holds");
    expect(text).toContain("policies / pol-9 v1: not valid, version 1 of 'pol-9' is superseded; version 2 is in use (v2 in use)");
    expect(text).toContain("pol-x: not valid, a knowledge citation names its store, source and version (a whole number)");
    expect(citationLine({ cited: { a: 1 }, valid: false })).toBe("A malformed citation: not valid");
  });

  it("shows verification and missing checks from the same view", () => {
    const text = textOf(html(createElement(FindingView, { finding: served(), onChanged() {} })));
    expect(text).toContain("Unverified");
    expect(text).toContain("Missing checks: reachability, exploit replay");
    const verified = textOf(html(createElement(FindingView, { finding: served({ verification: "verified", missing_checks: [] }), onChanged() {} })));
    expect(verified).toContain("Verified");
    expect(verified).not.toContain("Missing checks");
  });
});
