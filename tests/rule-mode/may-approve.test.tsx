import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Who may approve, on every page that draws Approve: the service's own answer from the Approvals inbox, never the console's
 * reading of who registered it. With the second-person setting off the service lets the registrant approve; with it on it does not.
 */

const ME = "admin@example.com";
const net = vi.hoisted(() => ({ items: undefined as unknown[] | undefined, error: null as { text: string } | null, asked: [] as (string | null)[] }));
vi.mock("@/components/shell/resource", async (real) => ({
  ...(await real<typeof import("@/components/shell/resource")>()),
  useResource: (path: string | null) => {
    net.asked.push(path);
    return { status: net.items ? "ready" : net.error ? "error" : "loading", data: path && net.items ? { items: net.items } : undefined, error: net.error, refreshing: false, reload: () => {} };
  },
}));
vi.mock("@/lib/use-session", async (real) => ({
  ...(await real<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { name: "Admin", email: ME, sub: "s-1", permissions: ["view", "configure", "approve"] }, loaded: true, can: () => true, signOut: async () => {} }),
}));

import { PeerRow } from "@/components/peers";
import { ServerRow } from "@/components/tool-servers";
import { useMayApprove, whyNotAdmit, whyNotApprove } from "@/lib/may-answer";
import { recordsView, StatusScreen, withInboxAnswer } from "@/components/onboarding/status";
import { ChangeDetail } from "@/components/policy";
import { ConnectionActions } from "@/components/model-connections";
import { serverOf } from "@/lib/api/l6";
import { peerOf } from "@/lib/api/l7b";
import { policyChangeOf } from "@/lib/api/l9";
import type { Kind } from "@/components/inbox/model";

const SAID = "you attached 'triage' or changed its policy, so a second person approves it";
const item = (kind: string, id: string, off: boolean) => ({ kind, id, can_answer: !off, why_not: off ? SAID : null, nobody_can_answer: false, nobody_why: null });
const read = (items?: unknown[], error: string | null = null) => ({ data: items ? { items } : undefined, error: error === null ? null : ({ text: error } as never) });
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const approve = (out: string) => /<button[^>]*>Approve/.exec(out)?.[0] ?? "";
const isOff = (b: string) => /disabled=""|aria-disabled="true"/.test(b);

beforeEach(() => {
  net.items = undefined;
  net.error = null;
  net.asked = [];
});

describe("may this person approve it, as the service says", () => {
  it("the registrant may with the setting off, and may not with it on", () => {
    expect(whyNotApprove(read([item("workload", "triage", false)]), "workload", "triage")).toBe("");
    expect(whyNotApprove(read([item("workload", "triage", true)]), "workload", "triage")).toBe("You attached 'triage' or changed its policy, so a second person approves it.");
  });

  it("says who can when the service's reason does not, and that nobody can when nobody can", () => {
    expect(whyNotApprove(read([{ ...item("workload", "x", true), why_not: "needs the 'configure' permission" }]), "workload", "x")).toBe("Needs the 'configure' permission. Another platform admin can approve it.");
    const none = whyNotApprove(read([{ ...item("workload", "x", true), nobody_can_answer: true, nobody_why: "nobody can answer this item: 1 person holds a role today, and none of them may answer it" }]), "workload", "x");
    expect(none).toMatch(/Nobody can approve it now: 1 person holds a role today/);
    expect(none).not.toMatch(/Another platform admin can/);
    const once = whyNotApprove(read([{ ...item("workload", "x", true), nobody_can_answer: true, nobody_why: `nobody can answer this item: 1 person holds a role today, and none of them may answer it: ${SAID}` }]), "workload", "x");
    expect(once).toBe("You attached 'triage' or changed its policy, so a second person approves it. Nobody can approve it now: 1 person holds a role today, and none of them may answer it.");
  });

  it("is off, with the reason, while it is read, when it cannot be read and when it is not listed", () => {
    expect(whyNotApprove(read(), "workload", "x")).toBe("Checking whether you may approve it.");
    expect(whyNotApprove(read(undefined, "503"), "workload", "x")).toContain("503");
    expect(whyNotApprove(read([]), "workload", "x")).toMatch(/does not list it/);
  });

  it("asks the inbox for that kind only, and only while something waits", () => {
    const Ask = ({ kind, waiting }: { kind: Kind; waiting: boolean }) => createElement("i", null, useMayApprove(kind, waiting)("x"));
    html(createElement(Ask, { kind: "workload", waiting: false }));
    html(createElement(Ask, { kind: "model_connection", waiting: true }));
    expect(net.asked).toEqual([null, "/api/inbox?kind=model_connection"]);
  });
});

