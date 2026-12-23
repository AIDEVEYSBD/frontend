"use client";

import { absoluteTime } from "../kit/metaText";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ComeBackActions } from "./come-back";
import { DrillModal } from "../drill";
import { TestAppLine } from "./test-app";
import { Button, ButtonLink, Chip } from "../kit/primitives";
import { Embedded } from "../shell/views";
import { ApplicationDashboard } from "../application-dashboard";
import { ScreenedWorkload } from "../screener-health";
import { AgentPolicy } from "./agent-policy";
import { Governance } from "./governance";
import { ModeBar } from "./rule-mode";
import { RecordBody, RotateDialog } from "../onboarding/record";
import { RecordRows } from "../onboarding/register";
import { AcceptanceRecord } from "../acceptance";
import { CriteriaDialog } from "../acceptance-dialogs";
import { AppSignInModal } from "../access/sso/apps";
import { GiveAccessWizard } from "../access/give-access";
import { accessText, appliesTo, mayText, words } from "../access/people-logic";
import { ReviewRows } from "../pick/wizard";
import { readApps, readGrants, readResourceScopes, sentenceOf, type App, type Grant } from "@/lib/api/access-ui";
import { BoundKeys, TagDialog } from "../access/bind-and-tag";
import { readWorkload, type WorkloadPage } from "@/lib/api/onboarding";
import { readsIdentity, useSession } from "@/lib/use-session";
import { useAgentLinks } from "@/lib/use-agent-links";
import { ConnectWithTeam } from "../connect/with-team";
import { canApprove, exact } from "../connect/parts";
import { ConnectState } from "../connect/state";
import { useConnectPage } from "../connect/use-page";
import { CardNextStep } from "./next-step";
import type { Who } from "@/lib/api/connect";
import { OwnConsole } from "./own-console";
import { OwnConsoleAndRunner } from "./own-console-form";
import { AgentsInsideAction } from "./agents-inside-action";
import { ChangeWhatItDoes } from "./what-it-does";
import { MadeOfActions } from "./made-of";
import { kindWords, TAB_WORDS, halfLine, isBlocked, tabsFor, unapprovedWord, waitingAcceptance, waitingApproval, type AppRow, type Tab } from "./rows";

/**
 * One onboarded thing's record: one tab per subject, only those that apply to it. Opened in place from Apps and agents
 * (a modal with Go to page) or as /workloads/[id]. Every action either half had stays here, through the dialog it had.
 *
 * Where a section goes (each is one line that draws nothing when it does not apply; it reads what it needs from `row`):
 *   Overview    1 state and actions   2 the register's record   3 subagents it declares   4 controls in force
 *   Approvals   1 approval   2 acceptance   3 lifecycle, attestations, versions   4 roll back and retire
 * An application's Overview is its dashboard, with the same two sections after it (`OverviewSections`).
 */
/**
 * `onChanged`: something the list shows changed and is read again now (access, keys, acceptance). `onSoftChange`: the
 * dashboard's or the agent panel's own change (block, remove, approve, detach), which they show themselves; the list is
 * read again when the record closes, so a removed app's record does not vanish under the person reading it. `attest`: the
 * record was opened to attest it.
 */
