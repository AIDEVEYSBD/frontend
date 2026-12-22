"use client";

import { useMemo, useState } from "react";
import { DrillModal } from "../drill";
import { Button, Card, Chip, SearchField, Segmented, TableHead, TableRow } from "../kit/primitives";
import { readGrants, sentenceOf, type App, type Grant } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { day, isEnvSeedGrant, seedLine } from "./logic";
import { accessText } from "./people-logic";
import { useRead } from "./parts";
import { RemoveDialog, WhereDialog } from "./person-modal";
import { seedSource } from "./role-source";

/**
 * Every live access that applies everywhere (a grant with no scope), for review: people, machines and groups apart, each
 * with where it comes from. Access given here is limited or removed in place; what the deployment gives (the role map,
 * Google Cloud IAM) is changed at its source.
 */

type Kind = "user" | "group" | "machine";
export const KIND_NAME: Record<Kind, string> = { user: "People", group: "Groups", machine: "Machines" };

/** Where a piece of access comes from: its ticket, or the deployment's own source. */
export const sourceText = (g: Pick<Grant, "ticket">): string => seedSource(g.ticket) ?? (g.ticket === "break_glass" ? "Break-glass" : (g.ticket ?? "Not recorded"));

export function everywhereOf(grants: readonly Grant[], kind: Kind, query: string, apps: readonly App[] | null): Grant[] {
  const q = query.trim().toLowerCase();
  return grants.filter((g) => g.principal.kind === kind && (!q || `${g.principal.label} ${accessText(g, apps)} ${sourceText(g)}`.toLowerCase().includes(q)));
}

const T = "minmax(0,1.3fr) minmax(0,1.3fr) minmax(0,1fr) 110px 170px";

export function EverywhereModal({ apps, onClose, onChanged }: { apps: App[] | null; onClose: () => void; onChanged: (text: string) => void }) {
  const { session, can } = useSession();
  const may = can("iam");
  const { read, reload } = useRead(() => readGrants({ state: "live", everywhere: "true" }));
  const [kind, setKind] = useState<Kind>("user");
  const [q, setQ] = useState("");
  const [act, setAct] = useState<{ kind: "limit" | "remove"; grant: Grant } | null>(null);
  const grants = useMemo(() => (read?.state === "ok" ? read.data : []), [read]);
  const shown = everywhereOf(grants, kind, q, apps);
  const done = (text: string) => {
    setAct(null);
    reload();
    onChanged(text);
  };
  return (
    <DrillModal title="Access that applies everywhere" subtitle="No scope limits it, now or later. Check each is meant." size="xl" onClose={onClose}>
      <div className="flex flex-col gap-3 px-[22px] py-4">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented label="Show" size="filter" value={kind} onChange={setKind} options={(["user", "group", "machine"] as const).map((k) => ({ value: k, label: read?.state === "ok" ? `${KIND_NAME[k]} ${grants.filter((g) => g.principal.kind === k).length}` : KIND_NAME[k] }))} />
          <span className="grow" />
          <SearchField value={q} onChange={setQ} placeholder="Name, role or source" label="Search" style={{ width: 240, maxWidth: "100%" }} />
        </div>
        {grants.length >= 1000 && <p className="m-0 text-[12px] text-warn">The newest 1,000 are listed; export the grants table for all of them.</p>}
        <Card>
          <TableHead template={T} cols={[{ label: "Who" }, { label: "Access" }, { label: "Comes from" }, { label: "Ends" }, { label: "" }]} />
          {!read && <p className="px-4 py-3 text-[12.5px] text-faint">Reading…</p>}
          {read && read.state !== "ok" && <p role="alert" className="px-4 py-3 text-[12.5px] text-err">The list could not be read: {sentenceOf(read)}</p>}
          {read?.state === "ok" && !shown.length && <p className="px-4 py-3 text-[12.5px] text-faint">None.</p>}
          {shown.map((g) => {
            const own = g.principal.kind === "user" && g.principal.id === session?.userId;
            return (
              <TableRow key={g.id} template={T}>
                <span className="min-w-0 truncate text-[13px] font-medium text-fg">{g.principal.label}</span>
                <span className="min-w-0 text-[12.5px] text-fg">{accessText(g, apps)}</span>
                <span className="min-w-0 truncate text-[12.5px] text-dim">{sourceText(g)}</span>
                <span className="tnum text-[12.5px] text-dim">{g.expiresAt ? day(g.expiresAt) : "No end"}</span>
                <span className="flex flex-wrap gap-2">
                  {isEnvSeedGrant(g.ticket) ? (
                    <Chip title={seedLine(g.ticket)}>Changed at its source</Chip>
                  ) : (
                    <>
                      <Button variant="secondary" h={28} disabled={!may || own} title={own ? "Another admin changes your access." : undefined} onClick={() => setAct({ kind: "limit", grant: g })}>
                        Limit
                      </Button>
                      <Button variant="secondary" h={28} disabled={!may || own} title={own ? "Another admin changes your access." : undefined} onClick={() => setAct({ kind: "remove", grant: g })}>
                        Remove
                      </Button>
                    </>
                  )}
                </span>
              </TableRow>
            );
          })}
        </Card>
      </div>
      {act?.kind === "limit" && <WhereDialog grant={act.grant} apps={apps} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "remove" && <RemoveDialog grant={act.grant} apps={apps} who={act.grant.principal.label} onClose={() => setAct(null)} onDone={done} />}
    </DrillModal>
  );
}
