import { readAgents, readRegister, type Failed } from "./access-ui";

/** One agent to filter by. */
export interface AgentChoice {
  id: string;
  name: string;
}
export interface AgentChoices {
  agents: AgentChoice[];
  /** The read that failed while the other may have answered: said beside the pick, so a short list is never taken for the whole. */
  failed: Failed | null;
}

/**
 * Every agent to filter by, attached agents (the register, `GET /api/workloads/register`) and those built in Saros
 * (`GET /api/agents`), by name, each once. The list of built agents not being served by this service is not a failure while
 * the register answers: there are then none.
 */
export async function readEveryAgent(): Promise<AgentChoices> {
  const [register, built] = await Promise.all([readRegister(), readAgents()]);
  const by = new Map<string, AgentChoice>();
  if (built.state === "ok") for (const a of built.data) by.set(a.id, { id: a.id, name: a.name || a.id });
  if (register.state === "ok") for (const w of register.data) if (w.kind === "agent") by.set(w.id, { id: w.id, name: w.name });
  const failed = register.state !== "ok" ? register : built.state === "error" ? built : null;
  return { agents: [...by.values()].sort((a, b) => a.name.localeCompare(b.name)), failed };
}