export function RecordTabs({ row, tab, onTab, onChanged, onSoftChange, attest }: { row: AppRow; tab: Tab; onTab: (t: Tab) => void; onChanged: () => void; onSoftChange?: () => void; attest?: boolean }) {
  // A change made in a tab (an approval) moves the mode shown above the tabs, which is then read again.
  const [tick, setTick] = useState(0);
  const soft = () => {
    setTick((n) => n + 1);
    onSoftChange?.();
  };
  /** Blocked or unblocked: it stays in the list, so the list is read again at once and the red line above the tabs follows. */
  const blocked = () => {
    setTick((n) => n + 1);
    onChanged();
  };
  const tabs = tabsFor(row);
  const shown = tabs.includes(tab) ? tab : tabs[0];
  const reg = row.register;
  // Whatever changed it (disconnected, blocked, a new key), the list is read again or `tick` moves: never the state from before beside it.
  const version = useMemo(() => ({ reg, app: row.app, tick }), [reg, row.app, tick]);
  return (
    <ScreenedWorkload.Provider value={reg && !reg.retired ? row.id : ""}>
    <div className="flex flex-col">
      <BlockedLine row={row} />
      {reg && (reg.kind === "agent" || reg.kind === "application") && !reg.retired && (
        <div className="px-[22px] pt-4 pb-2 empty:hidden">
          <ModeBar subject={{ id: row.id, name: row.name, kind: reg.kind, approved: !waitingApproval(row) }} initial={reg.rule_mode ?? null} tick={tick} onChanged={onChanged} />
        </div>
      )}
      <div role="tablist" aria-label={`${row.name} record`} className="flex flex-wrap gap-x-1 border-b border-line px-[22px]">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={t === shown}
            data-record-tab={t}
            onClick={() => onTab(t)}
            className={`focusable -mb-px border-b-2 px-3 py-2 text-[13px] font-medium whitespace-nowrap ${t === shown ? "border-[var(--ar-accent)] text-fg" : "border-transparent text-dim hover:text-fg"}`}
          >
            {TAB_WORDS[t]}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-4 px-[22px] py-4" role="tabpanel">
        {shown === "overview" && <ComeBackActions row={row.register} onChanged={onChanged} />}
        {shown === "overview" && <Overview row={row} version={version} onChanged={soft} onBlocked={blocked} onConnect={() => onTab("connect")} />}
        {shown === "overview" && row.register && <OwnConsoleAndRunner id={row.id} onChanged={soft} />}
        {shown === "policy" && reg && (reg.kind === "agent" || reg.kind === "application") && !reg.retired && (
          <Link href={`/limits?app=${encodeURIComponent(row.id)}`} className="focusable w-fit rounded-sm text-[12.5px] text-dim underline" data-all-limits="">
            All its limits
          </Link>
        )}
        {shown === "policy" && row.application && <ApplicationDashboard id={row.id} inRecord="policy" onChanged={soft} onBlocked={blocked} />}
        {shown === "policy" && !row.application && row.attached && <AgentPolicy id={row.id} name={row.name} retired={Boolean(row.register?.retired)} onChanged={soft} onBlocked={blocked} />}
        {shown === "connect" && <ConnectWithTeam reference={connectRef(row)} name={row.name} />}
        {shown === "access" && <Access row={row} onChanged={onChanged} />}
        {shown === "keys" && <Keys row={row} onChanged={onChanged} />}
        {shown === "approvals" && <Approvals row={row} onChanged={onChanged} />}
        {shown === "approvals" && row.register && <Governance id={row.id} name={row.name} retired={Boolean(row.register.retired)} attest={attest} />}
        {/* Approvals 4. Roll back and retire (approvals): one line here, with shown === "approvals". */}
      </div>
    </div>
    </ScreenedWorkload.Provider>
  );
}

/** Said first on a blocked one's page, over every tab: nothing below is in force while it stands. */
export function BlockedLine({ row }: { row: AppRow }) {
  if (!isBlocked(row) || row.register?.disconnected || row.register?.retired) return null;
  const why = row.register?.blocked && row.register.blocked !== "blocked" ? row.register.blocked : "";
  const by = row.register?.blockedBy;
  return (
    <p role="status" data-blocked={row.id} className="m-0 flex flex-wrap items-center gap-2 border-b border-line px-[22px] py-3 text-[12.5px]">
      <Chip tone="err">Blocked</Chip>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {[by?.by && `By ${by.by}`, by?.at && absoluteTime(by.at)].filter(Boolean).join(", ")}
        {why ? `${by ? ": " : ""}${why}. ` : by ? ". " : ""}Its key is refused until it is unblocked under Policy and prompts.
      </span>
    </p>
  );
}

/** How Connect names it: a workload by its id, an app that only signs people in by its name. */
const connectRef = (row: AppRow): string => (row.kind === "signin" ? `app:${row.app?.name ?? row.id}` : row.id);

