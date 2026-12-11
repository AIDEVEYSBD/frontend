import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";

vi.mock("@/components/drill", () => import("./support"));

/* W-approvals-ui-C-02: a tool server whose pinned list changed after an approval opens its risk dialog with the last
   approval's data class and outbound marks, whether its facts come from the service's `detail` or from today's
   `GET /api/mcp` read, and Approve sends those values. */

import { GovernanceDialog } from "@/components/inbox/answer-dialog";
import { ToolRisks } from "@/components/inbox/tool-risks";
import { pinnedToolsOf, toolApprovalBody, toolPrefill, toolServerFacts, withFacts, type InboxItem } from "@/components/inbox/model";
import { answerItem } from "@/lib/api/approvals-ui";
import { button, html, noop, served, textOf } from "./support";

afterEach(() => vi.unstubAllGlobals());

const TOOLS = [
  { name: "close_ticket", description: "Close one ticket, now with a reason.", risk: null, risk_from_hints: "destructive", outbound: false },
  { name: "lookup_ticket", description: "Read one ticket by id.", risk: null, risk_from_hints: "read", outbound: false },
];

/** Today's read: the item from `GET /api/inbox`, its facts from `GET /api/mcp` laid under it. */
const fromList = (): InboxItem =>
  withFacts(
    [served("tool_server", "desk", { decisions: ["approve", "request_changes"] })],
    toolServerFacts([
      {
        id: "desk",
        label: "Service desk tools",
        status: "changed",
        max_data_class: "confidential",
        credentials_waiting: false,
        registration_digest: "sha256:reg",
        pin: { digest: "sha256:new", tools: TOOLS },
        approvals: [{ by: "Second Admin <second.admin@example.com>", at: "2026-12-10T05:37:16.177Z", digest: "sha256:old", outbound: ["lookup_ticket"], max_data_class: "confidential" }],
      },
    ]),
  )[0];

/** The service's own `detail` (approvals W-approvals-81), with no list read under it. */
const fromDetail = (): InboxItem =>
  served("tool_server", "desk", {
    decisions: ["approve", "request_changes"],
    detail: { credentials_waiting: false, registration_digest: "sha256:reg", digest: "sha256:new", tools: TOOLS, max_data_class: "confidential", last_outbound: ["lookup_ticket"] },
  });

/** The `<input type="checkbox">` for a tool's outbound mark: whether it is ticked and whether it can be changed. */
function outboundBox(markup: string, tool: string): { checked: boolean; disabled: boolean } | undefined {
  const m = markup.match(new RegExp(`<input[^>]*aria-label="${tool} sends data outside"[^>]*>`));
  return m ? { checked: /\schecked=""/.test(m[0]), disabled: /\sdisabled=""/.test(m[0]) } : undefined;
}

describe("a tool server whose registration digest was not read (W-approvals-ui-C-01)", () => {
  it("offers no Approve that could never be sent, and says why in one line", () => {
    const i = served("tool_server", "desk", { decisions: ["approve", "request_changes"], detail: { credentials_waiting: false, digest: "sha256:new", tools: TOOLS, max_data_class: "confidential" } });
    const m = html(createElement(GovernanceDialog, { item: i, ...noop }));
    expect(button(m, "Approve, 2 left destructive")?.disabled).toBe(true);
    expect(textOf(m)).toContain("Its registration as shown was not read; approve it on its page.");
  });
});

describe.each([
  ["today's list read", fromList],
  ["the service's detail", fromDetail],
])("the changed-list risk dialog, facts from %s", (_, item) => {
  it("opens with the last approval's data class, and both changed tools unset (counted destructive)", () => {
    const i = item();
    expect(toolPrefill(i)).toEqual({ risks: { close_ticket: "", lookup_ticket: "" }, outbound: { close_ticket: false, lookup_ticket: true }, max_data_class: "confidential" });
    const m = html(createElement(GovernanceDialog, { item: i, ...noop }));
    expect(textOf(m.match(/<button[^>]*aria-label="Most sensitive data the server may be sent"[^>]*>([\s\S]*?)<\/button>/)?.[1] ?? "")).toBe("confidential");
    expect(button(m, "Approve, 2 left destructive")?.disabled).toBe(false);
  });

  it("ticks lookup_ticket's outbound box once its risk is read, and Approve sends those values bound to the digests shown", async () => {
    const i = item();
    const decided = { ...toolPrefill(i), risks: { close_ticket: "destructive", lookup_ticket: "read" } };
    const m = html(createElement(ToolRisks, { tools: pinnedToolsOf(i)!, value: decided, onChange() {}, disabled: false }));
    expect(outboundBox(m, "lookup_ticket")).toEqual({ checked: true, disabled: false });
    expect(textOf(m)).toContain("yes, marked");
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      posts.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ result: {} }), { status: 200, headers: { "content-type": "application/json" } });
    });
    await answerItem(i, "approve", { note: "", tool: toolApprovalBody(decided) });
    expect(posts).toEqual([
      { decision: "approve", risks: { close_ticket: "destructive", lookup_ticket: "read" }, max_data_class: "confidential", outbound: ["lookup_ticket"], registration_digest: "sha256:reg", digest: "sha256:new" },
    ]);
  });
});
