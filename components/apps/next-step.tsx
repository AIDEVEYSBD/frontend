"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { readTeam, said, type Member } from "@/lib/api/connect";
import type { RegisterRow } from "@/lib/api/onboarding";
import { useSession } from "@/lib/use-session";
import { workloadHref } from "@/lib/workloads";
import { connectHref } from "../connect/home";
import { Copy } from "../connect/parts";
import { AddPeople } from "../connect/team";
import { useConnectPage } from "../connect/use-page";
import { NO_RIGHT_LINE, mayAdd } from "@/lib/may-add";
import { Button, ButtonLink, Chip } from "../kit/primitives";

/** The name an agent is added under to become this entry (the register's own rule: the same name is the same entry). */
export const nameOf = (r: Pick<RegisterRow, "id" | "handle">): string => r.handle || r.id;

/** The address that opens Onboard for this entry. The name goes with it, for a wizard that reads it. */
export const addHref = (name: string): string => `/workloads?onboard=1&kind=agent&name=${encodeURIComponent(name)}`;

/** "Ask A, B or C to put you on its team." The people the service names, never the reader. */
export function askLine(people: readonly string[], me: string): string {
  const who = people.filter((p) => p && p !== me);
  const names = who.length > 1 ? `${who.slice(0, -1).join(", ")} or ${who[who.length - 1]}` : who[0];
  return names ? `Ask ${names} to put you on its team.` : "Nobody else can put you on its team now.";
}

/** Who is on a listed use case's team, for those who may name it, with the dialog that adds people. */
function ItsTeam({ reference }: { reference: string }) {
  const [team, setTeam] = useState<Member[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    readTeam(reference).then(
      (b) => live && (setTeam(b.team), setError("")),
      (e: unknown) => live && setError(said(e)),
    );
    return () => {
      live = false;
    };
  }, [reference, tick]);
  return (
    <>
      <Button h={32} onClick={() => setOpen(true)} disabled={!team} variant={team ? "secondary" : "disabled"}>
        {team?.length ? "Add people to its team" : "Name its team"}
      </Button>
      {team && team.length > 0 && (
        <ButtonLink href={connectHref(reference)} variant="ghost" h={32}>
          Its team
        </ButtonLink>
      )}
      {(team || error) && (
        <span className={`basis-full text-[12.5px] ${error ? "text-err" : "text-dim"}`}>
          {error ? `Its team could not be read. ${error}` : team?.length ? `On its team: ${team.map((m) => m.name || m.email).join(", ")}. They can add its agent.` : "Nobody is on its team yet. The people you name can add its agent."}
        </span>
      )}
      {open && team && (
        <AddPeople
          reference={reference}
          on={new Set(team.map((m) => m.user_id))}
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            setTick((t) => t + 1);
          }}
        />
      )}
    </>
  );
}

/**
 * The next step of a listed use case that no agent runs yet: its team's agent is added under the entry's own name, which fills this
 * entry. Said here so nobody adds a second one. Once an agent runs it, the next step is a run.
 */
export function CardNextStep({ row }: { row: RegisterRow }) {
  const { session, loaded } = useSession();
  const router = useRouter();
  const name = nameOf(row);
  const { page, error } = useConnectPage(row.runner ? null : row.id);
  if (row.runner)
    return (
      <span>
        <ButtonLink href={workloadHref(row.id)} variant="primary" h={32}>
          Set up a run
        </ButtonLink>
      </span>
    );
  const asked = page ? askLine(page.access_admins?.people ?? [], session?.name ?? "") : "";
  if (row.agentWaits)
    return (
      <section data-next-step={name} className="flex flex-col gap-2 rounded-md border border-line bg-surface px-4 py-3">
        <span className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
          <Chip tone="warn">Waiting</Chip> Its agent waits for approval
        </span>
        {page && !page.adds_agent && <p className="m-0 text-[12.5px] text-dim">{asked}</p>}
        {error && <p className="m-0 text-[12.5px] text-err">Who can put you on its team could not be read. {error}</p>}
        {page?.may.team && (
          <span className="flex flex-wrap items-center gap-2">
            <ItsTeam reference={row.id} />
          </span>
        )}
      </section>
    );
  return (
    <section data-next-step={name} className="flex flex-col gap-2 rounded-md border border-line bg-surface px-4 py-3">
      <span className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
        <Chip>Not connected</Chip> Next step: add its agent here
      </span>
      <p className="m-0 text-[12.5px] text-dim">
        {row.name} is already listed. Its agent goes in under the name <b className="text-fg">{name}</b> <Copy text={name} label="The name" says="Copy the name" /> and becomes this entry, so do not add a second one.
      </p>
      <span className="flex flex-wrap items-center gap-2">
        {!loaded || (!page && !error) ? null : page?.adds_agent && mayAdd(session) ? (
          <Button variant="primary" h={32} onClick={() => router.push(addHref(name))}>
            Add its agent
          </Button>
        ) : (
          <span className={`text-[12.5px] ${error ? "text-err" : "text-dim"}`}>
            {!page ? `Who can add it could not be read. ${error}` : page.adds_agent ? NO_RIGHT_LINE : asked}
          </span>
        )}
        {page?.may.team && <ItsTeam reference={row.id} />}
      </span>
    </section>
  );
}
