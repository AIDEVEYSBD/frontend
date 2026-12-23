import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The agents of a run in its pop-up, its row in the runs list and its Agents view: one answer of the service, and one line when the app named none. */

const got = vi.hoisted(() => ({ now: {} as { data?: unknown; error?: { text: string } | null } }));
vi.mock("@/components/shell/resource", () => ({ useResource: () => got.now }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));

import { RunBody } from "@/components/assistant-cards";
import { RunAgents } from "@/components/run-agents";
import { InsideView, SubagentLines, SubagentRail } from "@/components/run-subagents";
import { NO_SUBAGENTS, insideRunOf, nested, runAgentsHref } from "@/lib/subagent-flow";
import type { RunCard } from "@/lib/assistant-cards";

const raw = (name: string | null, parent: string | null, over: object = {}) => ({
  name, parent, parent_basis: parent ? "reported" : "not_reported", declared: true, spans: [], model_calls: 1, tool_calls: 1, tokens: 10, cost_usd: 0.5, unpriced_calls: 0, findings: 0, refusals: 0, ...over,
});
const answer = (agents: object[]) => insideRunOf({ run: "r 1", ended: null, agents, totals: { model_calls: 5, tool_calls: 5, cost_usd: 2.5, findings: 2 } });
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const four = answer([raw("sweep", "discovery", { findings: 2 }), raw("discovery", "."), raw("judge", "."), raw("report", null), raw(null, null)]);
const card = { id: "r 1", agent: "desk", agentVersion: null, state: "completed", startedAt: null, finishedAt: null, cost: 2.5, unpriced: 0, toolCalls: 5, refusals: 0, refusalsUnread: "", error: "", result: null, withheld: false, waitingOn: "", useCase: "", external: true, kill: null } satisfies RunCard;
const popup = (r: RunCard) => renderToStaticMarkup(h(RunBody, { r, open: () => {} }));

beforeEach(() => { got.now = { data: four, error: null }; });

describe("a run's agents", () => {
  it("stand once each under the one that started them, the unnamed calls last", () => {
    expect(nested(four).map((x) => [x.agent.name, x.depth])).toEqual([["discovery", 0], ["sweep", 1], ["judge", 0], ["report", 0], [null, 0]]);
    const loop = answer([raw("a", "b"), raw("b", "a")]);
    expect(nested(loop).map((x) => x.agent.name).sort()).toEqual(["a", "b"]);
  });
  it("are in the pop-up with calls, cost, findings, who started each, and the way to the Agents view", () => {
    const html = popup(card);
    expect(html).toContain(`href="${runAgentsHref("r 1").replace("&", "&amp;")}"`);
    expect(text(html)).toContain("4 agents");
    expect(text(html)).toMatch(/sweep Started by discovery .*?1 model call · 1 tool call · \$0\.50 · 2 findings/);
    expect(text(html)).toContain("Not labelled");
    expect(text(html)).not.toContain(NO_SUBAGENTS);
  });
  it("are not asked for in a run Saros itself carried out", () => {
    expect(popup({ ...card, external: false })).not.toContain("data-run-agents");
  });
});

const everywhere = {
  popup: () => popup(card),
  piece: () => renderToStaticMarkup(h(RunAgents, { runId: "r 1", live: false })),
  row: () => renderToStaticMarkup(h(SubagentLines, { runId: "r 1" })),
  rail: () => renderToStaticMarkup(h(SubagentRail, { runId: "r 1", live: false, onOpen: () => {} })),
};

describe("a run whose app named none", () => {
  for (const agents of [[], [raw(null, null)]])
    it(`says so in the same words everywhere (${agents.length} unnamed)`, () => {
      const none = answer(agents);
      got.now = { data: none, error: null };
      for (const draw of Object.values(everywhere)) expect(text(draw())).toContain("No subagents reported by the app");
      const view = text(renderToStaticMarkup(h(InsideView, { run: none, entries: [] })));
      expect(view).toContain("No subagents reported by the app");
      expect(view).not.toContain("Not labelled");
    });
  it("is never what an unread answer says", () => {
    got.now = { error: { text: "the service did not answer" } };
    for (const draw of Object.values(everywhere)) {
      expect(text(draw())).toContain("could not be read");
      expect(text(draw())).not.toContain(NO_SUBAGENTS);
    }
  });
});
