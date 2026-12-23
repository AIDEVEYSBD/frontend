"use client";

import { RowOf } from "@/components/block-boundary";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "../../section";
import { Button, ButtonLink, Card, Chip, SearchField, Segmented, TableHead, TableRow } from "../../kit/primitives";
import { KebabMenu } from "../../kit/Menu";
import { Pagination, pageOf } from "../../kit/Pagination";
import { useDrawer } from "../../kit/Drawer";
import { useToast } from "../../kit/Toast";
import { useViewport } from "../../kit/hooks";
import { ViewSwitch, useView } from "../../shell/views";
import { downloadTemplate } from "../editor/dialogs";
import { useSession } from "@/lib/use-session";
import { addPeople, readApps, readGrants, readMachines, readPendingReviews, readRoleSourceOf, readUsers, type Added, type App, type Failed, type Grant, type Machine, type Reviews, type RoleSource, type User } from "@/lib/api/access-ui";
import { readUsers as readSignIns } from "@/lib/api/l2";
import { sentenceOf } from "@/lib/api/access-ui";
import { day } from "../logic";
import { ROW_FILTERS, TO_CHECK_LINE, accessText, appliesTo, filterRows, teamsOf, turnedAwayAt, type AccessRow, type RowFilter, type SignedIn } from "../people-logic";
import { RoleSourceBlock } from "../role-source-parts";
import { seedSource } from "../role-source";
import { EverywhereDialog } from "./everywhere";
import { GiveAccess } from "./give";
import { ImportWorkbook } from "./import";
import { SessionsPane } from "./sessions-view";
import { HolderDrawer } from "./drawer";
import { inviteText, PEOPLE_MOST, addedLine, addressesOf, holders, machineKind, type Holder, type HolderKind } from "./logic";
import { BODY, CUT, Empty, HINT, Labelled, ReadFailed, RowBones, TaskDialog, Ticket, useFirstField } from "./parts";

/**
 * Users and access: people, directory groups and machine identities, each on its own list and never mixed; what each may do,
 * where and until when. Adding people by email and giving access are the two tasks; everything about one of them is in its drawer.
 */
const VIEWS = [
  { value: "people", label: "People" },
  { value: "groups", label: "Groups" },
  { value: "machines", label: "Machines" },
  { value: "sessions", label: "Live sessions" },
] as const;
type View = (typeof VIEWS)[number]["value"];
const IDS = VIEWS.map((v) => v.value) as View[];
const KIND: Record<Exclude<View, "sessions">, HolderKind> = { people: "user", groups: "group", machines: "machine" };

export function PeoplePage() {
  return (
    <Suspense>
      <Body />
    </Suspense>
  );
}

interface Data {
  users: User[];
  signedIn: SignedIn[];
  grants: Grant[];
  reviews: Reviews | null;
  apps: App[] | null;
  machines: Machine[];
  roleSource: RoleSource | null;
}

function useData(): { data: Data | null; failed: Failed | null; reload: () => void } {
  const [got, setGot] = useState<{ data: Data | null; failed: Failed | null }>({ data: null, failed: null });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    void Promise.all([
      readUsers(), readGrants({ state: "live" }), readGrants({ state: "pending" }), readPendingReviews(), readApps(), readMachines(), readRoleSourceOf(),
      readSignIns().then((p) => ((p as unknown as { users?: SignedIn[] }).users ?? []) as SignedIn[], () => [] as SignedIn[]),
    ]).then(([u, g, w, rev, apps, m, source, signedIn]) => {
      if (!live) return;
      const bad = [u, g, w, m].find((r): r is Failed => r.state !== "ok");
      if (bad || u.state !== "ok" || g.state !== "ok" || w.state !== "ok" || m.state !== "ok") return setGot({ data: null, failed: bad ?? null });
      setGot({ failed: null, data: { users: u.data, grants: [...g.data, ...w.data], reviews: rev.state === "ok" ? rev.data : null, apps: apps.state === "ok" ? apps.data : null, machines: m.data, roleSource: source.state === "ok" ? source.data : null, signedIn } });
    });
    return () => { live = false; };
  }, [turn]);
  return { ...got, reload: () => setTurn((t) => t + 1) };
}