describe("each page follows it for something this person registered", () => {
  const w = { id: "triage", name: "Triage", key_prefix: "", policy_digest: "sha256:abc", approval: { state: "awaiting_approval", proposed_by: [ME] } } as never;
  const status = (off: boolean) => html(createElement(StatusScreen, { kind: "agent", id: "triage", view: withInboxAnswer(recordsView("agent", w, null, ME), read([item("workload", "triage", off)])), error: "", notFound: "", readings: {}, inboxError: "", appApproval: "record", reload: () => {} }));

  it("the onboarding status page", () => {
    expect(isOff(approve(status(false)))).toBe(false);
    expect(isOff(approve(status(true)))).toBe(true);
    expect(status(true)).toContain("so a second person approves it.");
  });

  it("a policy change", () => {
    const seen = JSON.parse(readFileSync("tests/fixtures/l9-captures.json", "utf8"))["propose.pending"].body;
    const change = policyChangeOf({ ...seen, id: "pc-1", proposed_by: `Admin <${ME}>` });
    const draw = (off: boolean) => {
      net.items = [item("policy_change", "pc-1", off)];
      return html(createElement(ChangeDetail, { change }));
    };
    expect(isOff(approve(draw(false)))).toBe(false);
    expect(isOff(approve(draw(true)))).toBe(true);
  });

  it("a model connection", () => {
    const c = { id: "m", state: "proposed", source: "console", proposed_by: `Admin <${ME}>` } as never;
    const draw = (barred: string) => html(createElement(ConnectionActions, { c, barred, busy: false, onOpen: () => {}, onApprove: () => {} }));
    expect(isOff(approve(draw("")))).toBe(false);
    expect(isOff(approve(draw("You proposed it, so another platform admin approves it.")))).toBe(true);
  });

  it("a peer and a tool server", () => {
    const me = { name: "Admin", email: ME, sub: "s-1", roles: ["platform_admin"] };
    const by = `Admin <${ME}>`;
    const peer = { ...peerOf({ id: "p", label: "P", url: "https://peer.example/a2a", secret_name: "vault-name", status: "pending", added_by: by, card: { digest: "sha256:x", at: "", card: { name: "P" } } }), signed_by: { kid: "k1", alg: "ES256", fingerprint: "sha256:abcdef0123456789", thumbprint: "abcdef0123456789", key: "abcdef0123456789" } } as never as Parameters<typeof PeerRow>[0]["peer"];
    const server = serverOf({ id: "t", label: "T", url: "https://tools.example.com/mcp", status: "pending", added_by: by, pin: { digest: "sha256:pin", tools: [], at: "" } }) as never as Parameters<typeof ServerRow>[0]["server"];
    const draw = (kind: "peer" | "tool_server", off: boolean) => {
      net.items = [item(kind, (kind === "peer" ? peer : server).id, off)];
      return kind === "peer" ? html(createElement(PeerRow, { peer, twoPerson: false, me, onChanged: () => {} })) : html(createElement(ServerRow, { server, twoPerson: false, me, onChanged: () => {} }));
    };
    for (const kind of ["peer", "tool_server"] as const) {
      expect(isOff(approve(draw(kind, false))), kind).toBe(false);
      expect(isOff(approve(draw(kind, true))), kind).toBe(true);
      expect(draw(kind, true), kind).toContain("so a second person approves it.");
    }
  });

  it("a connector's rule: the row's own answer; without one, the author is told another admin admits it", () => {
    const rule = { by: { sub: "s-1" } };
    expect(whyNotAdmit({ rule, can_answer: true, why_not: null }, "s-1")).toBe("");
    expect(whyNotAdmit({ rule, can_answer: false, why_not: "you wrote this rule, so another person must admit it" }, "s-1")).toBe("You wrote this rule, so another person must admit it.");
    expect(whyNotAdmit({ rule }, "s-1")).toMatch(/another platform admin must admit it/);
    expect(whyNotAdmit({ rule }, "s-2")).toBe("");
  });

  it("no page compares names itself: the agents list, the agent's policy and the connections take the inbox's answer", () => {
    for (const [file, kind] of [["attached-agents.tsx", "workload"], ["apps/agent-policy.tsx", "workload"], ["model-connections.tsx", "model_connection"], ["policy.tsx", "policy_change"], ["peers.tsx", "peer"], ["tool-servers.tsx", "tool_server"]]) {
      const src = readFileSync(`components/${file}`, "utf8");
      expect(src, file).toContain(`useMayApprove("${kind}"`);
      expect(src, file).not.toMatch(/proposedByMe|useIsMe|proposed_by \?\? \[\]\)\.some/);
    }
  });
});
