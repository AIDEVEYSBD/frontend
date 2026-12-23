import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const { got, take } = vi.hoisted(() => {
  const got = { props: null as null | { onChanged: () => void; onBlocked: () => void } };
  return { got, take: (p: never) => ((got.props = p), null) };
});
vi.mock("@/components/apps/agent-policy", () => ({ AgentPolicy: take }));
vi.mock("@/components/application-dashboard", () => ({ ApplicationDashboard: take }));

import { RecordTabs } from "@/components/apps/record";
import { rowOf } from "@/lib/api/onboarding";

/** A block must read the list again now; any other change there waits for the record to close, so a retired one does not vanish under its reader. */
for (const [kind, tab] of [["agent", "policy"], ["application", "policy"], ["application", "overview"]] as const)
  it(`${kind}, ${tab}: a block reads the list again, another change does not`, () => {
    const list = vi.fn();
    const soft = vi.fn();
    const register = rowOf({ id: "desk", kind, name: "Desk", approval: { state: "approved" } });
    const row = { id: "desk", name: "Desk", kind, halves: { register: "ok", policy: "ok" }, register, attached: kind === "agent" ? {} : null, application: kind === "application" ? { id: "desk", source: "application" } : null } as never;
    renderToStaticMarkup(createElement(RecordTabs, { row, tab, onTab: () => {}, onChanged: list, onSoftChange: soft }));
    got.props!.onChanged();
    expect([list.mock.calls.length, soft.mock.calls.length]).toEqual([0, 1]);
    got.props!.onBlocked();
    expect(list).toHaveBeenCalledTimes(1);
  });
