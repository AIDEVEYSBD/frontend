"use client";

import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { RowOf } from "@/components/block-boundary";
import { Suspense, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "../section";
import { Button, Card, Chip, SearchField, TableHead, TableRow } from "../kit/primitives";
import { Pick } from "../select";
import { RequestsView, useRequests, waitingFor } from "../add/entry";
import { AddStart, addsATool, useOffer } from "../onboarding/add-tool";
import { NO_RIGHT_LINE, addLabel, mayAdd } from "@/lib/may-add";
import { RequestDialog } from "../add/request-view";
import type { AddRequest } from "@/lib/api/add-requests";
import { onboardOf } from "../onboarding/register";
import { RegisterUseCases } from "../onboarding/register";
import { useMachineOrigin, useSession } from "@/lib/use-session";
import { gatewayLine } from "./list-lines";
import { costLine } from "../applications-parts";
import { RecordModal } from "./record";
import { FILTER_WORDS, KIND_WORDS, filterOf, halfLine, isBlocked, notConnected, rowNamed, rowsFor, unapprovedWord, waitingAcceptance, waitingApproval, type AppRow, type Filter, type Tab, whatItDoes } from "./rows";
import { filterCount, filterNote, totalsOf } from "./list-figures";
import type { PauseInfo } from "@/lib/api/l5";
import { StatTiles, absoluteTime, relativeTime } from "../kit/meta";
import { useAppRows } from "./use-rows";
import { landingOf } from "@/lib/agent-link";
import { RetiredNames } from "./retired-names";

/**
 * Apps and agents: every onboarded thing once (chatbots, chatbots with documents, agents, workloads and sign-in apps),
 * joined by id across the registers that each hold a half. A row opens its record in place; Onboard is the page's one
 * primary. Waiting for approval and Waiting for acceptance are filters, not pages.
 */
export function AppsPage() {
  return (
    <Suspense>
      <Body />
    </Suspense>
  );
}

const TABS: Tab[] = ["overview", "policy", "connect", "access", "keys", "approvals"];

/** The address of the page with these query values changed (empty values removed), the rest kept. */
export function withQuery(path: string, current: string, patch: Record<string, string | null>): string {
  const q = new URLSearchParams(current);
  for (const [k, v] of Object.entries(patch)) {
    if (v) q.set(k, v);
    else q.delete(k);
  }
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

function Body() {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname() || "/workloads";
  const query = params?.toString() ?? "";
  const { rows, error, partial, held, heldError, spend, unread, reload } = useAppRows();
  const { session, loaded, failure } = useSession();
  const machine = useMachineOrigin();
  // The gateway's address is for the people who wire an app to it (its record and the onboarding guide say it); the
  // list says only when it could not be read or apps outside cannot reach it (the setting's words on hover).
  const gw = gatewayLine(machine, failure);
  const [q, setQ] = useState("");
  const [done, setDone] = useState("");
  /** The open record changed something its own panel shows: the list is read again when it closes. */
  const [dirty, setDirty] = useState(false);
  const filter = filterOf(params?.get("tab"));
  const openId = params?.get("open") ?? "";
  const recTab = (TABS as string[]).includes(params?.get("rec") ?? "") ? (params?.get("rec") as Tab) : "overview";
  const go = (patch: Record<string, string | null>) => router.replace(withQuery(path, query, patch), { scroll: false });
  // `?onboard=1` opens Onboard whenever the address comes to say it (a link on this page changes only the query).
  const [wizard, setWizard] = useState<Adding | null>(() => {
    const a = onboardOf(params);
    return a.open ? a : null;
  });
  const [seen, setSeen] = useState(query);
  if (seen !== query) {
    setSeen(query);
    const a = onboardOf(params);
    if (a.open) setWizard(a);
  }
  const closeWizard = () => {
    setWizard(null);
    if (params?.get("onboard")) go({ onboard: null, kind: null, edit: null, name: null });
  };
  /** Add a new agent under a name just freed. */
  const onboardUnder = (name: string) => setWizard({ open: true, start: "agent", name });
  const right = loaded && mayAdd(session);
  // Someone without that right may still own a listed use case, which is enough to add its tool. It also says which rows offer Add.
  const { offer, again: offerAgain } = useOffer(!loaded);
  const may = right || addsATool(offer);
  const label = addLabel(session);
  const [tick, setTick] = useState(0);
  const requests = useRequests(tick);
  const again = () => {
    setTick((t) => t + 1);
    reload();
    offerAgain();
  };
  const requestId = params?.get("request") ?? "";
  const shown = rowsFor(rows ?? [], filter, q, held);
  const note = filterNote(filter, rows, heldError, unread);
  const open = openId && rows ? rowNamed(rows, openId) : null;
  const counts = useMemo(() => Object.fromEntries(FILTER_WORDS.map((f) => [f.value, filterCount(f.value, rows, rows ? rowsFor(rows, f.value, "", held).length : 0, held, unread)])), [rows, held, unread]);
  const totals = useMemo(() => (rows ? totalsOf(rows, unread, spend) : null), [rows, unread, spend]);
  const T = "minmax(0,1.6fr) 150px minmax(0,1fr) minmax(0,1fr) minmax(0,1fr)";
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <PageHeader
        title="Apps and agents"
        action={
          may ? (
            <Button variant="primary" h={32} onClick={() => setWizard({ open: true })}>
              {label}
            </Button>
          ) : loaded && offer !== undefined ? (
            <span className="text-[12.5px] text-dim">{NO_RIGHT_LINE}</span>
          ) : undefined
        }
      >
        Everything onboarded to Saros, once each: chatbots, agents, workloads, and apps that sign people in through it.
      </PageHeader>
      {done && (
        <p role="status" className="m-0 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-2.5 text-[12.5px]">
          <span className="grow">{done}</span>
          <Button variant="secondary" h={28} onClick={() => setDone("")}>
            Dismiss
          </Button>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <span className="w-full sm:w-64">
          <Pick<Filter>
            aria-label="Show"
            value={filter}
            onChange={(f) => go({ tab: f === "all" ? null : f })}
            options={FILTER_WORDS.map((f) => ({ value: f.value, label: counts[f.value] !== null && f.value !== "all" ? `${f.label} (${counts[f.value]})` : f.label }))}
          />
        </span>
        <span className="grow" />
        <SearchField value={q} onChange={setQ} placeholder="Name, owner or kind" label="Search apps and agents" style={{ width: 260, maxWidth: "100%" }} />
      </div>
      {totals && (
        <StatTiles
          label="Totals over everything listed"
          items={[
            { label: "Blocked", f: totals.blocked },
            { label: "Controls fired · 30 days", f: totals.fired },
            { label: "Spend · 30 days", f: totals.spend },
          ].map(({ label, f }) => ({ label, value: f.value, title: f.note, delta: f.partial ? { text: `partial · ${f.note}`, tone: "worse" as const } : undefined }))}
        />
      )}
      {note && <p className={`m-0 text-[12px] ${note.tone === "err" ? "text-err" : "text-warn"}`}>{note.text}</p>}
      {partial.map((p) => (
        <p key={p} className="m-0 text-[12px] text-warn">
          {p}
        </p>
      ))}
      {filter !== "retired" && <RequestsView list={requests.list} error={requests.error} shown={new Set((rows ?? []).map((r) => r.id))} onOpen={(r) => go({ request: r.id })} />}
      {filter === "retired" ? (
        <RetiredNames query={q} onChanged={reload} onNew={onboardUnder} />
      ) : (
      <Card>
        <div className="overflow-x-auto">
        <div className="min-w-[760px]">
        <TableHead template={T} cols={[{ label: "Name" }, { label: "Kind" }, { label: "Status" }, { label: "Owner" }, { label: "Last 30 days" }]} />
        {error && <p className="px-4 py-3 text-[12.5px] text-err">Registrations, approvals and keys could not be read ({error}); below is what the other parts hold.</p>}
        {!rows && !error && <p className="px-4 py-3 text-[12.5px] text-faint">Reading what is onboarded…</p>}
        {rows && !shown.length && note?.tone !== "err" && (
          <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-[12.5px] text-dim">
            <span className="grow">{rows.length ? "Nothing matches the filter or search." : "Nothing is onboarded yet."}</span>
            {!rows.length && may && (
              <Button variant="secondary" h={28} onClick={() => setWizard({ open: true })}>
                {label}
              </Button>
            )}
          </div>
        )}
        {shown.map((r) => (
<RowOf key={r.id} what="This app" draw={() => {
          const waits = waitingFor(requests.list, r.id);
          const show = () => go(waits ? { request: waits.id } : { open: r.id, rec: null });
          const tool = offer?.tools.find((t) => t.id === r.id);
          const adds = !waits && notConnected(r, tool) && Boolean(tool?.may_add);
          const name = <span className="truncate text-[13px] font-medium text-fg">{r.name}</span>;
          // A row that offers Add holds two controls, so its name is the button that opens it.
          return (
            <TableRow key={r.id} template={T} onClick={adds ? undefined : show} title={adds ? undefined : `Open ${r.name}`}>
              <span className="flex min-w-0 flex-col">
                {adds ? (
                  <button type="button" title={`Open ${r.name}`} onClick={show} className="focusable flex min-w-0 cursor-pointer rounded-sm text-left hover:underline">
                    {name}
                  </button>
                ) : (
                  name
                )}
                {whatItDoes(r) && <span className="truncate text-[11.5px] text-dim" title={whatItDoes(r)}>{whatItDoes(r)}</span>}
                {halfLine(r) && <span className="text-[11.5px] text-faint">{halfLine(r)}</span>}
              </span>
              <span className="text-[12.5px] text-dim">{KIND_WORDS[r.kind]}</span>
              <span className="flex flex-wrap items-center gap-2">
                {statusOf(r, held, tool)}
                {adds && (
                  <Button variant="secondary" h={28} aria-label={`Add ${r.name}`} onClick={() => setWizard({ open: true, name: r.id })}>
                    Add
                  </Button>
                )}
              </span>
              <span className="truncate text-[12.5px] text-dim">{r.owner || "—"}</span>
              <span className="text-[12.5px] text-dim tabular-nums" title={lastThirtyTitle(r)}>
                {lastThirty(r)}
              </span>
            </TableRow>
          );
        }} />
))}
        </div>
        </div>
      </Card>
      )}
      {gw.tone === "err" && <p className="m-0 text-[12px] text-err">{gw.text}</p>}
      {gw.tone === "warn" && (
        <p className="m-0 text-[12px] text-warn" title={gw.text}>
          Apps outside this network cannot reach the model gateway yet: the deployment has no public address for it.
        </p>
      )}
      {rows && (filter === "all" || filter === "declared") && <RegisterUseCases rows={rows.flatMap((r) => [r.entry?.register, r.register]).filter((x): x is NonNullable<typeof x> => Boolean(x))} requests={requests.list} refresh={tick} onRequest={(id) => go({ request: id })} />}
      {open && (
        <RecordModal
          row={open}
          tab={recTab}
          onTab={(t) => go({ rec: t === "overview" ? null : t })}
          onClose={() => {
            go({ open: null, rec: null });
            if (dirty) {
              setDirty(false);
              reload();
            }
          }}
          onChanged={reload}
          onSoftChange={() => setDirty(true)}
        />
      )}
      {openId && landingOf({ answered: Boolean(rows), error, found: Boolean(open) }) === "missing" && <p className="m-0 text-[12.5px] text-warn">Nothing onboarded has the id in the link.</p>}
      {wizard && (
        <AddStart
          start={wizard.start}
          name={wizard.name}
          edit={wizard.edit}
          request={wizard.request}
          onClose={closeWizard}
          onDone={(text) => {
            closeWizard();
            setDone(text);
            again();
          }}
        />
      )}
      {requestId && !wizard && (
        <RequestDialog
          id={requestId}
          onClose={() => go({ request: null })}
          onEdit={(request) => {
            go({ request: null });
            setWizard({ open: true, request });
          }}
          onChanged={again}
        />
      )}
    </div>
  );
}

/** What the adding form opens on: a kind, a name, an older record to edit, or a request sent earlier. */
type Adding = ReturnType<typeof onboardOf> & { name?: string; request?: AddRequest };

function statusChips(r: AppRow, held: Record<string, PauseInfo> | null, tool?: { added: unknown }) {
  const out = [];
  const hold = held?.[r.id];
  if (hold) out.push(<Chip key="held" tone="warn" title={hold.reason || undefined}>{hold.mode === "drain" ? "Draining" : "Paused"}</Chip>);
  if (r.application?.removed_at) out.push(<Chip key="removed">Removed</Chip>);
  else if (r.register?.disconnected) out.push(<Chip key="off" tone="warn" title={r.register.disconnected.reason || undefined}>Disconnected</Chip>);
  else if (isBlocked(r)) out.push(<Chip key="blocked" tone="err">Blocked</Chip>);
  if (waitingApproval(r)) out.push(<Chip key="appr" tone="warn">{unapprovedWord(r)}</Chip>);
  else if (r.register?.approval?.state === "approved" && !r.register.disconnected) out.push(<Chip key="ok" tone="ok">Approved</Chip>);
  if (waitingAcceptance(r)) out.push(<Chip key="acc" tone="warn">Waiting for acceptance</Chip>);
  if (notConnected(r, tool) && !out.length) out.push(<Chip key="none">Not added yet</Chip>);
  if (r.kind === "signin") out.push(<Chip key="signin">{(r.app?.roles ?? []).length} roles</Chip>);
  return out;
}

/** The status cell: its chips, or "—" when nothing is held, waiting or approved. */
export function statusOf(r: AppRow, held: Record<string, PauseInfo> | null, tool?: { added: unknown }) {
  const chips = statusChips(r, held, tool);
  return chips.length ? chips : <span className="text-[12.5px] text-faint">—</span>;
}

/** Its latest run: the agent's own, or one filed under the listed use case it runs. */
const lastRunOf = (r: AppRow) => [r.register?.last_run, r.entry?.register?.last_run].filter((x) => x != null).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;

const runsHidden = (r: AppRow): boolean => Boolean(r.application?.runsHidden || r.register?.runsHidden || r.entry?.register?.runsHidden);

function lastThirty(r: AppRow): string {
  const a = r.application?.activity;
  if (a) return `${a.completions.toLocaleString("en-GB")} call${a.completions === 1 ? "" : "s"} · ${costLine(a.cost, a.unpriced)}`;
  const last = lastRunOf(r);
  if (last) return `Last run ${relativeTime(last.at) || "—"}`;
  return r.kind === "signin" ? "—" : runsHidden(r) ? RUNS_HIDDEN : "No activity";
}

function lastThirtyTitle(r: AppRow): string | undefined {
  if (r.application?.activity) return undefined;
  const last = lastRunOf(r);
  if (last) return absoluteTime(last.at) || undefined;
  return r.kind === "signin" ? "A sign-in app makes no model calls through Saros." : runsHidden(r) ? undefined : "Nothing recorded in the last 30 days.";
}