/** The modal a row opens: the record over the list, with Go to page to its own page. */
export function RecordModal({ row, tab, onTab, onClose, onChanged, onSoftChange }: { row: AppRow; tab: Tab; onTab: (t: Tab) => void; onClose: () => void; onChanged: () => void; onSoftChange?: () => void }) {
  return (
    <DrillModal
      title={row.name}
      subtitle={[kindWords(row), row.owner ? `owner ${row.owner}` : ""].filter(Boolean).join(" · ")}
      href={row.kind === "signin" ? undefined : `/workloads/${encodeURIComponent(row.id)}${tab !== "overview" ? `?tab=${tab}` : ""}`}
      size="xl"
      onClose={onClose}
    >
      <RecordTabs row={row} tab={tab} onTab={onTab} onChanged={onChanged} onSoftChange={onSoftChange} />
    </DrillModal>
  );
}

/** The listed use case an agent runs, on the agent's record: the run's next step, and the use case's own record. */
function ListedEntry({ entry, onChanged }: { entry: AppRow; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("overview");
  return (
    <section data-listed-entry={entry.id} className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-4 py-3 text-[12.5px]">
      <span className="min-w-0 grow text-dim">
        {entry.register?.runner ? "This agent runs the listed use case" : "Once approved, this agent runs the listed use case"} <b className="text-fg">{entry.name}</b>.
      </span>
      {entry.register?.runner && <CardNextStep row={entry.register} />}
      <Button variant="secondary" h={32} onClick={() => setOpen(true)}>
        The use case&apos;s record
      </Button>
      {open && <RecordModal row={entry} tab={tab} onTab={setTab} onClose={() => setOpen(false)} onChanged={onChanged} />}
    </section>
  );
}

function Overview({ row, version, onChanged, onBlocked, onConnect }: { row: AppRow; /** Another value after each change: its connection is read again. */ version: unknown; onChanged: () => void; onBlocked: () => void; onConnect: () => void }) {
  const reference = connectRef(row);
  const connectable = tabsFor(row).includes("connect");
  const line = halfLine(row);
  const agentHref = useAgentLinks()(row.id).href;
  if (row.application && row.application.source === "application")
    return (
      <>
        {line && <p className="m-0 text-[12.5px] text-warn">{line}</p>}
        <span className="flex flex-wrap items-center gap-2">
          <MadeOfActions row={row} />
        </span>
        {connectable && <ConnectState reference={reference} version={version} onConnect={onConnect} />}
        <ApplicationDashboard id={row.id} inRecord="activity" onChanged={onChanged} onBlocked={onBlocked} />
        <OverviewSections row={row} onChanged={onChanged} />
      </>
    );
  const a = row.attached;
  return (
    <>
      {line && <p className="m-0 text-[12.5px] text-warn">{line}</p>}
      <span className="flex flex-wrap items-center gap-2">
        <Chip>{kindWords(row)}</Chip>
        {waitingApproval(row) && <Chip tone="warn">{unapprovedWord(row)}</Chip>}
        {waitingAcceptance(row) && <Chip tone="warn">Waiting for acceptance</Chip>}
        {a?.blocked && !row.register?.disconnected && <Chip tone="err">Blocked</Chip>}
        <OwnConsole url={row.register?.console_url} />
        <AgentsInsideAction row={row} />
        <MadeOfActions row={row} />
        {row.application && row.application.source !== "application" && agentHref && (
          <ButtonLink href={agentHref} variant="secondary" h={32}>
            Open the agent
          </ButtonLink>
        )}
      </span>
      {row.entry && <ListedEntry entry={row.entry} onChanged={onChanged} />}
      {row.kind === "declared" && row.register && !row.register.retired && (row.register.runner || !row.shownWith) && <CardNextStep row={row.register} />}
      {connectable && <ConnectState reference={reference} version={version} onConnect={onConnect} />}
      {row.register && (
        <section className="flex flex-col rounded-md border border-line bg-surface px-4 py-2">
          <RecordRows w={row.register} kind={kindWords(row)} changeLine={<ChangeWhatItDoes w={row.register} onChanged={onChanged} />} />
        </section>
      )}
      {row.kind === "signin" && row.app && (
        <ReviewRows
          rows={[
            ["What people do", (row.app.actions ?? []).map((x) => x.means || words(x.name)).join(", ") || "Nothing yet"],
            ["Roles", (row.app.roles ?? []).map((r) => r.label || words(r.name)).join(", ") || "None yet"],
          ]}
        />
      )}
      <OverviewSections row={row} onChanged={onChanged} />
    </>
  );
}

/** The Overview's later sections, in order, the same for every kind. */
function OverviewSections({ row, onChanged }: { row: AppRow; onChanged: () => void }) {
  return (
    <>
      {row.register?.test_app !== undefined && <TestAppLine id={row.id} name={row.name} value={row.register.test_app} onChanged={onChanged} />}
      {/* 3. Subagents it declares (runs): one line here. */}
      {/* 4. Controls in force on it (counts): one line here. */}
    </>
  );
}

/** The authz app that is this thing, or is bound to it: roles, who holds them, Give access, its sign-in set-up. */
/** The scopes a record is tagged with, and the button that changes them (the record's kind: a workload, or a sign-in app). */
function Scopes({ row, onChanged }: { row: AppRow; onChanged: () => void }) {
  const { can, session } = useSession();
  const reads = readsIdentity(session);
  const kind = row.kind === "signin" ? "app" : "workload";
  const id = row.kind === "signin" ? (row.app?.name ?? "") : row.id;
  const [refs, setRefs] = useState<{ list: string[] | null; error: string }>({ list: null, error: "" });
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!id || !reads) return;
    let live = true;
    void readResourceScopes(kind, id).then((r) => live && setRefs(r.state === "ok" ? { list: r.data.map((v) => v.label || v.value), error: "" } : { list: null, error: sentenceOf(r) }));
    return () => {
      live = false;
    };
  }, [kind, id, tick, reads]);
  if (!reads) return null;
  return (
    <section className="flex flex-col gap-2">
      <span className="flex flex-wrap items-center gap-2">
        <h3 className="m-0 grow text-[13px] font-semibold">Its scopes</h3>
        {can("iam") && (
          <Button variant="secondary" h={30} onClick={() => setOpen(true)}>
            Change its scopes
          </Button>
        )}
      </span>
      <p className="m-0 text-[12.5px] text-dim">
        {refs.error ? `They could not be read: ${refs.error}` : !refs.list ? "Reading…" : refs.list.length ? refs.list.join(", ") : "None: only access that applies everywhere sees it."}
      </p>
      {open && (
        <TagDialog
          kind={kind}
          id={id}
          name={row.name}
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            setTick((t) => t + 1);
            onChanged();
          }}
        />
      )}
    </section>
  );
}

