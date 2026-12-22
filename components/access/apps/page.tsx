"use client";

import { Suspense, useCallback, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { readApps, type App } from "@/lib/api/access-ui";
import { readAppList, type AppList, type AskedApp, type ListedApp, type Registered } from "@/lib/api/access-apps";
import { useSession } from "@/lib/use-session";
import { useUrlDrawer } from "../../kit/Drawer";
import { useViewport } from "../../kit/hooks";
import { RelTime } from "../../kit/meta";
import { Pagination, pageOf } from "../../kit/Pagination";
import { Button, ButtonLink, Callout, Card, Chip, SearchField, Segmented, TableHead, TableRow } from "../../kit/primitives";
import { APPROVALS_HREF } from "../logic";
import { BODY, Empty, HINT, ReadFailed, RowBones } from "../manage/parts";
import { useRead } from "../parts";
import { viewOf } from "../../shell/views";
import { AppDrawer } from "./detail";
import { AddAppDialog } from "./dialogs";
import { belongsText, findApps, holdersText, type AppsView } from "./logic";

/**
 * Apps: every app access is given in, one row each, with the registered agent or application it is. Agents and applications
 * nobody has set up access for are the second view, never a second row. A row opens the app beside the list.
 */
export function AppsPage() {
  return (
    <Suspense>
      <Body />
    </Suspense>
  );
}

const PER = 20;
const WIDE = "minmax(0,1.3fr) minmax(0,1.3fr) minmax(0,1fr) 90px";
const NARROW = "minmax(0,1fr)";

function Body() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const write = useCallback(
    (key: string, value: string | null) => {
      const q = new URLSearchParams(params?.toString() ?? "");
      if (value) q.set(key, value);
      else q.delete(key);
      if (key === "app") q.delete("tab");
      const s = q.toString();
      router.replace(s ? `${path}?${s}` : path, { scroll: false });
    },
    [params, router, path],
  );
  const view = viewOf(["apps", "without"] as const, params?.get("view"));
  const list = useRead(() => readAppList());
  const models = useRead(() => readApps());
  const { can } = useSession();
  const may = can("iam");
  const [add, setAdd] = useState<Registered | "new" | null>(null);
  const [notice, setNotice] = useState("");
  const drawer = useUrlDrawer(params?.get("app") ?? null, useCallback((k: string | null) => write("app", k), [write]));
  const changed = (text: string) => {
    setAdd(null);
    setNotice(text);
    list.reload();
    models.reload();
  };
  const data = list.read?.state === "ok" ? list.read.data : null;
  const apps: App[] | null = models.read?.state === "ok" ? models.read.data : null;
  const opened = drawer.key ? (data?.apps.find((a) => a.name === drawer.key) ?? null) : null;
  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", padding: "24px clamp(16px, 3vw, 20px) 40px", display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div style={{ minWidth: 0, flex: "1 1 280px" }}>
          <h1 style={{ margin: 0, fontSize: 26, fontWeight: 600, letterSpacing: "-0.02em", lineHeight: 1.25 }}>Apps</h1>
          <p style={{ ...BODY, marginTop: 4 }}>The apps people are given access to: who has access, what each role may do, and how each app connects.</p>
        </div>
        {may && (
          <Button variant={data ? "primary" : "disabled"} h={32} disabled={!data} onClick={() => setAdd("new")}>
            Add app
          </Button>
        )}
      </header>
      {notice && <Sent text={notice} onClose={() => setNotice("")} />}
      {!list.read && (
        <Card aria-busy="true">
          <RowBones template={WIDE} cells={4} rows={5} />
        </Card>
      )}
      {list.read && list.read.state !== "ok" && (
        <Card>
          <ReadFailed what="The apps" read={list.read} onRetry={list.reload} />
        </Card>
      )}
      {data && <Lists data={data} view={view} onView={(v) => write("view", v === "apps" ? null : v)} may={may} current={drawer.key} onOpen={drawer.open} onSetUp={setAdd} />}
      {add && data && <AddAppDialog start={add === "new" ? null : add} without={data.without} onClose={() => setAdd(null)} onDone={changed} />}
      {opened && data && <AppDrawer key={opened.name} app={opened} apps={apps} appsRead={models.read} without={data.without} closing={drawer.closing} onClose={drawer.close} onChanged={changed} notice={notice} onNotice={setNotice} />}
      {drawer.key && data && !opened && (
        <Callout>
          There is no app named {drawer.key} here, or you may not open it.{" "}
          <Button variant="ghost" h={26} onClick={drawer.close}>
            Close
          </Button>
        </Callout>
      )}
    </div>
  );
}

/** What became of a change that was sent: it stays until it is closed, because somebody has to act on it. */
export function Sent({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <div role="status" data-sent="">
      <Callout style={{ justifyContent: "space-between" }}>
        <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px", overflowWrap: "anywhere" }}>
          <span style={{ minWidth: 0 }}>{text}</span>
          <Button variant="ghost" h={26} onClick={onClose}>
            Close
          </Button>
        </span>
      </Callout>
    </div>
  );
}

