import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

/* W-approvals-ui-C-02, W3-approvals-ui-04: a tool server whose pinned list changed after an approval opens the one risk
   table (components/tool-servers.tsx `RiskTable`) with the last approval's data class and outbound marks, from the
   item's served `detail`, and Approve sends those values bound to the registration digest read when it opened. */

import { GovernanceDialog } from "@/components/inbox/answer-dialog";
import { ToolRisks } from "@/components/inbox/tool-risks";
import { RiskTable } from "@/components/tool-servers";
import { pinnedToolsOf, serviceItems, toolPrefill, type InboxItem } from "@/components/inbox/model";
import { riskApprovalBody } from "@/lib/mcp-registry";
import { answerItem } from "@/lib/api/approvals-ui";
import { button, html, noop, textOf } from "./support";
import { TOOL_SERVER } from "./i2-inbox";

afterEach(() => vi.unstubAllGlobals());

/** The served item, with the registration digest `openItem` lays on it from `GET /api/mcp`. */
const opened = (): InboxItem => {
  const [i] = serviceItems([TOOL_SERVER]);
  return { ...i, detail: { ...i.detail, registration_digest: "sha256:reg" } };
};

/** The `<input type="checkbox">` for a tool's outbound mark: whether it is ticked and whether it can be changed. */
function outboundBox(markup: string, tool: string): { checked: boolean; disabled: boolean } | undefined {
  const m = markup.match(new RegExp(`<input[^>]*aria-label="${tool} sends data outside"[^>]*>`));
  return m ? { checked: /\schecked=""/.test(m[0]), disabled: /\sdisabled=""/.test(m[0]) } : undefined;
}

describe("the inbox's risk table is the tool server page's (W3-approvals-ui-04)", () => {
  it("is the same component, and shows the server's hints in words", () => {
    expect(ToolRisks).toBe(RiskTable);
    const tools = pinnedToolsOf(opened())!;
    expect(tools.map((t) => [t.name, t.description, t.risk, t.hints])).toEqual([
      ["close_ticket", "Close one ticket, now with a reason.", "", ["destructive"]],
      ["lookup_ticket", "Read one ticket by id.", "", ["read-only", "idempotent"]],
    ]);
    const m = html(createElement(ToolRisks, { tools, value: toolPrefill(opened()), onChange() {} }));
    expect(textOf(m)).toContain("read-only, idempotent");
    expect(textOf(m)).not.toContain("[object Object]");
  });
});

describe("a tool server whose registration digest was not read (W-approvals-ui-C-01)", () => {
  it("offers no Approve that could never be sent, and says why in one line", () => {
    const [i] = serviceItems([TOOL_SERVER]);
    const m = html(createElement(GovernanceDialog, { item: { ...i, detail: { ...i.detail, registration_unread: "the registry did not answer" } }, ...noop }));
    expect(button(m, "Approve, 2 left destructive")?.disabled).toBe(true);
    expect(textOf(m)).toContain("Its registration as shown was not read (the registry did not answer); approve it on its page.");
  });
});

describe("the changed-list risk dialog, facts from the served detail", () => {
  it("opens with the last approval's data class and outbound marks, and both changed tools unset (counted destructive)", () => {
    const i = opened();
    expect(toolPrefill(i)).toEqual({ risks: { close_ticket: "", lookup_ticket: "" }, outbound: { close_ticket: false, lookup_ticket: true }, max_data_class: "confidential" });
    const m = html(createElement(GovernanceDialog, { item: i, ...noop }));
    expect(textOf(m.match(/<button[^>]*aria-label="Most sensitive data the server may be sent"[^>]*>([\s\S]*?)<\/button>/)?.[1] ?? "")).toBe("confidential");
    expect(button(m, "Approve, 2 left destructive")?.disabled).toBe(false);
    expect(textOf(m)).toContain("tools.example.test:8621");
    expect(textOf(m)).toContain("sha256:new");
  });

  it("ticks lookup_ticket's outbound box once its risk is read, and Approve sends those values bound to the digests shown", async () => {
    const i = opened();
    const decided = { ...toolPrefill(i), risks: { close_ticket: "destructive", lookup_ticket: "read" } };
    const m = html(createElement(ToolRisks, { tools: pinnedToolsOf(i)!, value: decided, onChange() {}, disabled: false }));
    expect(outboundBox(m, "lookup_ticket")).toEqual({ checked: true, disabled: false });
    expect(textOf(m)).toContain("yes, marked");
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      posts.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ result: {} }), { status: 200, headers: { "content-type": "application/json" } });
    });
    await answerItem(i, "approve", { note: "", tool: riskApprovalBody(decided) });
    expect(posts).toEqual([
      { decision: "approve", risks: { close_ticket: "destructive", lookup_ticket: "read" }, max_data_class: "confidential", outbound: ["lookup_ticket"], registration_digest: "sha256:reg", digest: "sha256:new" },
    ]);
  });
});