function Access({ row, onChanged }: { row: AppRow; onChanged: () => void }) {
  const { can, session } = useSession();
  const may = can("iam");
  const app = row.app;
  const [grants, setGrants] = useState<{ list: Grant[] | null; error: string }>({ list: null, error: "" });
  const [apps, setApps] = useState<App[] | null>(null);
  const [open, setOpen] = useState<"give" | "signin" | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!app) return;
    let live = true;
    void Promise.all([readGrants({ app: app.name }), readGrants({ app: app.name, state: "pending" }), readApps()]).then(([g, p, a]) => {
      if (!live) return;
      setGrants(g.state === "ok" ? { list: [...g.data, ...(p.state === "ok" ? p.data : [])], error: "" } : { list: null, error: sentenceOf(g) });
      setApps(a.state === "ok" ? a.data : [app]);
    });
    return () => {
      live = false;
    };
  }, [app, tick]);
  if (!app && row.halves.access === "unread")
    return (
      <>
        <Scopes row={row} onChanged={onChanged} />
        <p className="m-0 text-[12.5px] text-dim">{readsIdentity(session) ? "Its sign-in and roles could not be read. Reload the page to try again." : "Only an access admin or an auditor can see its sign-in, roles and scopes."}</p>
      </>
    );
  if (!app)
    return (
      <>
        <Scopes row={row} onChanged={onChanged} />
        <p className="m-0 text-[12.5px] text-dim">
          {row.kind === "agent" ? "An agent signs in with its key, not through Saros's sign-in; who may run it is set by its policy." : "It has no roles or sign-in of its own in Saros."}
        </p>
      </>
    );
  return (
    <>
      <Scopes row={row} onChanged={onChanged} />
      <span className="flex flex-wrap items-center gap-2">
        <Button variant={may ? "primary" : "disabled"} h={32} disabled={!may} title={may ? undefined : "Needs the access admin permission."} onClick={() => setOpen("give")}>
          Give access
        </Button>
        <Button variant="secondary" h={32} onClick={() => setOpen("signin")}>
          Its sign-in set-up
        </Button>
        <ButtonLink href="/access/roles" variant="ghost" h={32}>
          Edit its roles
        </ButtonLink>
      </span>
      <section className="flex flex-col gap-2">
        <h3 className="m-0 text-[13px] font-semibold">Roles</h3>
        {!(app.roles ?? []).length && <p className="m-0 text-[12.5px] text-faint">No roles yet: nobody can be let in until it has one.</p>}
        {(app.roles ?? []).map((r) => (
          <div key={r.name} className="rounded-lg border border-line px-3 py-2">
            <span className="block text-[13px] font-medium">{r.label || words(r.name)}</span>
            <span className="block text-[12px] text-dim">May: {mayText(app, r)}</span>
          </div>
        ))}
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="m-0 text-[13px] font-semibold">Who has access</h3>
        {grants.error && <p className="m-0 text-[12.5px] text-err">Who has access could not be read: {grants.error}</p>}
        {!grants.list && !grants.error && <p className="m-0 text-[12.5px] text-faint">Reading who has access…</p>}
        {grants.list && !grants.list.length && <p className="m-0 text-[12.5px] text-faint">Nobody yet.</p>}
        {grants.list?.map((g) => (
          <div key={g.id} className="flex flex-wrap items-center gap-x-3 rounded-lg border border-line px-3 py-2 text-[12.5px]">
            <span className="min-w-0 grow">
              <span className="font-medium">{g.principal.label}</span> · {accessText(g, apps)} · applies to {appliesTo(g)}
            </span>
            {g.state === "pending" && <Chip tone="warn">Waiting for approval</Chip>}
            <ButtonLink href={g.principal.kind === "user" ? `/access/users?user=${encodeURIComponent(g.principal.id)}` : "/access/users"} variant="ghost" h={32}>
              Open
            </ButtonLink>
          </div>
        ))}
      </section>
      <BoundKeys app={app} onChanged={() => onChanged()} />
      {open === "give" && (
        <GiveAccessWizard
          apps={apps}
          app={app.name}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            setTick((t) => t + 1);
            onChanged();
          }}
        />
      )}
      {open === "signin" && <AppSignInModal app={app} onClose={() => setOpen(null)} />}
    </>
  );
}

