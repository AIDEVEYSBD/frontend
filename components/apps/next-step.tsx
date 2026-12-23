"use client";

import { useRouter } from "next/navigation";
import type { RegisterRow } from "@/lib/api/onboarding";
import { useSession } from "@/lib/use-session";
import { workloadHref } from "@/lib/workloads";
import { Copy } from "../connect/parts";
import { DRAFT_STORE, emptyDraft } from "../onboarding/logic";
import { Button, ButtonLink, Chip } from "../kit/primitives";

/** The name an agent is added under to become this entry (the register's own rule: the same name is the same entry). */
export const nameOf = (r: Pick<RegisterRow, "id" | "handle">): string => r.handle || r.id;

/** The address that opens Onboard for this entry. The name goes with it, for a wizard that reads it. */
export const addHref = (name: string): string => `/workloads?onboard=1&kind=agent&name=${encodeURIComponent(name)}`;

/**
 * The next step of a listed use case that no agent runs yet: its team's agent is added under the entry's own name, which fills this
 * entry. Said here so nobody adds a second one. Once an agent runs it, the next step is a run.
 */
export function CardNextStep({ row }: { row: RegisterRow }) {
  const { can, loaded } = useSession();
  const router = useRouter();
  const name = nameOf(row);
  if (row.runner)
    return (
      <span>
        <ButtonLink href={workloadHref(row.id)} variant="primary" h={32}>
          Set up a run
        </ButtonLink>
      </span>
    );
  const add = () => {
    // The wizard opens filled in with this entry's name, unless this tab holds an unsent draft: that is never overwritten.
    if (!window.sessionStorage.getItem(DRAFT_STORE)) window.sessionStorage.setItem(DRAFT_STORE, JSON.stringify({ draft: { ...emptyDraft("agent"), id: name, name: row.name }, at: 1, clientKey: `wizard-${crypto.randomUUID()}` }));
    router.push(addHref(name));
  };
  return (
    <section data-next-step={name} className="flex flex-col gap-2 rounded-md border border-line bg-surface px-4 py-3">
      <span className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
        <Chip>Not connected</Chip> Next step: add its agent here
      </span>
      <p className="m-0 text-[12.5px] text-dim">
        {row.name} is already listed. Its agent goes in under the name <b className="text-fg">{name}</b> and becomes this entry, so do not add a second one.
      </p>
      <span className="flex flex-wrap items-center gap-2">
        {loaded && can("configure") ? (
          <Button variant="primary" h={32} onClick={add}>
            Add its agent
          </Button>
        ) : (
          loaded && <span className="text-[12.5px] text-dim">A platform admin adds it.</span>
        )}
        <Copy text={name} label="The name" />
      </span>
    </section>
  );
}
