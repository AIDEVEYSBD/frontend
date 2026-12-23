"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Field } from "../forms";
import { Pick } from "../select";
import type { Read } from "@/lib/api/access-ui";
import { readEveryAgent, type AgentChoices } from "@/lib/api/all-agents";
import { ReadNote } from "./parts";

/**
 * The agent filter of the assurance pages (evidence, ledger, frameworks): attached agents and those built in Saros. The agents are read when the pick is about
 * to be used (the pointer reaches it, it takes focus, or a link already names an agent), not on first load: the page's
 * own figures need no agent list, and the console's first-load budget is six requests (REQ-639). A read that fails says
 * so under the pick and is asked again the next time the pick is reached; a door the service does not serve (the
 * router's 404 once I-05 unmounts `agents.py`) says not available. Neither offers an empty list as the estate's.
 */
export function AgentPick({ value, onChange, all }: { value: string; onChange: (v: string) => void; /** The first option, for no agent. */ all: string }) {
  const [read, setRead] = useState<AgentChoices | null>(null);
  const asked = useRef(false);
  const [asking, setAsking] = useState(false);
  const want = useCallback(() => {
    if (asked.current) return;
    asked.current = true;
    setAsking(true);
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
  const agents = read?.agents ?? [];
  const off = read !== null && read.failed?.state === "unavailable" && !agents.length;
  return (
    <div onPointerEnter={want} onPointerDownCapture={want} onFocusCapture={want} data-agents={read === null ? "unread" : (read.failed?.state ?? "ok")}>
      <Field label="Agent">
        <Pick value={value} onChange={onChange} loading={asking} disabled={off} options={[{ value: "", label: all }, ...agents.map((a) => ({ value: a.id, label: a.name })), ...(value && !agents.some((a) => a.id === value) ? [{ value, label: value }] : [])]} />
      </Field>
      <AgentsNote read={read?.failed ?? null} />
    </div>
  );
}

/** Under an agent pick: not available (plainly, door and status), or the error naming the agents; nothing when read. */
export function AgentsNote({ read }: { read: Read<unknown> | null }) {
  if (read?.state === "error") return <ReadNote read={{ ...read, message: `the agents could not be read: ${read.message}` }} />;
  return <ReadNote read={read} />;
}
