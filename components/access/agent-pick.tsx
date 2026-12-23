"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { labelIn, refreshNames, useHeldNames } from "@/lib/names";
import { Field } from "../forms";
import { Pick } from "../select";
import type { Read } from "@/lib/api/access-ui";
import { readEveryAgent, type AgentChoices } from "@/lib/api/all-agents";
import type { WorkloadName } from "@/lib/api/names";
import { ReadNote } from "./parts";

/**
 * The agent filter of the assurance pages (evidence, ledger, frameworks): attached agents and those built in Saros. The agents are read when the pick is about
 * to be used (the pointer reaches it, it takes focus, or a link already names an agent), not on first load: the page's
 * own figures need no agent list, and the console's first-load budget is six requests (REQ-639). A read that fails says
 * so under the pick and is asked again the next time the pick is reached; a door the service does not serve (the
 * router's 404 once I-05 unmounts `agents.py`) says not available. Neither offers an empty list as the estate's.
 *
 * That door lists the agents built here. The external ones, retired ones included (their records stay), come from the
 * names every page shares (lib/names.ts). An agent a link names that neither list holds is still the one shown: the pick
 * never reads as every agent while one is asked about.
 */
export function AgentPick({ value, onChange, all }: { value: string; onChange: (v: string) => void; /** The first option, for no agent. */ all: string }) {
  const [read, setRead] = useState<AgentChoices | null>(null);
  const asked = useRef(false);
  const [asking, setAsking] = useState(false);
  const want = useCallback(() => {
    if (asked.current) return;
    asked.current = true;
    setAsking(true);
    refreshNames();
    readEveryAgent()
      .then((r) => {
        setRead(r);
        // A failure is asked again on the next approach; an answer (or not available) stands.
        if (r.failed?.state === "error") asked.current = false;
      })
      .finally(() => setAsking(false));
  }, []);
  // A link that names an agent shows its name, so the list is read at once then.
  useEffect(() => {
    if (value) want();
  }, [value, want]);
  const names = useHeldNames();
  const options = agentOptions(read?.agents ?? [], names, value);
  const off = read !== null && read.failed?.state === "unavailable" && !options.length;
  return (
    <div onPointerEnter={want} onPointerDownCapture={want} onFocusCapture={want} data-agents={read === null ? "unread" : (read.failed?.state ?? "ok")}>
      <Field label="Agent">
        <Pick value={value} onChange={onChange} loading={asking} disabled={off} options={[{ value: "", label: all }, ...options]} />
      </Field>
      <AgentsNote read={read?.failed ?? null} />
    </div>
  );
}

/** The agents to pick from: those built here, then the external ones, each once, and the one asked about whatever the lists say. Pure. */
export function agentOptions(built: readonly { id: string; name: string }[], names: ReadonlyMap<string, WorkloadName>, value: string): { value: string; label: string }[] {
  const here = built.map((a) => ({ value: a.id, label: a.name }));
  const listed = new Set(here.map((o) => o.value));
  const external = [...names.values()].filter((n) => n.kind === "agent" && !listed.has(n.id)).map((n) => ({ value: n.id, label: n.label }));
  external.sort((a, b) => a.label.localeCompare(b.label));
  const all = [...here, ...external];
  return value && !all.some((o) => o.value === value) ? [{ value, label: labelIn(names, value) }, ...all] : all;
}

/** Under an agent pick: not available (plainly, door and status), or the error naming the agents; nothing when read. */
export function AgentsNote({ read }: { read: Read<unknown> | null }) {
  if (read?.state === "error") return <ReadNote read={{ ...read, message: `the agents could not be read: ${read.message}` }} />;
  return <ReadNote read={read} />;
}
