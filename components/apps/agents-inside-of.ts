/**
 * Which "Agents inside" a record offers (`GET /api/subagents`, agentfactory/api/routes/subagents.py), or none. A workload
 * on the register is asked by its id (`?workload=`: the service finds the agent that runs it and says why when none
 * does); an agent known only as an attached or deployed agent is asked by its agent id (`?agent=`). A chatbot, a RAG app
 * or a sign-in app has no agents inside, so none is offered. Pure.
 */
import type { AppRow } from "./rows";

export type InsideOf = { workload: string } | { agent: string };

export function insideOf(r: Pick<AppRow, "id" | "kind" | "register">): InsideOf | null {
  if (r.kind === "declared") return { workload: r.id };
  if (r.kind !== "agent") return null;
  return r.register ? { workload: r.id } : { agent: r.id };
}
