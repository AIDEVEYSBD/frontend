import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

/* W3-approvals-ui-29: the inbox's policy-change dialog tries the change before it is answered, through I2's
   `POST /api/policy/simulate` with `{target: {kind: attached|application, id}, proposed, window}` (10.34), and shows what
   would change and what was skipped. */

vi.mock("@/components/drill", () => import("./support"));

import { openItem, simulatable, simulateChange, simulationBody, simulationOf, SIMULATE_PATH } from "@/lib/api/approvals-ui";
import { GovernanceDialog, SimulationPart } from "@/components/inbox/answer-dialog";
import { html, noop, served, textOf } from "./support";

afterEach(() => vi.unstubAllGlobals());

const change = (kind: string, id: string, proposed: unknown = { max_data_class: "internal" }) =>
  served("policy_change", "pc-1", { subject: { type: kind, id }, detail: { target_kind: kind, target_id: id, proposed } });

/** I2 `_attached`: broker calls of an attached agent's SDK runs. */
const ATTACHED_RESULT = {
  runs: 4,
  calls: 12,
  changed: [{ run: "r-1", entry: "e-3", tool: "crm.export", node: "act", was: "allowed", would_be: "refused", control: "data_class", reason: "confidential is above internal", redacted_args: null }],
  summary: { newly_refused: 1, newly_gated: 0, newly_allowed: 0 },
  target: { kind: "attached", id: "triage-agent" },
  window: { from: "2026-12-04T00:00:00Z", to: "2026-12-11T00:00:00Z" },
  skipped: [{ run: "r-2", entry: "e-1", tool: "crm.read", was: "gated", baseline: "allowed", why: "recorded gated, and decided again ... it comes out allowed" }],
  notes: [],
  excluded: { shadow: 0, no_spec: 0, no_journal: 0 },
  truncated: false,
};
/** I2 `_application`: gateway records of a registered application. */
const APPLICATION_RESULT = {
  runs: 0,
  calls: 30,
  changed: [
    { call: "g-1", at: "2026-12-10T09:00:00Z", path: "/v1/chat/completions", model: "small", was: "allowed", would_be: "refused", control: "model", reason: "the model is not allowed" },
    { call: "g-2", at: "2026-12-10T09:01:00Z", path: "/v1/chat/completions", model: "small", was: "allowed", would_be: "refused", control: "model", reason: null },
  ],
  summary: { newly_refused: 2, newly_gated: 0, newly_allowed: 0 },
  target: { kind: "application", id: "helpdesk" },
  window: { from: "2026-12-04T00:00:00Z", to: "2026-12-11T00:00:00Z" },
  skipped: [],
  notes: [],
  truncated: true,
};

describe("policy change simulation", () => {
  it("is offered only for a workload's policy whose proposal was read", () => {
    expect(simulatable(change("attached", "triage-agent"))).toBe(true);
    expect(simulatable(change("application", "helpdesk"))).toBe(true);
    expect(simulatable(change("guardian", "estate"))).toBe(false);
    expect(simulatable(change("attached", "triage-agent", null))).toBe(false);
    expect(textOf(html(createElement(GovernanceDialog, { item: change("guardian", "estate"), ...noop })))).not.toContain("What it would have done");
    expect(textOf(html(createElement(GovernanceDialog, { item: change("attached", "triage-agent"), ...noop })))).toContain("What it would have done");
  });

  it("posts the target, the change's proposal and the window", async () => {
    const f = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify(ATTACHED_RESULT), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", f);
    const i = change("attached", "triage-agent");
    const r = await simulateChange(i);
    expect(f.mock.calls[0][0]).toBe(SIMULATE_PATH);
    expect(JSON.parse(String((f.mock.calls[0][1] as RequestInit).body))).toEqual({ target: { kind: "attached", id: "triage-agent" }, proposed: { max_data_class: "internal" }, window: "7d" });
    expect(simulationBody(i)).toEqual({ target: { kind: "attached", id: "triage-agent" }, proposed: { max_data_class: "internal" }, window: "7d" });
    expect(r.ok && r.result.changed.length).toBe(1);
  });

  it("posts an application change as an application target (V1-03): an application is never simulated as an attached agent", async () => {
    const f = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify(APPLICATION_RESULT), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", f);
    const r = await simulateChange(change("application", "helpdesk", { models: ["large"] }));
    expect(JSON.parse(String((f.mock.calls[0][1] as RequestInit).body))).toEqual({ target: { kind: "application", id: "helpdesk" }, proposed: { models: ["large"] }, window: "7d" });
    expect(r.ok && r.result.calls).toBe(30);
  });

  it("shows an attached target's changed and skipped calls", () => {
    const t = textOf(html(createElement(SimulationPart, { item: change("attached", "triage-agent"), disabled: false, initial: { ok: true, result: simulationOf(ATTACHED_RESULT) } })));
    expect(t).toContain("Of 12 recorded calls in the last 7 days, 1 would change (1 newly refused); 1 skipped, not rebuilt.");
    expect(t).toContain("crm.export: allowed → refused");
  });

  it("shows an application target's changed gateway calls and that only the latest runs were tried", () => {
    const m = html(createElement(SimulationPart, { item: change("application", "helpdesk"), disabled: false, initial: { ok: true, result: simulationOf(APPLICATION_RESULT) } }));
    expect(textOf(m)).toContain("Of 30 recorded calls in the last 7 days, 2 would change (2 newly refused); only the latest runs were tried.");
    expect(textOf(m)).toContain("/v1/chat/completions: allowed → refused");
    expect([...m.matchAll(/data-changed/g)].length).toBe(2);
  });

  it("says the service's refusal", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "there is no attached agent 'gone'" }), { status: 404, headers: { "content-type": "application/json" } })));
    const r = await simulateChange(change("attached", "gone"));
    expect(r).toEqual({ ok: false, status: 404, message: "there is no attached agent 'gone'" });
    const t = textOf(html(createElement(SimulationPart, { item: change("attached", "gone"), disabled: false, initial: r })));
    expect(t).toContain("Not tried: there is no attached agent 'gone' (404)");
  });

  it("keeps the change's proposal when the dialog opens", async () => {
    const view = { id: "pc-1", target: { kind: "application", id: "helpdesk" }, state: "proposed", proposed: { models: ["large"] }, diff: { summary: "models: small → large" }, effective_at: null, emergency: false };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(view), { status: 200, headers: { "content-type": "application/json" } })));
    const opened = await openItem(served("policy_change", "pc-1", { source_path: "/api/policy/changes/pc-1" }));
    expect(opened.item.detail.proposed).toEqual({ models: ["large"] });
    expect(simulatable(opened.item)).toBe(true);
    expect(simulationBody(opened.item).target).toEqual({ kind: "application", id: "helpdesk" });
  });
});
