"use client";

import { useCallback, useEffect, useState } from "react";
import { getJson, isAbort } from "@/lib/api/http";
import { REGISTER_PATH, registerOf } from "@/lib/api/onboarding";
import { agentTarget, type AgentTarget, type RegisterIds } from "./agent-link";

/** The read behind every "open this agent" link (lib/agent-link.ts says the rule). */

/** The register read as ids; a failure is kept as its sentence, never as an empty register. */
export function registerIdsOf(body: unknown): RegisterIds {
  const scoped = Boolean(body && typeof body === "object" && (body as { scoped?: unknown }).scoped === true);
  return { ids: new Set(registerOf(body).map((r) => r.id).filter(Boolean)), error: "", scoped };
}

const FRESH_MS = 30_000;
let shared: { at: number; read: Promise<RegisterIds | null> } | null = null;

/** One read of the register shared by every link on the page; read again after a while, or at once after a failure. null: aborted. */
function readIds(): Promise<RegisterIds | null> {
  if (shared && Date.now() - shared.at < FRESH_MS) return shared.read;
  const read = getJson<unknown>(REGISTER_PATH).then(
    (body) => registerIdsOf(body),
    (e: unknown) => {
      shared = null;
      if (isAbort(e)) return null;
      return { ids: null, error: (e as Error)?.message || String(e) };
    },
  );
  shared = { at: Date.now(), read };
  return read;
}

/** The resolver for "open this agent" links: `link(id)` is the record's address or no link with the reason. */
export function useAgentLinks(): (id: string) => AgentTarget {
  const [reg, setReg] = useState<RegisterIds>({ ids: null, error: "" });
  useEffect(() => {
    let live = true;
    void readIds().then((r) => {
      if (live && r) setReg(r);
    });
    return () => {
      live = false;
    };
  }, []);
  return useCallback((id: string) => agentTarget(id, reg), [reg]);
}