/** The register's record of it: digests, keys, controls in force, workers; Rotate key. */
function Keys({ row, onChanged }: { row: AppRow; onChanged: () => void }) {
  const [w, setW] = useState<{ page: WorkloadPage | null; error: string; read: boolean }>({ page: null, error: "", read: false });
  const [tick, setTick] = useState(0);
  const [rotating, setRotating] = useState(false);
  const { can } = useSession();
  useEffect(() => {
    let live = true;
    readWorkload(row.id).then(
      (p) => live && setW({ page: p, error: "", read: true }),
      (e: Error) => live && setW({ page: null, error: e.message, read: true }),
    );
    return () => {
      live = false;
    };
  }, [row.id, tick]);
  if (!w.read) return <p className="m-0 text-[12.5px] text-faint">Reading its record…</p>;
  if (w.error) return <p className="m-0 text-[12.5px] text-err">Its record could not be read: {w.error}</p>;
  if (!w.page) return <p className="m-0 text-[12.5px] text-dim">It is not on the register, so no key is recorded for it.</p>;
  const page = w.page;
  return (
    <>
      {!page.retired && (
        <span>
          <Button variant={can("configure") ? "secondary" : "disabled"} h={32} disabled={!can("configure")} onClick={() => setRotating(true)}>
            Rotate key
          </Button>
        </span>
      )}
      <Embedded.Provider value>
        <RecordBody w={page} />
      </Embedded.Provider>
      {rotating && (
        <RotateDialog
          w={page}
          onClose={() => setRotating(false)}
          onDone={() => {
            setTick((t) => t + 1);
            onChanged();
          }}
        />
      )}
    </>
  );
}

