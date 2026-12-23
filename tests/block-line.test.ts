import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const said = vi.hoisted(() => ({ blocked: true, waits: false, given: {} as Record<string, () => void> }));
vi.mock("@/lib/use-session", async (real) => ({ ...(await real<object>()), useSession: () => ({ session: { permissions: ["configure", "view"], roles: [], appRoles: [], sub: "me" }, loaded: true, failure: null, can: () => true }) }));
vi.mock("@/lib/api/l2", async (real) => ({ ...(await real<object>()), listAttached: async () => ({ store: "ok", agents: [{ id: "desk", grants: [], gates: [], limits: {}, screening: {}, blocked: said.blocked, approval: { state: "approved" } }] }) }));
vi.mock("@/lib/waiting", async (real) => ({
  ...(await real<object>()),
  setBlock: vi.fn(async (_k: string, _id: string, on: boolean) => {
    if (!said.waits) said.blocked = on;
    return said.waits ? { waiting: [], change: { id: "c1", state: "pending" } } : {};
  }),
}));

import { AgentPolicy } from "@/components/apps/agent-policy";
import { BlockedLine } from "@/components/apps/record";
import { BlockAsk } from "@/components/apps/unblock";
import { rowOf } from "@/lib/api/onboarding";
import { page } from "./security-ui/harness";

type El = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
function find(node: unknown, is: (e: El) => boolean): El | null {
  if (Array.isArray(node)) return node.reduce<El | null>((f, n) => f ?? find(n, is), null);
  if (!isValidElement(node)) return null;
  const e = node as El;
  return is(e) ? e : find(e.props.children, is);
}

let p: ReturnType<typeof page>;
beforeEach(() => {
  p = page();
  said.waits = false;
});
afterEach(() => p.close());

describe("the red line over a record's tabs", () => {
  for (const blocked of [true, false])
    it(`${blocked ? "an unblock" : "a block"} has the list read again at once, which the line is drawn from`, async () => {
      said.blocked = blocked;
      const onBlocked = vi.fn();
      const onChanged = vi.fn();
      let tree: unknown = null;
      p.mount(() => {
        tree = AgentPolicy({ id: "desk", name: "Desk", retired: false, onChanged, onBlocked });
        return null;
      });
      await p.wait(1);
      const word = blocked ? "Unblock" : "Block";
      act(() => (find(tree, (e) => e.props.children === word)!.props.onClick as () => void)());
      await act(async () => (find(tree, (e) => e.type === BlockAsk)!.props.onGo as (r: string) => void)("why"));
      await p.wait(1);
      expect(onBlocked).toHaveBeenCalledTimes(1);
      expect(onChanged).not.toHaveBeenCalled();
      expect(find(tree, (e) => e.props.children === (blocked ? "Block" : "Unblock"))).not.toBeNull();
    });

  it("names the person, and the email only when there is no name", () => {
    const line = (blocked: Record<string, unknown>) =>
      renderToStaticMarkup(createElement(BlockedLine, { row: { id: "desk", name: "Desk", kind: "agent", attached: { blocked: true }, register: rowOf({ id: "desk", kind: "agent", name: "Desk", blocked }) } as never }));
    expect(line({ reason: "why", by: "ada@x.test", by_name: "Ada", at: "2026-12-23T02:00:00Z" })).toContain("By Ada,");
    expect(line({ reason: "why", by: "ada@x.test", by_name: "", at: "2026-12-23T02:00:00Z" })).toContain("By ada@x.test,");
    expect(rowOf({ id: "desk", kind: "agent", name: "Desk", disconnected: { reason: "r", by: "ada@x.test", by_name: "Ada", at: "" } }).disconnected?.by).toBe("Ada");
  });
});
