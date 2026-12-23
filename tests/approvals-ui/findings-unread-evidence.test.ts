import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

/* A finding whose stored evidence can't be read is left out by the evidence filter: the list says how many, and how to see them. */

const seen = vi.hoisted(() => ({ query: "", list: {} as Record<string, unknown> }));
vi.mock("@/lib/workloads", async (real) => ({ ...(await real<Record<string, unknown>>()), useWorkloadOffers: () => ({ status: "ready", data: [], error: null, refreshing: false, reload() {} }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(seen.query), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/findings" }));
vi.mock("@/components/drill", async () => ({ ...(await import("./support")), DrillLink: () => null, useDrill: () => ({ open() {} }) }));
vi.mock("@/components/pending", async (real) => ({ ...(await real<Record<string, unknown>>()), useDoor: () => ({ answer: { state: "ok", data: seen.list }, reload() {} }) }));

import { FindingView, FindingsDrill, FindingsView, UnreadEvidence } from "@/components/findings";
import type { Finding, FindingList } from "@/lib/api/pending";
import { html, textOf } from "./support";

const ROW = { id: "f-1", run: "run-1", agent: "scan", workload: "scan", title: "Weak hash", severity: "high", status: "open", evidence: [], evidence_cited: false, created_at: "2026-12-10T10:00:00Z" };
const page = () => textOf(html(createElement(FindingsView)));
const modal = () => textOf(html(createElement(FindingsDrill, { href: `/findings?${seen.query}` })));

beforeEach(() => {
  seen.query = "evidence=none";
  seen.list = { findings: [ROW], total: 1 };
});

describe("findings the evidence filter leaves out", () => {
  it("are counted above the list, on the page and in the modal, with the way to see them", () => {
    seen.list = { findings: [ROW], total: 1, evidence_unreadable: 2 };
    for (const said of [page(), modal()]) {
      expect(said).toContain("2 findings aren't shown: their evidence can't be read.");
      expect(said).toContain("Clear the evidence filter");
      expect(said).toContain("Weak hash");
    }
    seen.list = { findings: [], total: 0, evidence_unreadable: 1 };
    expect(page()).toContain("1 finding isn't shown: its evidence can't be read.");
  });

  it("are not mentioned when there are none, when the service sends no number, or without the filter", () => {
    for (const n of [0, undefined, null, "2"]) {
      seen.list = { findings: [ROW], total: 1, ...(n === undefined ? {} : { evidence_unreadable: n }) };
      expect(page() + modal()).not.toContain("be read");
      expect(page()).not.toContain("Clear the evidence filter");
    }
    seen.query = "";
    seen.list = { findings: [ROW], total: 1, evidence_unreadable: 2 };
    expect(page() + modal()).not.toContain("be read");
  });

  it("the button clears the filter", () => {
    let cleared = 0;
    const line = UnreadEvidence({ list: { findings: [], total: 0, evidence_unreadable: 2 } as FindingList, onShow: () => cleared++ });
    const button = (line as unknown as { props: { children: { props: { onClick?: () => void } }[] } }).props.children[1];
    button.props.onClick?.();
    expect(cleared).toBe(1);
  });
});

it("evidence that can't be read is said in the finding, and offers no journal entry to open", () => {
  const shown = (evidence: unknown[]) => html(createElement(FindingView, { finding: { ...ROW, evidence, evidence_cited: null } as unknown as Finding, onChanged() {} }));
  const bad = shown([{ label: "Evidence stored here can't be read" }]);
  expect(textOf(bad)).toContain("Evidence stored here can't be read");
  expect(textOf(bad)).not.toMatch(/· entry|No evidence cited|cites no evidence/);
  // Filed outside a run with a reference and no label, as the filing door stores it.
  expect(textOf(shown([{ label: "", ref: "src/app.py:7" }]))).toContain("src/app.py:7");
  expect(textOf(shown([{ run: "run-1", entry: "run-1#3", label: "Scan" }]))).toContain("run run-1 · entry run-1#3");
});