function Lists({ data, view, onView, may, current, onOpen, onSetUp }: { data: AppList; view: AppsView; onView: (v: AppsView) => void; may: boolean; current: string | null; onOpen: (name: string) => void; onSetUp: (w: Registered) => void }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const { narrow } = useViewport();
  const live = data.apps.filter((a) => !a.retiredAt).length;
  const found = findApps(data.apps, q);
  const free = data.without.filter((w) => `${w.name} ${w.kind}`.toLowerCase().includes(q.trim().toLowerCase()));
  const asked = data.waiting.filter((w) => `${w.label} ${w.name}`.toLowerCase().includes(q.trim().toLowerCase()));
  const search = (v: string) => (setQ(v), setPage(1));
  const paged = view === "apps" ? pageOf(found, page, PER) : null;
  const freePaged = view === "without" ? pageOf(free, page, PER) : null;
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <Segmented
          label="Which apps"
          size="filter"
          value={view}
          onChange={(v) => (onView(v), setPage(1))}
          options={[
            { value: "apps", label: `Apps (${live})` },
            { value: "without", label: `No access set up (${data.without.length})` },
          ]}
        />
        {(view === "apps" ? data.apps.length + data.waiting.length : data.without.length) > 5 && <SearchField value={q} onChange={search} placeholder="Search apps" style={{ flex: "1 1 200px", maxWidth: 320 }} />}
      </div>
      {view === "without" && <p style={HINT}>Registered agents and applications nobody can be given access to yet. Set one up to give it roles and people.</p>}
      <Card as="section" aria-label={view === "apps" ? "Apps" : "Agents and applications with no access set up"}>
        {view === "apps" && (
          <>
            {!narrow && <TableHead template={WIDE} cols={[{ label: "App" }, { label: "What it is" }, { label: "Who has access" }, { label: "Roles", align: "right" }]} />}
            {asked.map((a) => (
              <Asked key={a.requestId} a={a} />
            ))}
            {paged!.rows.map((a) => (
              <Row key={a.name} a={a} narrow={narrow} current={current === a.name} onOpen={() => onOpen(a.name)} />
            ))}
            {!found.length && !asked.length && <Empty title={q ? `Nothing matches "${q.trim()}"` : "No apps yet"}>{q ? "Search by the app's name or its agent." : "Add the first app, then give it roles and people."}</Empty>}
            {!q && !asked.length && data.apps.every((a) => a.builtIn) && data.apps.length > 0 && <Empty title="Only Saros so far">{may ? "Add an app to give people access to it." : "An access admin adds apps here."}</Empty>}
            {paged!.pages > 1 && <Pagination paged={paged!} onPage={setPage} noun="apps" style={{ padding: "10px 16px" }} />}
          </>
        )}
        {view === "without" && (
          <>
            {freePaged!.rows.map((w) => (
              <div key={w.id} data-without={w.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 14px", padding: "9px 16px", borderBottom: "1px solid var(--ar-raised)" }}>
                <span style={{ flex: "1 1 200px", minWidth: 0 }}>
                  <span style={{ display: "block", fontSize: 13, fontWeight: 500, overflowWrap: "anywhere" }}>{w.name}</span>
                  <span style={{ ...HINT, display: "block" }}>{w.kind}</span>
                </span>
                {may && (
                  <Button variant="secondary" h={28} aria-label={`Set up access for ${w.name}`} onClick={() => onSetUp(w)}>
                    Set up access
                  </Button>
                )}
              </div>
            ))}
            {!free.length && <Empty title={q ? `Nothing matches "${q.trim()}"` : "Every registered agent and application is set up"}>{q ? undefined : "A newly registered one shows here until it is."}</Empty>}
            {freePaged!.pages > 1 && <Pagination paged={freePaged!} onPage={setPage} noun="agents and applications" style={{ padding: "10px 16px" }} />}
          </>
        )}
      </Card>
    </>
  );
}

function Row({ a, narrow, current, onOpen }: { a: ListedApp; narrow: boolean; current: boolean; onOpen: () => void }) {
  const held = holdersText(a.holders);
  const roles = `${a.roles} ${a.roles === 1 ? "role" : "roles"}`;
  const name = (
    <span style={{ minWidth: 0, display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px" }}>
      <span style={{ fontSize: 13, fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>{a.label}</span>
      {a.retiredAt && <Chip>retired</Chip>}
      {!!a.waiting && <Chip tone="warn">{a.waiting === 1 ? "1 change waits" : `${a.waiting} changes wait`}</Chip>}
    </span>
  );
  const what = (
    <span style={{ minWidth: 0, fontSize: 12.5, color: "var(--ar-text2)", overflowWrap: "anywhere" }}>
      {belongsText(a)}
      {a.maybe && <span style={{ display: "block", color: "var(--ar-warn)" }}>May be {a.maybe.name}</span>}
    </span>
  );
  return (
    <div data-app-row={a.name}>
      <TableRow template={narrow ? NARROW : WIDE} gap={narrow ? "3px 0" : undefined} current={current} onClick={onOpen}>
        {name}
        {what}
        <span style={{ fontSize: 12.5, color: held === "Nobody yet" ? "var(--ar-text3)" : "var(--ar-text)", minWidth: 0 }}>
          {held ?? "Not shown to you"}
          {narrow && `, ${roles}`}
        </span>
        {!narrow && <span style={{ fontSize: 12.5, textAlign: "right" }}>{a.roles}</span>}
      </TableRow>
    </div>
  );
}

/** An app asked for: it is not there until a second administrator approves it. */
function Asked({ a }: { a: AskedApp }) {
  return (
    <div data-asked={a.name} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 14px", padding: "9px 16px", borderBottom: "1px solid var(--ar-raised)" }}>
      <span style={{ flex: "1 1 220px", minWidth: 0 }}>
        <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 500, overflowWrap: "anywhere" }}>
          {a.label} <Chip tone="warn">not added yet</Chip>
        </span>
        <span style={{ ...HINT, display: "block", overflowWrap: "anywhere" }}>
          Waits for a second admin. Asked for by {a.askedBy} <RelTime iso={a.askedAt} />.
        </span>
      </span>
      <ButtonLink variant="secondary" href={APPROVALS_HREF}>
        Open approvals
      </ButtonLink>
    </div>
  );
}
