import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ToolChangeFacts } from "@/components/tool-changes";
import { ClientFacts } from "@/components/inbox/request-facts";
import { serviceBody } from "@/lib/api/approvals-ui";
import { toolChangesOf } from "@/lib/tool-changes";
import type { InboxItem } from "@/components/inbox/model";

const TOOLS = [{ name: "desk.close_ticket", risk: "read", sends_outside: true, address: "https://desk.example.com/mcp" }];
const html = (v: unknown) => renderToStaticMarkup(<ToolChangeFacts changes={toolChangesOf(v)} />);

describe("what changed since the last approval", () => {
  it("lists each change and the tools as they stand", () => {
    const shown = html({ state: "changed", note: "n", digest: "d", changes: ["desk.close_ticket: risk: was write, now read."], tools: TOOLS });
    expect(shown).toContain("risk: was write, now read.");
    expect(shown).toContain("desk.close_ticket: read, sends data outside (https://desk.example.com/mcp)");
  });
  it("says that nothing changed, and never says so where the last approval is not known", () => {
    expect(html({ state: "same", note: "Nothing changed in its tools or risk level.", digest: "d" })).toContain("Nothing changed");
    const old = html({ state: "not_kept", note: "What its tools were was not kept.", digest: "d", changes: [], tools: TOOLS });
    expect(old).toContain("was not kept");
    expect(old).not.toContain("Nothing changed");
  });
  it("says a tool's server is not registered", () => {
    const shown = html({ state: "same", note: "n", digest: "d", tools: [{ name: "desk.close_ticket", risk: "not registered", sends_outside: false, address: "" }] });
    expect(shown).toContain("desk.close_ticket: its tool server is not registered");
  });
  it("sends what was read with an approval of an agent, and with nothing else", () => {
    const item = { kind: "workload", id: "a", keeps_note: [], detail: { digest: "p", tool_changes: { state: "same", digest: "t" } } } as unknown as InboxItem;
    expect(serviceBody(item, "approve", { mode: "enforce" })).toMatchObject({ digest: "p", tools_digest: "t" });
    expect(serviceBody(item, "reject", { note: "no" })).not.toHaveProperty("tools_digest");
  });
});

it("a sign-in request shows every address it would send people to", () => {
  const shown = renderToStaticMarkup(<ClientFacts client={{ redirect_uris: ["https://a.example.com/cb"], backchannel_logout_uri: "https://a.example.com/out", home_url: "https://a.example.com/" }} />);
  for (const at of ["https://a.example.com/cb", "https://a.example.com/out", "Home page"]) expect(shown).toContain(at);
});