/** Its approval in words: who gave it and when, or who asked and who can give it. The people come from the service's own rule. */
export function approvalLine(row: AppRow, approvers: Who | null): string {
  const a = row.register?.approval;
  if (!a) return "No approval is asked of it.";
  if (a.state === "approved") return `Approved${a.by ? ` by ${a.by}` : ""}${a.at ? `, ${exact(a.at)}` : ""}.`;
  if (a.state === "rejected") return "Rejected. Change its policy and send it for approval again.";
  const asked = a.proposed_by.length ? `; asked for by ${a.proposed_by.join(", ")}` : "";
  const who = approvers ? ` ${canApprove(approvers)}` : "";
  return `${unapprovedWord(row)}${asked}. ${a.works ? "Its calls go on meanwhile." : "Its calls are refused until then."}${who}`;
}

/** Where its approvals stand, and its use case's acceptance record with every action the record takes. */
function Approvals({ row, onChanged }: { row: AppRow; onChanged: () => void }) {
  const { session, can } = useSession();
  const [opening, setOpening] = useState(false);
  const r = row.register;
  const a = r?.approval;
  const waits = waitingApproval(row) && a?.state !== "rejected";
  const { page } = useConnectPage(waits ? row.id : null, r);
  return (
    <>
      <section className="flex flex-col gap-2">
        <h3 className="m-0 text-[13px] font-semibold">Approval</h3>
        <p className="m-0 text-[12.5px] text-dim">
          {approvalLine(row, page?.approval?.approvers ?? null)}
          {r?.use_case ? ` Its use case "${r.use_case.name}" is ${r.use_case.state.replace(/_/g, " ")}.` : ""}
        </p>
        <span className="flex flex-wrap gap-2">
          {r && r.kind !== "declared" && (
            <ButtonLink href={`/onboarding/${r.kind === "agent" ? "agent" : "application"}/${encodeURIComponent(r.id)}`} variant="secondary" h={32}>
              Approval progress
            </ButtonLink>
          )}
          {waits && page?.approval?.approvers?.link && (
            <ButtonLink href="/approvals" variant="ghost" h={32}>
              Open Approvals
            </ButtonLink>
          )}
        </span>
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="m-0 text-[13px] font-semibold">Acceptance</h3>
        {row.acceptance ? (
          <AcceptanceRecord record={row.acceptance} name={r?.use_case?.name} me={{ sub: session?.sub ?? "", email: session?.email ?? "" }} onChanged={onChanged} />
        ) : (
          <>
            <p className="m-0 text-[12.5px] text-dim">{r?.use_case ? "No acceptance record yet: its criteria and who signs them are not set." : "It has no use case, so nothing is accepted for it."}</p>
            {r?.use_case && (
              <span>
                <Button variant={can("configure") ? "secondary" : "disabled"} h={32} disabled={!can("configure")} onClick={() => setOpening(true)}>
                  Set criteria and sign-off
                </Button>
              </span>
            )}
          </>
        )}
      </section>
      {opening && r?.use_case && (
        <CriteriaDialog
          record={null}
          name={r.use_case.name}
          choices={[{ key: r.use_case.workload || r.id, name: r.use_case.name }]}
          onClose={() => setOpening(false)}
          onDone={() => {
            setOpening(false);
            onChanged();
          }}
        />
      )}
    </>
  );
}
