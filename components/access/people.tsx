"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { PageHeader } from "../section";
import { Button, ButtonLink, Card, Chip, SearchField, Segmented, TableHead, TableRow, TextField } from "../kit/primitives";
import { DrillModal } from "../drill";
import { Part } from "../pick/wizard";
import { Embedded, ViewSwitch, useView } from "../shell/views";
import { SessionsView } from "../sessions";
import { TemplateDownload, WorkbookDialog } from "./editor/dialogs";
import { ReasonProvider } from "./editor/reason";
import { useSession } from "@/lib/use-session";
import { USERS_MOST, createUser, readApps, readGrants, readPendingReviews, readRoleSourceOf, readUsers, sentenceOf, type App, type Grant, type Reviews, type User } from "@/lib/api/access-ui";
import { readUsers as readSignIns } from "@/lib/api/l2";
import { day } from "./logic";
import { FIRST_SIGN_IN_LINE, ROW_FILTERS, accessRows, accessText, addPeopleOffered, appliesTo, filterRows, teamsOf, type AccessRow, type RowFilter, type SignedIn } from "./people-logic";
import { GiveAccessWizard } from "./give-access";
import { PersonModal } from "./person-modal";
import { useRead } from "./parts";
import { seedSource } from "./role-source";
import { RoleSourceBlock } from "./role-source-parts";

/**
 * Users and access: everyone who can sign in or holds access (people and directory groups), what each holds, where it
 * applies, when it ends, and what waits for approval. A row opens the person; every task starts from a button and runs
 * as a wizard: Give access, Add people (Entra sign-in only), Import from Excel. The spreadsheet editor stays one click
 * away for organisation-wide work.
 */
const VIEWS = [
  { value: "people", label: "People" },
  { value: "sessions", label: "Live sessions" },
] as const;
type View = (typeof VIEWS)[number]["value"];
const IDS = VIEWS.map((v) => v.value) as View[];

interface Data {
  users: User[];
  signedIn: SignedIn[];
  grants: Grant[];
  reviews: Reviews | null;
  apps: App[] | null;
}

export function UsersAndAccessPage() {
  return (
    <Suspense>
      <ReasonProvider>
        <Body />
      </ReasonProvider>
    </Suspense>
  );
}

function useData(tick: number): { data: Data | null; error: string } {
  const [got, setGot] = useState<{ data: Data | null; error: string }>({ data: null, error: "" });
  useEffect(() => {
    let live = true;
    void Promise.all([
      readUsers(),
      readGrants({ state: "live" }),
      readGrants({ state: "pending" }),
      readPendingReviews(),
      readApps(),
      readSignIns().then(
        (p) => ((p as unknown as { users?: SignedIn[] }).users ?? []) as SignedIn[],
        () => [] as SignedIn[],
      ),
    ]).then(([u, live1, pend, rev, apps, people]) => {
      if (!live) return;
      if (u.state !== "ok") return setGot({ data: null, error: `The people could not be read: ${sentenceOf(u)}` });
      if (live1.state !== "ok") return setGot({ data: null, error: `Their access could not be read: ${sentenceOf(live1)}` });
      setGot({
        data: {
          users: u.data,
          signedIn: people,
          grants: [...live1.data, ...(pend.state === "ok" ? pend.data : [])],
          reviews: rev.state === "ok" ? rev.data : null,
          apps: apps.state === "ok" ? apps.data : null,
        },
        error: "",
      });
    });
    return () => {
      live = false;
    };
  }, [tick]);
  return got;
}

