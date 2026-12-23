/**
 * What an app did, on its own page: figures as served, unknown never shown as zero, hidden content said to be hidden, another app's
 * sub-runs counted only, and no link to a general page or control that changes a record.
 */
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));

import { runRecordOf, type AppCosts } from "@/lib/api/connect-records";
import { OwnAppProvider, runInHref } from "@/lib/own-app";
import type { Finding } from "@/lib/api/pending";
import { CostBody, FindingRows, RunRecord, RunRows } from "@/components/connect/records";
import { OwnApps } from "@/components/connect/own-apps";
import { Owner } from "@/components/access/apps/owner-access";
import { FindingView } from "@/components/findings";

const HIDDEN = { withheld: "needs replay.read" };
const own = (child: ReactNode) => renderToStaticMarkup(h(OwnAppProvider, { value: { id: "one", name: "One", openRun: () => {} } }, child));
const served = (more: object = {}) => ({
  id: "run-1", state: "failed", started_at: "2026-12-01T00:00:00Z", finished_at: null, model: "m", spent: { cost_usd: null, tokens: 12 }, toolCalls: 2,
  journal: { duration_ms: 1500, entries: [{ id: "run-1#1", t: 0, kind: "model.call", title: "model.call", detail: HIDDEN, data: HIDDEN }] },
  result: HIDDEN, error: HIDDEN, content_shown: false, subagents: null, tree: null, findings: [], artifacts: [], ...more,
});

describe("a run on the app's own page", () => {
  it("says content is hidden, and never prints the marker or a cost of zero", () => {
    const html = own(h(RunRecord, { run: runRecordOf(served()), onFinding: () => {} }));
    expect(html).toContain("Prompts, replies and error text are hidden.");
    expect(html).not.toContain("withheld");
    expect(html).toContain("Unknown");
    expect(html).not.toContain("$0");
  });
  it("shows the content to a reader who may see it", () => {
    const html = own(h(RunRecord, { run: runRecordOf(served({ content_shown: true, error: "It broke", result: { ok: 1 } })), onFinding: () => {} }));
    expect(html).toContain("It broke");
    expect(html).toContain("&quot;ok&quot;: 1");
    expect(html).not.toContain("are hidden");
  });
  it("counts another app's sub-runs and names none", () => {
    const run = { ...runRecordOf(served()), otherApps: 2 };
    expect(own(h(RunRecord, { run, onFinding: () => {} }))).toContain("2 sub-runs belong to another app and are not shown.");
  });
  it("refuses an answer that is no record", () => {
    expect(() => runRecordOf({ id: "run-1" })).toThrow("without its record");
  });
  it("tells an app that never ran from a search with no match", () => {
    expect(own(h(RunRows, { rows: [], narrowed: false, onOpen: () => {} }))).toContain("has not run yet");
    expect(own(h(RunRows, { rows: [], narrowed: true, onOpen: () => {} }))).toContain("No run of this app matches.");
  });
});

const finding = { id: "f-1", workload: "one", agent: "one", run: "run-1", severity: "high", status: "new", title: "Found it", summary: "All of it", created_at: "2026-12-01T00:00:00Z", evidence: [{ run: "run-1", entry: "run-1#1", label: "The call" }], history: [] } as unknown as Finding;

describe("a finding on the app's own page", () => {
  it("is shown whole, with no link and no way to change it", () => {
    const html = own(h(FindingView, { finding, onChanged: () => {} }));
    expect(html).toContain("All of it");
    expect(html).toContain("The call");
    expect(html).toContain(">One<");
    expect(html).not.toContain("href=");
    expect(html).not.toContain("Change status");
  });
  it("still changes on the general page", () => {
    expect(renderToStaticMarkup(h(FindingView, { finding, onChanged: () => {} }))).toContain("Change status");
  });
  it("lists the severe first", () => {
    const html = own(h(FindingRows, { findings: [{ ...finding, id: "f-2", severity: "low", title: "Small" }, finding] as Finding[], narrowed: false, onOpen: () => {} }));
    expect(html.indexOf("Found it")).toBeLessThan(html.indexOf("Small"));
  });
});

describe("cost, links and the owner's role", () => {
  const spent = { calls: 3, tokens_in: 10, tokens_out: 5, cost_usd: null, unpriced_calls: 3 };
  it("shows an unpriced cost as unknown and says what is left out", () => {
    const html = own(h(CostBody, { costs: { window: "30d", totals: { ...spent, runs: 1 }, by_model: [{ ...spent, model: "m", label: "" }], by_person: [{ ...spent, sub: "", name: "No person", email: "" }], series: { bucket: "day", points: [] } } as AppCosts }));
    expect(html).toContain("3 calls used a model with no price and are not in the cost.");
    expect(html).toContain("Unknown");
  });
  it("reads a run only from the runs address", () => {
    expect(runInHref("/runs?id=run%201&entry=x")).toBe("run 1");
    expect(runInHref("/findings?id=f-1")).toBe("");
  });
  it("links a person to their own apps' pages, and says nothing without one", () => {
    expect(renderToStaticMarkup(h(OwnApps, { apps: [{ ref: "one", name: "One", kind: "Agent" }] as never }))).toContain('href="/connect/one"');
    expect(renderToStaticMarkup(h(OwnApps, { apps: [] }))).toBe("");
  });
  it("offers the app's roles to who may give one, and never picks", () => {
    const w = { app: "desk", label: "Desk", why: "the app has several roles", at: "", owner: { user_id: "u", name: "Ana", email: "" }, roles: [{ name: "a", label: "A" }, { name: "b", label: "B" }] };
    const html = renderToStaticMarkup(h(Owner, { w, may: true, first: true, onSent: () => {} }));
    expect(html).toContain("Choose a role");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Give access/);
    expect(renderToStaticMarkup(h(Owner, { w, may: false, first: true, onSent: () => {} }))).not.toContain("Give access");
  });
});

describe("the agents of a run on the app's own page", () => {
  const agent = (name: string | null, parent: string | null) => ({ name, parent, parent_basis: parent ? "reported" : "not_reported", model_calls: 2, tool_calls: 0, tokens: 4, cost_usd: 0.1, findings: 0 });
  const drawn = (agents: object[]) => own(h(RunRecord, { run: runRecordOf(served({ subagents: { run: "run-1", agents, totals: { model_calls: 4, cost_usd: 0.2 } } })), onFinding: () => {} }));
  it("stand in full in the pop-up, with who started each", () => {
    const html = drawn([agent("discovery", "."), agent("sweep", "discovery")]);
    expect(html).toContain("<table");
    expect(html).toContain("2 agents in this run");
    expect(html).toContain("Started by discovery");
  });
  it("say so when the app named none", () => {
    for (const none of [[], [agent(null, null)]]) expect(drawn(none)).toContain("No subagents reported by the app");
  });
});