function Body() {
  const params = useSearchParams();
  const [view, setView] = useView<View>(IDS, "view");
  const { can } = useSession();
  const may = can("iam");
  const toast = useToast();
  const { data, failed, reload } = useData();
  const drawer = useDrawer<string>();
  const [giving, setGiving] = useState<{ kind: HolderKind; who: string; label: string } | "new" | null>(null);
  const [open, setOpen] = useState<"add" | "import" | "everywhere" | null>(null);
  const [now] = useState(() => Date.now());
  const all = useMemo(() => (data ? { user: holders("user", data, now), group: holders("group", data, now), machine: holders("machine", data, now) } : null), [data, now]);
  const [note, setNote] = useState("");
  // A change that waits for approval stays on the page until dismissed (it says who can approve); one that is done is a toast.
  const changed = (text: string) => {
    if (/Waiting for (a second admin|approval)/.test(text)) setNote(text);
    else toast.show(text);
    reload();
  };
  // An address that names a person (`?person=<sign-in subject>`, `?user=<id>`) opens them once the list is read.
  const asked = `${params?.get("person") ?? ""}|${params?.get("user") ?? ""}`;
  const [handled, setHandled] = useState("|");
  if (all && asked !== handled) {
    setHandled(asked);
    const hit = all.user.find((r) => (params?.get("user") && r.id === params.get("user")) || (params?.get("person") && r.signedIn?.sub === params.get("person")));
    if (hit) drawer.open(hit.key);
    else if (asked !== "|") setNote("The person in the link is not on the list.");
  }
  const row = drawer.item && all ? [...all.user, ...all.group, ...all.machine].find((r) => r.key === drawer.item) : undefined;
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 px-4 py-6 sm:px-5">
      <PageHeader title="Users and access" action={
        <>
          {may && view === "people" && <Button variant="secondary" h={32} onClick={() => setOpen("add")}>Add people</Button>}
          {may && view !== "sessions" && <Button variant="primary" h={32} onClick={() => setGiving("new")}>Give access</Button>}
          <KebabMenu label="More for users and access" items={[
            { label: "Access that applies everywhere", onSelect: () => setOpen("everywhere") },
            ...(may ? ["divider" as const, { label: "Import from Excel", onSelect: () => setOpen("import") }, { label: "Download the Excel template", onSelect: () => void downloadTemplate().then((bad) => bad && toast.show(bad, "err")) }] : [])]} />
        </>
      }>
        Who can do what, where, and until when.
      </PageHeader>
      <div style={{ display: "flex", overflowX: "auto" }} className="ar-noscroll"><ViewSwitch label="Users and access" views={[...VIEWS]} value={view} onChange={setView} /></div>
      {note && (
        <div role="status" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, padding: "10px 14px", background: "var(--ar-raised)", border: "1px solid var(--ar-line)", borderLeft: "3px solid var(--ar-accent)", borderRadius: 6 }}>
          <span style={{ ...BODY, flex: "1 1 260px", overflowWrap: "anywhere" }}>{note}</span>
          <Button variant="secondary" h={28} onClick={() => setNote("")}>Dismiss</Button>
        </div>
      )}
      {view === "sessions" ? (
        <SessionsPane onChanged={changed} />
      ) : (
        <HolderList key={view} kind={KIND[view]} rows={all?.[KIND[view]] ?? null} apps={data?.apps ?? null} failed={failed} onRetry={reload} asked={params?.get("filter") ?? null}
          current={drawer.item} onOpen={drawer.open} over={view === "people" && data?.roleSource ? <RoleSourceBlock read={{ state: "ok", data: data.roleSource }} /> : null} />
      )}
      {view !== "sessions" && <span><ButtonLink href="/iam/data" variant="ghost">Edit all access data as a table</ButtonLink></span>}
      {row && data && (
        <HolderDrawer row={row} apps={data.apps} teams={teamsOf(data.signedIn)} roleSource={data.roleSource} closing={drawer.closing} onClose={drawer.close} onChanged={changed}
          groupNames={Object.fromEntries((all?.group ?? []).map((r) => [r.id, r.name]))} onGive={() => setGiving({ kind: row.kind, who: row.key, label: row.name })} />
      )}
      {giving && <GiveAccess apps={data?.apps ?? null} start={giving === "new" ? undefined : giving} onClose={() => setGiving(null)} onDone={(t) => (setGiving(null), changed(t))} />}
      {open === "add" && <AddPeople onClose={() => setOpen(null)} onDone={(t, one) => { setOpen(null); changed(t); if (one) setGiving(one); }} />}
      {open === "import" && <ImportWorkbook onClose={() => setOpen(null)} onDone={(t) => (setOpen(null), changed(t))} />}
      {open === "everywhere" && <EverywhereDialog apps={data?.apps ?? null} onClose={() => setOpen(null)} onChanged={changed} />}
    </div>
  );
}