function Body() {
  const params = useSearchParams();
  const [view, setView] = useView<View>(IDS, "view");
  const { session, can, loaded } = useSession();
  const may = can("iam");
  const [tick, setTick] = useState(0);
  const { data, error } = useData(tick);
  // Where roles come from: under ROLE_SOURCE=iam the IAM block over the list, and the mode the person modal reads by.
  const roleSource = useRead(() => readRoleSourceOf());
  const [now] = useState(() => Date.now());
  const [filter, setFilter] = useState<RowFilter>(() => {
    const f = params?.get("filter");
    return f === "review" || f === "waiting" || f === "held" || f === "none" ? f : "all";
  });
  const [q, setQ] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [giving, setGiving] = useState<{ who?: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState("");
  const rows = useMemo(() => (data ? accessRows(data.users, data.signedIn, data.grants, data.reviews, now) : []), [data, now]);
  const teams = useMemo(() => teamsOf(data?.signedIn ?? []), [data]);
  const shown = filterRows(rows, filter, q);
  const changed = (text: string) => {
    setNotice(text);
    setTick((t) => t + 1);
  };
  // `?person=<sign-in subject>` (an old /iam link), `?user=<id>` (a directory move's Go to page) or `?filter=` act whenever the
  // address comes to say them, once the list is read (a link on this page changes only the query).
  const query = params?.toString() ?? "";
  const [handled, setHandled] = useState<string | null>(null);
  if (data && handled !== query) {
    setHandled(query);
    const person = params?.get("person") ?? "";
    const user = params?.get("user") ?? "";
    const f = params?.get("filter");
    if (f === "review" || f === "waiting" || f === "held" || f === "none") setFilter(f);
    if (person || user) {
      const hit = rows.find((r) => (user && r.id === user) || (person && r.signedIn?.sub === person));
      if (hit) setOpenKey(hit.key);
      else setNotice("The person in the link is not on the list.");
    }
  }
  const open = openKey ? rows.find((r) => r.key === openKey) : null;
  const entra = addPeopleOffered(session?.via);
  const T = "minmax(0,1.3fr) minmax(0,1.5fr) minmax(0,1fr) 110px minmax(0,1fr)";
  return (
    <div className="flex w-full flex-col">
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 px-5 pt-7">
        <PageHeader
          title="Users and access"
          action={
            <>
              <ButtonLink href="/iam/data" variant="ghost" h={32}>
                Edit all access data as a table
              </ButtonLink>
              <TemplateDownload disabled={!may} />
              <Button variant="secondary" h={32} disabled={!may} onClick={() => setImporting(true)}>
                Import from Excel
              </Button>
              {loaded && entra && (
                <Button variant="secondary" h={32} disabled={!may} onClick={() => setAdding(true)}>
                  Add people
                </Button>
              )}
              <Button variant={may && data ? "primary" : "disabled"} h={32} disabled={!may || !data} title={may ? undefined : "Giving access needs the access admin permission."} onClick={() => setGiving({})}>
                Give access
              </Button>
            </>
          }
        >
          Who can sign in, what each person may do and where, and what waits for a second admin.
        </PageHeader>
        <ViewSwitch label="Users and access" views={[...VIEWS]} value={view} onChange={setView} />
        {notice && (
          <p role="status" className="m-0 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-2.5 text-[12.5px] text-fg">
            <span className="min-w-0 grow">{notice}</span>
            <Button variant="secondary" h={28} onClick={() => setNotice("")}>
              Dismiss
            </Button>
          </p>
        )}
      </div>
      {view === "sessions" ? (
        <Embedded.Provider value>
          <SessionsView />
        </Embedded.Provider>
      ) : (
        <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 px-5 py-5">
          <div className="flex flex-wrap items-center gap-3">
            <Segmented
              label="Show"
              size="filter"
              value={filter}
              onChange={setFilter}
              options={ROW_FILTERS.map((f) => ({ value: f.value, label: data && f.value !== "all" ? `${f.label} ${filterRows(rows, f.value, "").length}` : f.label }))}
            />
            <span className="grow" />
            <SearchField value={q} onChange={setQ} placeholder="Name, address, team or role" label="Search people" style={{ width: 280, maxWidth: "100%" }} />
          </div>
          {!entra && loaded && <p className="m-0 text-[12px] text-faint">{FIRST_SIGN_IN_LINE}</p>}
          <RoleSourceBlock read={roleSource.read} />
          {data && data.users.length >= USERS_MOST && <p className="m-0 text-[12px] text-warn">Showing the {USERS_MOST} people seen most recently; search finds only among them.</p>}
          <Card>
            <TableHead template={T} cols={[{ label: "Who" }, { label: "Access" }, { label: "Applies to" }, { label: "Ends" }, { label: "Status" }]} />
            {error && <p className="px-4 py-3 text-[12.5px] text-err">{error}</p>}
            {!data && !error && <p className="px-4 py-3 text-[12.5px] text-faint">Reading who has access…</p>}
            {data && !shown.length && <p className="px-4 py-3 text-[12.5px] text-faint">{rows.length ? "Nobody matches." : "Nobody has signed in or been given access yet."}</p>}
            {shown.map((r) => (
              <TableRow key={r.key} template={T} onClick={() => setOpenKey(r.key)} title={`Open ${r.name}`}>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-[13px] font-medium text-fg">{r.name}</span>
                  <span className="truncate text-[11.5px] text-faint">{r.kind === "group" ? "Directory group" : r.email || ""}</span>
                </span>
                <span className="min-w-0 text-[12.5px] text-fg">{accessCell(r, data?.apps ?? null)}</span>
                <span className="min-w-0 truncate text-[12.5px] text-dim">{whereCell(r)}</span>
                <span className="tnum text-[12.5px] text-dim">{r.ends ? day(r.ends) : r.grants.length ? "No end" : DASH}</span>
                <span className="flex flex-wrap gap-1">
                  {r.user?.state === "disabled" && <Chip tone="err">Account disabled</Chip>}
                  {r.held && <Chip tone="err">Held out</Chip>}
                  {r.waiting > 0 && <Chip tone="warn">{r.waiting === 1 ? "Waiting for approval" : `${r.waiting} waiting for approval`}</Chip>}
                  {r.reviewDue && <Chip tone="warn">Review due</Chip>}
                  {!r.grants.length && !r.held && <Chip>No access</Chip>}
                  {r.user?.state !== "disabled" && !r.held && !r.waiting && !r.reviewDue && r.grants.length > 0 && <span className="text-[12.5px] text-faint">{DASH}</span>}
                </span>
              </TableRow>
            ))}
          </Card>
          {session?.signInCutoff && (
            // The cut-off sentence in full on hover; on the page only its lead, as one short line.
            <p className="m-0 text-[12px] text-faint" data-cutoff="" title={session.signInCutoff}>
              <span className="cursor-help underline decoration-dotted underline-offset-2">{cutoffLead(session.signInCutoff)}</span>
            </p>
          )}
        </div>
      )}
      {open && data && (
        <PersonModal
          row={open}
          apps={data.apps}
          roleSource={roleSource.read?.state === "ok" ? roleSource.read.data : null}
          teams={teams}
          groupNames={Object.fromEntries(rows.filter((r) => r.kind === "group").map((r) => [r.id, r.name]))}
          onClose={() => setOpenKey(null)}
          onGive={() => setGiving({ who: `${open.kind}:${open.id}` })}
          onChanged={changed}
        />
      )}
      {giving && (
        <GiveAccessWizard
          apps={data?.apps ?? null}
          who={giving.who}
          onClose={() => setGiving(null)}
          onNewPerson={entra ? () => (setGiving(null), setAdding(true)) : undefined}
          onDone={(text) => {
            setGiving(null);
            changed(text);
          }}
        />
      )}
      {adding && (
        <AddPeople
          onClose={() => setAdding(false)}
          onDone={(text, id) => {
            setAdding(false);
            changed(text);
            if (id) setGiving({ who: `user:${id}` });
          }}
        />
      )}
      {importing && (
        <WorkbookDialog
          onClose={() => setImporting(false)}
          onDone={(text) => {
            setImporting(false);
            changed(text);
          }}
        />
      )}
    </div>
  );
}

/** What an empty cell shows. */
const DASH = "\u2014";

/** The cut-off sentence's lead ("People sign in through IAP."): the rest is on hover. */
function cutoffLead(text: string): string {
  const cut = text.indexOf(":");
  return cut > 0 ? `${text.slice(0, cut)}.` : text;
}

function accessCell(r: AccessRow, apps: App[] | null): string {
  if (!r.grants.length) return DASH;
  // A grant the deployment's role map or Google Cloud IAM made says so, from its granted_via alone (its binding is read in the person's modal).
  const names = [...new Set(r.grants.map((g) => (seedSource(g.ticket) ? `${accessText(g, apps)} (${seedSource(g.ticket)})` : accessText(g, apps))))];
  return names.length > 2 ? `${names.slice(0, 2).join("; ")} and ${names.length - 2} more` : names.join("; ");
}

function whereCell(r: AccessRow): string {
  const all = [...new Set(r.grants.map(appliesTo))];
  return all.length > 1 ? `${all[0]} and more` : (all[0] ?? DASH);
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Add people before they first sign in (Entra sign-in only): their name and address, and the Entra object id Saros matches
 * them by. Then Give access opens for them.
 */
function AddPeople({ onClose, onDone }: { onClose: () => void; onDone: (text: string, id: string | null) => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [oid, setOid] = useState("");
  const [ticket, setTicket] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    if (!name.trim()) return setProblem("Give their name.");
    if (!GUID.test(oid.trim())) return setProblem("Their Entra object id is the 36-character id from Entra (8-4-4-4-12).");
    setBusy(true);
    const r = await createUser({ entra_oid: oid.trim(), name: name.trim(), ...(email.trim() ? { email: email.trim() } : {}) }, ticket);
    setBusy(false);
    if (r.state !== "ok") return setProblem(sentenceOf(r));
    onDone(`${name.trim()} is added. Give them access next.`, r.data.id);
  };
  return (
    <DrillModal
      title="Add a person"
      subtitle="Before their first sign-in, so access can be ready for them."
      size="md"
      onClose={() => !busy && onClose()}
      foot={
        <>
          <Button variant="secondary" h={32} disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" h={32} disabled={busy} onClick={() => void go()}>
            {busy ? "Adding…" : "Add and give access"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 px-[22px] py-4">
        <Part label="Name">
          <TextField value={name} onChange={(e) => setName(e.target.value)} h={34} aria-label="Name" autoFocus />
        </Part>
        <Part label="Work address (optional)">
          <TextField type="email" value={email} onChange={(e) => setEmail(e.target.value)} h={34} aria-label="Work address" />
        </Part>
        <Part label="Entra object id" hint="From their Entra profile; Saros matches them by it when they first sign in.">
          <TextField value={oid} onChange={(e) => setOid(e.target.value)} h={34} aria-label="Entra object id" style={{ fontFamily: "var(--ar-mono)" }} />
        </Part>
        <Part label="Ticket or reason (optional)">
          <TextField value={ticket} onChange={(e) => setTicket(e.target.value)} h={34} aria-label="Ticket or reason" />
        </Part>
        {problem && <p role="alert" className="m-0 text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}
