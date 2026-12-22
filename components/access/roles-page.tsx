"use client";

import { Suspense, useState } from "react";
import { readApps, readRoleSourceOf } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { ButtonLink, Button, Card, SearchField } from "../kit/primitives";
import { Pagination, pageOf } from "../kit/Pagination";
import { matches } from "../kit/SearchDialog";
import { PageHeader } from "../section";
import { RolesPanel } from "./apps/roles";
import { Sent } from "./apps/sent";
import { TagDialog } from "./bind-and-tag";
import { Empty, ReadFailed, RowBones } from "./manage/parts";
import { useRead } from "./parts";
import { SAROS_APP, appName } from "./people-logic";

/**
 * Roles and permissions: every app's roles side by side, Saros's own first. Each app's part is the same component as its Roles tab
 * under Apps. Scopes have their own page.
 */
const PER = 5;

export function RolesPage() {
  return (
    <Suspense>
      <Body />
    </Suspense>
  );
}

function Body() {
  const apps = useRead(() => readApps());
  // Under ROLE_SOURCE=iam each Saros role names the IAM custom role that gives it.
  const roleSource = useRead(() => readRoleSourceOf());
  const { can } = useSession();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState("");
  const [tag, setTag] = useState(false);
  const list = apps.read?.state === "ok" ? [...apps.read.data].sort((a, b) => Number(b.name === SAROS_APP) - Number(a.name === SAROS_APP) || appName(a.name, [a]).localeCompare(appName(b.name, [b]))) : [];
  const found = list.filter((a) => matches(q, appName(a.name, [a]), a.name, ...(a.roles ?? []).map((r) => r.label || r.name)));
  const paged = pageOf(found, page, PER);
  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", padding: "24px clamp(16px, 3vw, 20px) 40px", display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
      <PageHeader title="Roles and permissions" action={
          <>
            {can("iam") && <Button variant="secondary" h={32} onClick={() => setTag(true)}>Tag a record</Button>}
            <ButtonLink variant="secondary" href="/access/apps">Open apps</ButtonLink>
          </>
        }>
        What each role may do in each app, and how many hold it.
      </PageHeader>
      {notice && <Sent text={notice} onClose={() => setNotice("")} />}
      {list.length > PER && <SearchField value={q} onChange={(v) => (setQ(v), setPage(1))} placeholder="Search apps and roles" style={{ maxWidth: 320 }} />}
      {!apps.read && <Card><RowBones template="minmax(0,2fr) minmax(0,1fr)" cells={2} rows={5} /></Card>}
      {apps.read && apps.read.state !== "ok" && <Card><ReadFailed what="The roles" read={apps.read} onRetry={apps.reload} /></Card>}
      {apps.read?.state === "ok" && !found.length && <Card><Empty title={q ? `Nothing matches "${q.trim()}"` : "No apps yet"} /></Card>}
      {paged.rows.map((a) => (
        <section key={a.name} aria-label={appName(a.name, [a])} style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
          <h2 style={{ margin: "8px 0 0", fontSize: 17, fontWeight: 600, overflowWrap: "anywhere" }}>{appName(a.name, [a])}{a.retired ? " (retired)" : ""}</h2>
          <RolesPanel app={a} retired={a.retired} roleSource={a.name === SAROS_APP ? roleSource.read : null} onChanged={(text) => (setNotice(text), apps.reload())} />
        </section>
      ))}
      {paged.pages > 1 && <Pagination paged={paged} onPage={setPage} noun="apps" />}
      {tag && <TagDialog onClose={() => setTag(false)} onDone={(text) => (setTag(false), setNotice(text))} />}
    </div>
  );
}
