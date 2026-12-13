import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Approver", email: "approver@example.com", sub: "sso:approver", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure", "approve"] };
  return { ...real, useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});

import { grantedLine, grantsOfServer, leftDestructive, riskApprovalBody, riskPrefill, riskToolsOf, type RiskDecision, type RiskTool } from "@/lib/mcp-registry";
import { RiskApproval, RiskTable, ToolGrant } from "@/components/tool-servers";
import { pinnedToolsOf, toolPrefill } from "@/components/inbox/model";
import type { RegisteredServer } from "@/lib/api/l6";

/** One server of `GET /api/mcp` as the backend answers it (agentfactory/tools/servers/admission.py `listing`): each tool's `granted_to`, cut to what the caller may see. */
const GRANTED = { id: "case-desk", granted_to: { lookup: ["sast", "pentest"], close: ["pentest"], reopen: [] } };

describe("the workloads granted each tool (W-onboarding-12, W3-onboarding-23)", () => {
  it("keys the server's own granted_to by each tool's full name, in order; no granted_to is not read, never none", () => {
    const g = grantsOfServer(GRANTED);
    expect(g).toEqual({ "case-desk.lookup": ["pentest", "sast"], "case-desk.close": ["pentest"], "case-desk.reopen": [] });
    expect(grantsOfServer({ id: "case-desk", granted_to: null })).toBeNull();
    expect(grantsOfServer({ id: "case-desk" })).toBeNull();
  });

  it("reads an empty list as none granted, and an unread one as not read, never as none", () => {
    const g = grantsOfServer(GRANTED);
    expect(grantedLine("case-desk", "lookup", g)).toBe("granted to pentest, sast");
    expect(grantedLine("case-desk", "reopen", g)).toBe("none granted");
    expect(grantedLine("case-desk", "lookup", {})).toBe("none granted");
    expect(grantedLine("case-desk", "lookup", null)).toBe("grants not read");
  });

  it("renders beside each pinned tool", () => {
    const out = renderToStaticMarkup(createElement(ToolGrant, { server: "case-desk", tool: "close", grants: grantsOfServer(GRANTED) }));
    expect(out).toContain('data-granted="case-desk.close"');
    expect(out).toContain("granted to pentest");
    expect(renderToStaticMarkup(createElement(ToolGrant, { server: "case-desk", tool: "reopen", grants: {} }))).toContain("none granted");
  });
});

const SERVER = {
  id: "case-desk",
  pin: {
    digest: "sha256:0163",
    tools: [
      { name: "lookup", description: "Look a case up.", annotations: { readOnlyHint: true }, risk: "read", outbound: true },
      { name: "close", description: "Close a case.", annotations: { destructiveHint: true }, risk: null, outbound: false },
    ],
  },
} as unknown as RegisteredServer;

describe("the one risk table (W-onboarding-25)", () => {
  it("reads a server's pinned tools as rows: the risk set for this pin, unset as empty, the hints as the server's word", () => {
    const tools = riskToolsOf(SERVER);
    expect(tools).toEqual([
      { name: "lookup", description: "Look a case up.", risk: "read", risk_from_hints: "read", outbound: true, hints: ["read-only"] },
      { name: "close", description: "Close a case.", risk: "", risk_from_hints: "destructive", outbound: false, hints: ["destructive"] },
    ]);
  });

  it("starts from the set risks, last approval's marks and the server's class, and builds the body the door takes", () => {
    const tools = riskToolsOf(SERVER);
    const d = riskPrefill(tools, "", ["close"]);
    expect(d).toEqual({ risks: { lookup: "read", close: "" }, outbound: { lookup: true, close: true }, max_data_class: "public" });
    expect(leftDestructive(tools, d)).toBe(1);
    // A tool at write or above already counts as sending outside: only marked read tools are sent.
    expect(riskApprovalBody(d)).toEqual({ risks: { lookup: "read" }, max_data_class: "public", outbound: ["lookup"] });
    expect(riskApprovalBody({ ...d, outbound: {} })).toEqual({ risks: { lookup: "read" }, max_data_class: "public" });
  });

  it("is the inbox's table too: it renders from the inbox's own tool facts (no hints), and a disabled table has no enabled control", () => {
    const facts: RiskTool[] = [{ name: "lookup", description: "", risk: "", risk_from_hints: "read", outbound: false }];
    const value = riskPrefill(facts, "internal");
    const live = renderToStaticMarkup(createElement(RiskTable, { tools: facts, value, onChange: () => {} }));
    expect(live).toContain("Risk of lookup");
    expect(live).toContain("Not set: destructive");
    const off = renderToStaticMarkup(createElement(RiskTable, { tools: facts, value, onChange: () => {}, disabled: true }));
    const open = [...off.matchAll(/<(button|input|select)\b[^>]*>/g)].map((m) => m[0]).filter((t) => !/\sdisabled=""/.test(t));
    expect(open).toEqual([]);
  });

  it("is exported once under the inbox's name too, and takes the inbox's own facts and decision unchanged (W3-onboarding-01)", () => {
    // Since I3 the inbox reads its pinned tools and its decision in the registry's own shapes (components/inbox/model.ts
    // pinnedToolsOf, toolPrefill: RiskTool, RiskDecision) and sends riskApprovalBody (answer-dialog.tsx): one table, no copy.
    // One component, two names: approvals-ui swaps its ToolRisks for RiskApproval with no adapter.
    expect(RiskApproval).toBe(RiskTable);
    const item = { kind: "tool_server" as const, state: "pending", detail: { tools: [{ name: "lookup", description: "Look a case up.", risk: "read", risk_from_hints: "read", outbound: true }, { name: "close", description: "", risk: "", risk_from_hints: "destructive", outbound: false }], max_data_class: "internal" } };
    const facts: RiskTool[] = pinnedToolsOf(item) ?? [];
    expect(facts.map((t) => t.name)).toEqual(["lookup", "close"]);
    const decision: RiskDecision = toolPrefill(item);
    let changed: RiskDecision | null = null;
    const out = renderToStaticMarkup(createElement(RiskApproval, { tools: facts, value: decision, onChange: (d: RiskDecision) => { changed = d; }, disabled: false }));
    expect(out).toContain("Risk of lookup");
    expect(out).toContain("Risk of close");
    expect(changed).toBeNull();
    // The inbox's prefill is the page's own: the registry's riskPrefill over the same tools gives the same decision.
    expect(decision).toEqual(riskPrefill(facts, "internal", []));
    expect(riskApprovalBody(decision).max_data_class).toBe("internal");
  });
});

describe("buttons are solid in the source too (W-onboarding-36)", () => {
  it("no owned page asks for a quiet or outline button", () => {
    const files = ["components/applications.tsx", "components/tool-servers.tsx", "components/peers.tsx", "components/use-cases.tsx", "components/workloads.tsx", "components/onboarding/egress-hosts.tsx", "components/onboarding/wizard.tsx", "components/onboarding/status.tsx", "components/onboarding/record.tsx", "components/onboarding/register.tsx", "components/onboarding/review.tsx", "components/onboarding/steps.tsx", "components/onboarding/gates.tsx"];
    for (const f of files) expect(readFileSync(join(process.cwd(), f), "utf8"), f).not.toMatch(/variant="(quiet|outline|ghost)"/);
  });
});