/* ═══════════════════ the list ═══════════════════ */

const PER = 50;
const FILTERS: Record<HolderKind, RowFilter[]> = { user: ["all", "waiting", "review", "held", "none"], group: ["all", "waiting", "review"], machine: ["all", "waiting", "review", "none"] };
const EMPTY: Record<HolderKind, [string, string]> = {
  user: ["Nobody yet", "Add people by email, or they appear here when they first sign in."],
  group: ["No group holds access", "Give access to a directory group, and everyone in it gets it when they sign in with Entra."],
  machine: ["No machine yet", "API keys, services, agents and apps appear here once they are used or given access."],
};
const FIND: Record<HolderKind, string> = { user: "Search people", group: "Search groups", machine: "Search machines" };
const NOUN: Record<HolderKind, string> = { user: "people", group: "groups", machine: "machines" };

function HolderList({ kind, rows, apps, failed, onRetry, asked, current, onOpen, over }: { kind: HolderKind; rows: Holder[] | null; apps: App[] | null; failed: Failed | null; onRetry: () => void; asked: string | null; current: string | null; onOpen: (key: string) => void; over: React.ReactNode }) {
  const { narrow } = useViewport();
  const [filter, setFilter] = useState<RowFilter>(() => (FILTERS[kind] as string[]).includes(asked ?? "") ? (asked as RowFilter) : "all");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const of = (f: RowFilter, text: string) => (filterRows((rows ?? []) as unknown as AccessRow[], f, text) as unknown as Holder[]);
  const shown = of(filter, q);
  const paged = pageOf(shown, page, PER);
  const T = narrow ? "minmax(0,1fr)" : "minmax(0,1.3fr) minmax(0,1.4fr) minmax(0,1.1fr) 100px minmax(0,.9fr)";
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, minWidth: 0 }}>
        <div className="ar-noscroll" style={{ overflowX: "auto", maxWidth: "100%" }}>
          <Segmented label="Show" size="filter" value={filter} onChange={(f) => (setFilter(f), setPage(1))} options={ROW_FILTERS.filter((f) => FILTERS[kind].includes(f.value)).map((f) => ({ value: f.value, label: rows ? `${f.value === "held" ? "Kept out" : f.label} ${of(f.value, "").length}` : f.label }))} />
        </div>
        <span style={{ flex: 1 }} />
        <SearchField value={q} onChange={(v) => (setQ(v), setPage(1))} placeholder={FIND[kind]} style={{ width: narrow ? "100%" : 260 }} />
      </div>
      {over}
      <Card>
        {!narrow && <TableHead template={T} cols={[{ label: kind === "user" ? "Person" : kind === "group" ? "Group" : "Machine" }, { label: "Access" }, { label: "Where" }, { label: "Ends" }, { label: "Status" }]} />}
        {failed && <ReadFailed what="The list" read={failed} onRetry={onRetry} />}
        {!rows && !failed && <RowBones template={T} cells={narrow ? 1 : 5} />}
        {rows && !shown.length && (rows.length ? <Empty title="Nothing matches">Try another word or filter.</Empty> : <Empty title={EMPTY[kind][0]}>{EMPTY[kind][1]}</Empty>)}
        {paged.rows.map((r) => (
<RowOf key={r.key} what="This person" draw={() => (
          <TableRow key={r.key} template={T} onClick={() => onOpen(r.key)} current={current === r.key} title={`Open ${r.name}`}>
            <span style={{ minWidth: 0 }}>
              <span style={{ ...CUT, fontSize: 13, fontWeight: 500 }}>{r.name}</span>
              <span style={{ ...CUT, ...HINT }}>{kind === "user" ? r.email : kind === "group" ? "Directory group" : machineKind(r.machine?.kind ?? "")}</span>
              {narrow && <span style={{ ...CUT, ...BODY, marginTop: 2 }}>{accessCell(r, apps)}{r.grants.length ? ` · ${whereCell(r)}` : ""}</span>}
              {narrow && <span style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}><States r={r} /></span>}
            </span>
            {!narrow && <span style={{ fontSize: 12.5, minWidth: 0, overflowWrap: "anywhere" }}>{accessCell(r, apps)}</span>}
            {!narrow && <span style={{ ...CUT, ...BODY }} title={whereCell(r)}>{whereCell(r)}</span>}
            {!narrow && <span style={BODY}>{r.ends ? day(r.ends) : r.grants.length ? "No end" : ""}</span>}
            {!narrow && <span style={{ display: "flex", flexWrap: "wrap", gap: 4, minWidth: 0 }}><States r={r} /></span>}
          </TableRow>
        )} />
))}
      </Card>
      {shown.length > 0 && <Pagination paged={paged} onPage={setPage} noun={NOUN[kind]} />}
    </>
  );
}

