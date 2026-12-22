/**
 * Which "Agents inside" a record offers (`GET /api/subagents`, agentfactory/api/routes/subagents.py), or none. A workload
 * on the register is asked by its id (`?workload=`: the service finds the agent that runs it and says why when none
 * does); an agent known only as an attached or deployed agent is asked by its agent id (`?agent=`). A chatbot or a RAG app
 * on the register may label its calls too. A sign-in app runs nothing here, so none is offered. Pure.
 */
import type { AppRow } from "./rows";

export type InsideOf = { workload: string } | { agent: string };

export function insideOf(r: Pick<AppRow, "id" | "kind" | "register">): InsideOf | null {
  if (r.kind === "declared") return { workload: r.id };
  if (r.kind === "signin") return null;
  if (r.kind !== "agent") return r.register ? { workload: r.id } : null;
  return r.register ? { workload: r.id } : { agent: r.id };
}
