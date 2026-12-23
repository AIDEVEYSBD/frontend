import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GrantedToolsTable, grantedTools } from "@/components/granted-tools";
import { TryPolicy } from "@/components/try-policy";
import { SimulatePanel } from "@/components/policy";
import { RefusedList } from "@/components/security/refusals";
import { holdNames } from "@/lib/names";
import { changedFields } from "@/lib/policy";
import { html, textOf } from "./security-ui/harness";

vi.mock("next/navigation", () => ({ usePathname: () => "/policy", useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) }));
afterEach(() => vi.unstubAllGlobals());

describe("the tools external agents are granted", () => {
  const registry = [{ name: "finding.record", server: "builtin", label: "Platform tools", tool: "finding.record", description: "Files a finding", risk: "write" }, { name: "web.fetch", server: "builtin", label: "Platform tools", tool: "web.fetch", description: "", risk: "read" }] as never;
  const agents = [{ id: "b", name: "Bee", grants: ["finding.record"], blocked: true }, { id: "a", name: "", grants: ["finding.record", "gone.tool"], blocked: false }];
  it("names each granted tool once, Saros's own included, with every holder", () => {
    const rows = grantedTools(registry, agents);
    expect(rows.map((r) => [r.name, r.from, r.agents.map((a) => a.name)])).toEqual([["finding.record", "Built in", ["Bee", "a"]], ["gone.tool", "", ["a"]]]);
    const text = textOf(html(createElement(GrantedToolsTable, { rows })));
    expect(text).toContain("Not registered: calls are refused");
    expect(text).not.toContain("web.fetch");
    expect(text).toContain("(blocked)");
  });
});

describe("trying an external agent's policy", () => {
  it("sends only what changed", () => {
    expect(changedFields({ grants: ["a"], gate_at: "write", limits: {} }, { grants: [], gate_at: "write", limits: {} })).toEqual({ grants: [] });
  });
  it("has nothing to try until something changes", () => {
    const button = (proposed: Record<string, unknown>) => html(createElement(TryPolicy, { id: "x", proposed })).match(/<button[^>]*>(?:<[^>]*>)*Try it/)![0];
    expect(button({})).toContain(`aria-disabled="true"`);
    expect(button({ grants: [] })).not.toMatch(/(aria-)?disabled=/);
  });
  it("the policy page's simulator opens on an external agent, with its rules to edit", () => {
    const out = html(createElement(SimulatePanel, { agents: null, attached: { "ext-1": { gate_at: "write" } }, preset: null }));
    expect(out).toContain("An external agent&#x27;s policy");
    expect(out).toContain("gate_at");
  });
  it("an agent is shown by its name, in the simulator and beside a refused call", () => {
    holdNames([{ id: "ext-1", name: "ext-1", title: "Desk agent", label: "ext-1", titleLabel: "Desk agent", kind: "agent", state: "live" } as never]);
    expect(textOf(html(createElement(SimulatePanel, { agents: null, attached: { "ext-1": {} }, preset: null })))).toContain("Desk agent");
    const read = { total: 1, controls: [], entries: [{ id: "1", run: null, at: "", agent: "ext-1", control: "breaker", title: "refused" }] };
    expect(textOf(html(createElement(RefusedList, { read, control: "", onPick: () => {} })))).toContain("Desk agent");
    holdNames([]);
  });
});
