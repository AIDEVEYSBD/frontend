"use client";

import { useState } from "react";
import { listAgents, type AgentSummary } from "@/lib/api/l2";

/**
 * The agents a person may offer to peers, read only when the offer picker is opened (`open`), never on page load: a
 * reader of the peer registry who offers nothing costs no `GET /api/agents` (W-shell-23, W3-onboarding-05). A failed
 * read is kept as the service's sentence; opening again reads again.
 */
export function useOfferPicker(): { picking: boolean; agents: AgentSummary[] | null; agentsError: string; open: () => Promise<void> } {
  const [picking, setPicking] = useState(false);
  const [agents, setAgents] = useState<AgentSummary[] | null>(null);
  const [agentsError, setAgentsError] = useState("");
  const open = async () => {
    setPicking(true);
    setAgentsError("");
    try {
      setAgents(await listAgents());
    } catch (e) {
      setAgentsError((e as Error).message);
    }
  };
  return { picking, agents, agentsError, open };
}
