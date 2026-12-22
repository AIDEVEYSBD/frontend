"use client";

import { useState } from "react";
import { Card, Chip, SearchField, Segmented } from "../../kit/primitives";
import { KebabMenu } from "../../kit/Menu";
import { Pagination, pageOf } from "../../kit/Pagination";
import { readGrants, type App, type Grant } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { day, isEnvSeedGrant, seedLine } from "../logic";
import { accessText } from "../people-logic";
import { useRead } from "../parts";
import { seedSource } from "../role-source";
import { RemoveDialog, WhereDialog } from "./drawer";
import type { HolderKind } from "./logic";
import { BODY, Empty, HINT, ReadFailed, RowBones, TaskDialog } from "./parts";

/**
 * Every live access that no place limits, for review: people, groups and machines apart, each with where it comes from. What
 * was given here is limited or removed in place; what the deployment gives (the role map, Google Cloud IAM) at its source.
 */

const NAMES: Record<HolderKind, string> = { user: "People", group: "Groups", machine: "Machines" };
const KINDS: HolderKind[] = ["user", "group", "machine"];
const PER = 20;
/** The most the service lists at once. */
const MOST = 1000;

/** Where a piece of access comes from: its ticket, or the deployment's own source. */
export const sourceText = (g: Pick<Grant, "ticket">): string => {
  const seed = seedSource(g.ticket);
  return seed ? `From ${seed === "role map" ? "the deployment's role map" : seed}` : g.ticket === "break_glass" ? "Break-glass" : `Ticket ${g.ticket ?? "not recorded"}`;
};

export function everywhereOf(grants: readonly Grant[], kind: HolderKind, query: string, apps: readonly App[] | null): Grant[] {
  const q = query.trim().toLowerCase();
  return grants.filter((g) => g.principal.kind === kind && (!q || `${g.principal.label} ${accessText(g, apps)} ${sourceText(g)}`.toLowerCase().includes(q)));
}

export function EverywhereDialog({ apps, onClose, onChanged }: { apps: App[] | null; onClose: () => void; onChanged: (text: string) => void }) {
  const { session, can } = useSession();
  const may = can("iam");
  const { read, reload } = useRead(() => readGrants({ state: "live", everywhere: "true" }));
  const [kind, setKind] = useState<HolderKind>("user");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [act, setAct] = useState<{ kind: "limit" | "remove"; grant: Grant } | null>(null);
  const grants = read?.state === "ok" ? read.data : [];
  const shown = everywhereOf(grants, kind, q, apps);
  const paged = pageOf(shown, page, PER);
  const done = (text: string) => (setAct(null), reload(), onChanged(text));
  return (
    <TaskDialog title="Access that applies everywhere" sub="No place limits it, now or later. Check that each one is meant." onClose={onClose} width={760}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
        <Segmented label="Show" size="filter" value={kind} onChange={(k) => (setKind(k), setPage(1))} options={KINDS.map((k) => ({ value: k, label: read?.state === "ok" ? `${NAMES[k]} ${grants.filter((g) => g.principal.kind === k).length}` : NAMES[k] }))} />
        <SearchField value={q} onChange={(v) => (setQ(v), setPage(1))} placeholder="Search name, role or source" style={{ flex: "1 1 200px", minWidth: 0 }} />
      </div>
      {grants.length >= MOST && <p style={{ ...HINT, color: "var(--ar-warn)" }}>These are the newest {MOST.toLocaleString("en-GB")}; export the grants table for all of them.</p>}
      <Card>
        {!read && <RowBones template="minmax(0,1fr)" cells={1} rows={5} />}
        {read && read.state !== "ok" && <ReadFailed what="The list" read={read} onRetry={reload} />}
        {read?.state === "ok" && !shown.length && <Empty title={q ? "Nothing matches" : "None"}>{q ? "Try another word." : `No ${NAMES[kind].toLowerCase()} hold access everywhere.`}</Empty>}
        {paged.rows.map((g) => {
          const own = g.principal.kind === "user" && g.principal.id === session?.userId;
          return (
            <div key={g.id} style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "9px 16px", borderBottom: "1px solid var(--ar-raised)", minWidth: 0 }} data-everywhere={g.id}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 500, overflowWrap: "anywhere" }}>{g.principal.label}</div>
                <div style={{ ...BODY, overflowWrap: "anywhere" }}>{accessText(g, apps)}</div>
                <div style={{ ...HINT, overflowWrap: "anywhere" }}>{sourceText(g)} · {g.expiresAt ? `ends ${day(g.expiresAt)}` : "no end date"}</div>
                {isEnvSeedGrant(g.ticket) ? <Chip style={{ marginTop: 4 }} title={seedLine(g.ticket)}>Changed at its source</Chip> : own && <div style={HINT}>Another admin changes yours.</div>}
              </div>
              {may && !own && !isEnvSeedGrant(g.ticket) && (
                <KebabMenu label={`Actions for ${g.principal.label}, ${accessText(g, apps)}`} items={[{ label: "Limit to some places", onSelect: () => setAct({ kind: "limit", grant: g }) }, "divider", { label: "Remove", danger: true, onSelect: () => setAct({ kind: "remove", grant: g }) }]} />
              )}
            </div>
          );
        })}
      </Card>
      {shown.length > PER && <Pagination paged={paged} onPage={setPage} />}
      {act?.kind === "limit" && <WhereDialog grant={act.grant} apps={apps} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "remove" && <RemoveDialog grant={act.grant} apps={apps} who={act.grant.principal.label} onClose={() => setAct(null)} onDone={done} />}
    </TaskDialog>
  );
}
