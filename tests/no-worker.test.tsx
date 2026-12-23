import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));

import { AttentionPanel } from "@/components/attention";
import { needsOf } from "@/components/overview-data";
import { attentionOf } from "@/lib/api/l5";
import { attentionVerb } from "@/lib/gates";

/** The row the service raises while jobs wait and no worker is alive (agentfactory/control/attention.py `_unattended`). */
const sent = (over: Record<string, unknown>) =>
  attentionOf({
    id: "health:workers", kind: "health", severity: 8, rank: 8.01, age_s: 90, since: "2026-12-23T10:00:00Z",
    title: "No worker is running: 1 job waits", detail: "No worker is running", agent: "", run: "", job: "", deadline: null, holds: "", agents: [], runs: [],
    data: { check: "workers", jobs: 1 },
    action: { method: "", path: "/observability/health", body: null, says: "Start a worker; the item leaves when one reports" },
    ...over,
  });
const drawn = (row: ReturnType<typeof sent>) =>
  renderToStaticMarkup(
    h(AttentionPanel, {
      onAnswer: () => false, onOpenRun: () => {}, onNotice: () => {},
      queue: { items: [row], notBuilt: [], truncated: false, error: "", readAt: 0, reload: () => {} },
    }),
  );

describe("no worker is running", () => {
  it("is a health row that opens Platform health", () => {
    const row = sent({});
    expect([row.kind, attentionVerb(row), row.action.href]).toEqual(["health", "Open", "/observability/health"]);
  });
  it("shows how old it is when the service says since when", () => {
    expect(drawn(sent({}))).toMatch(/2m(<!-- -->)? old/);
    expect(needsOf([sent({})], [], 0)[0].age).toBe(90_000);
  });
  it("shows no age to a reader who is not told since when", () => {
    const row = sent({ title: "No worker is running", since: "", age_s: 0, data: { check: "workers" } });
    const html = drawn(row);
    expect(html).toContain("No worker is running");
    expect(html).not.toMatch(/\bold\b/);
    expect(needsOf([row], [], 0)[0].age).toBeNull();
  });
});