function States({ r }: { r: Holder }) {
  return (
    <>
      {r.user?.state === "disabled" ? <Chip tone="err">Disabled</Chip> : r.held ? <Chip tone="err">Kept out</Chip> : null}
      {r.user?.invite && <Chip tone={r.user.invite.expired ? "warn" : undefined} title={inviteText(r.user.invite)}>{r.user.invite.expired ? "Invite expired" : "Not signed in yet"}</Chip>}
      {r.waiting > 0 && <Chip tone="warn">{r.waiting === 1 ? "Waiting for approval" : `${r.waiting} waiting for approval`}</Chip>}
      {r.reviewDue ? <Chip tone="warn">Review due</Chip> : r.reviewBy ? <Chip>Review by {day(r.reviewBy)}</Chip> : null}
      {r.toCheck && <Chip tone="warn" title={TO_CHECK_LINE}>Check who this is</Chip>}
      {turnedAwayAt(r) && <Chip tone="warn" title="They signed in and were turned away: they hold no Saros role.">Turned away {day(turnedAwayAt(r) as string)}</Chip>}
      {!r.grants.length && <Chip>No access</Chip>}
    </>
  );
}

function accessCell(r: Holder, apps: App[] | null): string {
  const names = [...new Set(r.grants.map((g) => (seedSource(g.ticket) ? `${accessText(g, apps)} (${seedSource(g.ticket)})` : accessText(g, apps))))];
  return names.length > 2 ? `${names.slice(0, 2).join("; ")} and ${names.length - 2} more` : names.join("; ");
}

function whereCell(r: Holder): string {
  const all = [...new Set(r.grants.map(appliesTo))];
  return all.length > 1 ? "Differs by role" : (all[0] ?? "");
}

