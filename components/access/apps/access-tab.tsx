"use client";

import { useState } from "react";
import { readGrants, type App, type Failed, type Grant, type Read } from "@/lib/api/access-ui";
import type { ListedApp } from "@/lib/api/access-apps";
import { useSession } from "@/lib/use-session";
import { Pagination, pageOf } from "../../kit/Pagination";
import { Button, Card, CardHead, Chip, SearchField } from "../../kit/primitives";
import { GiveAccess } from "../manage/give";
import { day } from "../logic";
import { BODY, Empty, HINT, ReadFailed, RowBones } from "../manage/parts";
import { useRead } from "../parts";
import { KINDS, holdersOf, type AppHolder, type HeldAccess } from "./logic";

/** Who has access to one app: people, groups and machines apart, each with every role, where it applies and until when. */

const PER = 10;

/** Access that works now and access that waits, read together: one that failed must not read as nobody. */
async function readAccess(app: string): Promise<Read<Grant[]>> {
  const [live, pending] = await Promise.all([readGrants({ app }), readGrants({ app, state: "pending" })]);
  const bad = [live, pending].find((r) => r.state !== "ok");
  if (bad) return bad as Failed;
  return { state: "ok", data: [...(live as { data: Grant[] }).data, ...(pending as { data: Grant[] }).data] };
}

export function AccessTab({ app, apps, onChanged }: { app: ListedApp; apps: App[] | null; onChanged: (text: string) => void }) {
  const { can } = useSession();
  const got = useRead(() => readAccess(app.name), [app.name]);
  const [give, setGive] = useState(false);
  const may = can("iam") && !app.retiredAt;
  if (!got.read) return <Card><RowBones template="minmax(0,1fr) minmax(0,1fr)" cells={2} rows={4} /></Card>;
  if (got.read.state !== "ok") return <Card><ReadFailed what="Who has access" read={got.read} onRetry={got.reload} /></Card>;
  const all = holdersOf(got.read.data, apps);
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <p style={{ ...BODY, flex: "1 1 240px" }}>
          {app.retiredAt ? "This app is retired: nobody signs in to it through Saros, and nobody new is given access." : app.roles ? "Everyone who holds one of this app's roles." : "This app has no roles yet. Add one before giving access."}
        </p>
        {may && app.roles > 0 && (
          <Button variant="primary" h={32} onClick={() => setGive(true)}>
            Give access
          </Button>
        )}
      </div>
      {got.read.data.length >= 1000 && <p style={HINT}>The newest 1,000 accesses are listed.</p>}
      {KINDS.map((k) => (
        <Holders key={k.kind} title={k.title} empty={k.empty} hint={k.kind === "group" ? "Everyone in the group has this access." : undefined} list={all.filter((h) => h.kind === k.kind)} />
      ))}
      {give && <GiveAccess apps={apps} start={{ kind: "user", who: "", label: "", app: app.name }} onClose={() => setGive(false)} onDone={(t) => (setGive(false), got.reload(), onChanged(t))} />}
    </>
  );
}

function Holders({ title, empty, hint, list }: { title: string; empty: string; hint?: string; list: AppHolder[] }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const found = list.filter((h) => `${h.name} ${h.sort ?? ""} ${h.access.map((a) => `${a.role} ${a.where}`).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase()));
  const paged = pageOf(found, page, PER);
  return (
    <Card as="section" data-holders={title}>
      <CardHead title={`${title} (${list.filter((h) => !h.out && h.access.some((a) => !a.waiting)).length.toLocaleString("en-GB")})`} sub={list.length ? hint : undefined} right={list.length > PER && <SearchField value={q} onChange={(v) => (setQ(v), setPage(1))} placeholder={`Search ${title.toLowerCase()}`} />} />
      {!list.length && <p style={{ ...HINT, padding: "12px 18px" }}>{empty}</p>}
      {list.length > 0 && !found.length && <Empty title={`Nothing matches "${q.trim()}"`} />}
      <ul aria-label={title} style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {paged.rows.map((h) => (
          <li key={h.key} data-holder={h.key} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(240px, 100%), 1fr))", gap: "6px 18px", padding: "10px 18px", borderTop: "1px solid var(--ar-raised)" }}>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 13, fontWeight: 500, overflowWrap: "anywhere" }}>{h.name}</span>
              {h.sort && <span style={HINT}>{h.sort}</span>}
              {h.out && <Chip tone="err" title="They cannot sign in or do anything until an admin lets them back in.">{h.out}: no access now</Chip>}
            </span>
            <span style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 8 }}>
              {h.access.map((a) => (
                <Held key={a.id} a={a} />
              ))}
            </span>
          </li>
        ))}
      </ul>
      {paged.pages > 1 && <Pagination paged={paged} onPage={setPage} noun={title.toLowerCase()} style={{ padding: "10px 18px" }} />}
    </Card>
  );
}

function Held({ a }: { a: HeldAccess }) {
  return (
    <span style={{ display: "block", minWidth: 0 }}>
      <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px", fontSize: 13 }}>
        <span style={{ overflowWrap: "anywhere", minWidth: 0 }}>{a.role}</span>
        {a.everywhere ? <Chip dot={{ tone: "accent" }}>everywhere</Chip> : <span style={{ ...HINT, overflowWrap: "anywhere" }}>at {a.where}</span>}
        {a.waiting && <Chip tone="warn">waits for a second admin</Chip>}
      </span>
      <span style={{ ...HINT, display: "block", overflowWrap: "anywhere" }}>
        {a.until ? `Until ${day(a.until)}` : "No end date"}
        {a.source && `. ${a.source}`}
      </span>
      {a.kept && a.kept.never.length > 0 && (
        <span data-kept="" style={{ ...HINT, display: "block", color: "var(--ar-warn)", overflowWrap: "anywhere" }}>
          {a.kept.rest ? "A machine never gets this part of the role" : "This role gives a machine nothing"}: {a.kept.never.join("; ")}.
        </span>
      )}
    </span>
  );
}
