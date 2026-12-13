"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { soon } from "./soon";
import type { McpServer, PinnedTool } from "./api/l6";
import { listToolServers, type BoundServer } from "./api/onboarding";
import { toolRisk } from "./mcp-registry";
import type { Risk, Tool } from "./spec";

/**
 * The tool servers this deployment has registered, as the backend's MCP
 * registry lists them (phase L6, lib/api/l6.ts), and the shape each pinned
 * tool takes as a spec binding. Read by the builder's tool rail, which
 * offers only approved servers' tools (lib/mcp-registry.ts railOf), and by
 * the Configuration page, where servers are added, approved, rescanned and
 * removed.
 */
export type { McpServer } from "./api/l6";
export type McpTool = PinnedTool;

/**
 * A pinned tool as a spec binding, registered the way the platform registers
 * it (agentfactory tools/servers/calls.py `registered`): at the risk the
 * approving platform admin set, destructive when none was set; what it
 * returns is always untrusted (it came from outside); and it acts outside
 * unless its risk is read. The server's hints decide none of this. An author
 * may still raise the risk in the inspector, never lower it below this.
 */
export function toolOf(server: Pick<McpServer, "id">, t: McpTool): Tool {
  const risk: Risk = toolRisk(t).risk;
  return {
    name: `${server.id}.${t.name}`,
    risk,
    server: server.id,
    remote_name: t.name,
    summary: (t.description ?? "").slice(0, 240),
    params: t.inputSchema,
    taints: true,
    ...(risk !== "read" ? { is_sink: true } : {}),
  };
}

export interface McpRegistry {
  servers: BoundServer[] | null;
  twoPerson: boolean;
  /** The grants shown are cut to the workloads this person may see; optional so a reader passing the rest along still types. */
  scoped?: boolean;
  error: string;
  refresh: () => Promise<void>;
}

export function useMcp(): McpRegistry {
  const [servers, setServers] = useState<BoundServer[] | null>(null);
  const [twoPerson, setTwoPerson] = useState(false);
  /** The grants shown are cut to the workloads this person may see (`scoped` on GET /api/mcp). */
  const [scoped, setScoped] = useState(false);
  const [error, setError] = useState("");
  // Each read is numbered; an answer older than the newest read asked is dropped, so two reads landing out of order
  // never put an older list over a newer one (W3-onboarding-16).
  const asked = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++asked.current;
    try {
      // Read with each server's registration digest, which an approval is bound to (lib/api/onboarding.ts listToolServers).
      const r = await listToolServers();
      if (mine !== asked.current) return;
      setServers(r.servers);
      setTwoPerson(r.two_person);
      setScoped(r.scoped);
      setError("");
    } catch (e) {
      if (mine !== asked.current) return;
      setServers((s) => s ?? []);
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => soon(refresh), [refresh]);
  // A pin approved in another tab (the builder links to Configuration in a
  // new one) shows up when this one is looked at again.
  useEffect(() => {
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);
  return { servers, twoPerson, scoped, error, refresh };
}
