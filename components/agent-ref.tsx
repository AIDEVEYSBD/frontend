"use client";

import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import { DrillLink, useDrill, type DrillSize } from "./drill";
import { useAgentLinks } from "@/lib/use-agent-links";
import { labelIn, useNames } from "@/lib/names";

/* The record is loaded when a name is first opened, not with every page that shows an agent's name. */
const RecordDrill = dynamic(() => import("./apps/record-drill").then((m) => m.RecordDrillBody), {
  ssr: false,
  loading: () => <p className="m-0 px-[22px] py-4 text-[12.5px] text-faint">Reading its record…</p>,
});

/**
 * An agent's name where a person may open it: when the workload register holds it (lib/agent-link.ts), a plain click
 * opens its record in a modal over the page, with Go to page to the record's page (the href, so a new tab works too);
 * otherwise plain text, with the reason on hover. The text keeps its place and size either way.
 */
export function AgentRef({ id, className, children }: { id: string; className?: string; children?: ReactNode }) {
  const t = useAgentLinks()(id);
  // The bare id, given as the text or not at all, is shown as its label: which one of that name it is.
  const label = labelIn(useNames(), id);
  const text = children === undefined || children === id ? label : children;
  if (t.href)
    return (
      <DrillLink href={t.href} title={label} subtitle="Apps and agents" size="xl" modal={() => <RecordDrill id={id} />} className={className}>
        {text}
      </DrillLink>
    );
  const plain = (className ?? "").split(/\s+/).filter((c) => c && !/(^|:)(underline|decoration-\S+)$|^hover:|^focusable$/.test(c)).join(" ");
  return (
    <span className={plain || undefined} title={t.why} data-agent-unlinked="">
      {text}
    </span>
  );
}

/**
 * A link that opens something about an agent in a modal (its canary, its deployments). The modal is shown either way; the
 * anchor and the modal's Go to page lead to the agent's record only when the register holds it. Otherwise it is a button.
 */
export function AgentModalLink({ agent, title, subtitle, size, modal, className, children }: { agent: string; title: ReactNode; subtitle?: ReactNode; size?: DrillSize; modal: (close: () => void) => ReactNode; className?: string; children: ReactNode }) {
  const t = useAgentLinks()(agent);
  const drill = useDrill();
  if (t.href)
    return (
      <DrillLink href={t.href} title={title} subtitle={subtitle} size={size} modal={modal} className={className}>
        {children}
      </DrillLink>
    );
  return (
    <>
      <button type="button" className={className} onClick={() => drill.open(modal, { title, subtitle, size })}>
        {children}
      </button>
      {drill.element}
    </>
  );
}