/* ═══════════════════ add people ═══════════════════ */

/** One address or a pasted list; every address is answered for itself, and one person added goes straight on to Give access. */
function AddPeople({ onClose, onDone }: { onClose: () => void; onDone: (text: string, one: { kind: "user"; who: string; label: string } | null) => void }) {
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [done, setDone] = useState<Added[] | null>(null);
  const first = useFirstField<HTMLTextAreaElement>();
  const { people, bad } = addressesOf(text);
  const finish = (list: Added[]) => {
    const added = list.filter((d) => d.result === "added" && d.userId);
    onDone(addedLine(list), added.length === 1 && list.length === 1 ? { kind: "user", who: `user:${added[0].userId}`, label: people[0]?.name || added[0].email } : null);
  };
  const go = async () => {
    const p = [...(bad.length ? [`Not an email address: ${bad.slice(0, 5).join(", ")}${bad.length > 5 ? ` and ${bad.length - 5} more` : ""}.`] : []), ...(!people.length && !bad.length ? ["Write at least one email address."] : []), ...(people.length > PEOPLE_MOST ? [`At most ${PEOPLE_MOST} at a time; this is ${people.length}.`] : [])];
    setProblems(p);
    if (p.length) return;
    setBusy(true);
    const r = await addPeople(people, reason);
    setBusy(false);
    if (r.state !== "ok") return setProblems([sentenceOf(r)]);
    if (r.data.every((d) => d.result === "added")) return finish(r.data);
    setDone(r.data);
  };
  if (done)
    return (
      <TaskDialog title="Add people" sub={addedLine(done)} onClose={() => finish(done)} width={520}>
        <ul style={{ margin: 0, padding: 0, listStyle: "none", border: "1px solid var(--ar-line)", borderRadius: 8 }}>
          {done.map((d, i) => (
            <li key={`${d.email}${i}`} style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", padding: "8px 12px", borderTop: i ? "1px solid var(--ar-raised)" : undefined, fontSize: 13 }}>
              <span style={{ flex: "1 1 200px", minWidth: 0, overflowWrap: "anywhere" }}>{d.email}</span>
              <Chip tone={d.result === "added" ? "ok" : d.result === "exists" ? "neutral" : "err"}>{d.result === "added" ? "Added" : d.result === "exists" ? "On the list already" : "Not added"}</Chip>
              {d.result === "exists" && <span style={{ ...HINT, flexBasis: "100%" }}>{d.name || "No name"}, {d.lastSignIn ? `last signed in ${day(d.lastSignIn)}` : "not signed in yet"}. {d.expired ? "Their invite has expired: open them on the list and extend it." : "Check that this is who you mean."}</span>}
              {d.why && <span style={{ ...HINT, flexBasis: "100%" }}>{d.why[0].toUpperCase() + d.why.slice(1)}.</span>}
            </li>
          ))}
        </ul>
      </TaskDialog>
    );
  return (
    <TaskDialog title="Add people" sub="They are found by this address when they first sign in, within 14 days. Give access now, and it is ready for them." go={people.length > 1 ? `Add ${people.length} people` : "Add"} busy={busy} problems={problems} onGo={() => void go()} onClose={onClose} width={520}>
      <Labelled label="Email addresses" hint="One per line. A name may go first: Ana Rao <ana.rao@example.com>">
        <textarea ref={first} value={text} onChange={(e) => (setText(e.target.value), setProblems([]))} rows={5} aria-label="Email addresses" className="ar-input" style={{ width: "100%", height: "auto", padding: "8px 12px", fontSize: 13, lineHeight: 1.5, resize: "vertical" }} />
      </Labelled>
      <p style={HINT}>Being on this list does not let them past your company&rsquo;s sign-in: that is set up in Google or Entra.</p>
      <Ticket value={reason} onChange={setReason} />
    </TaskDialog>
  );
}
