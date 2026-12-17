"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Mono, Status, TableScroll } from "../ui";
import { DrillModal } from "../drill";
import { Failure, useDoor } from "../pending";
import { PageHeader } from "../section";
import { UseCases } from "../use-cases";
import { useResource } from "@/lib/data/resource";
import { REGISTER_PATH, registerOf, type RegisterRow } from "@/lib/api/onboarding";
import type { WorkloadList } from "@/lib/api/pending";
import { utc } from "./logic";
import { workloadHref } from "@/lib/workloads";
import { Button as KitButton } from "../kit/primitives";
import { OnboardWizard } from "../onboard/wizard";
import type { What } from "../onboard/logic";
import { AppSignInModal } from "../access/sso/apps";
import { readApps, type App } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { SAROS_APP, appName, words } from "../access/people-logic";

/**
 * The workload register: agents, applications and declared workloads in one list (`GET /api/workloads/register`).
 * Kinds are filters of one list, not separate products. A row opens its record in a modal; a new workload is onboarded
 * in the wizard. The use-case register sits under the list (`#use-cases`), so it stays reachable once the register is
 * served. When the service does not serve the register, this says so and the page below it carries on.
 */

type Filter = "all" | "agent" | "application" | "declared" | "signin";
/** One filter per kind the register answers, and the apps that only sign people in through Saros, so the counts add up to All. */
export const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "agent", label: "Agents" },
  { value: "application", label: "Applications" },
  { value: "declared", label: "Declared" },
  { value: "signin", label: "Sign-in apps" },
];

/** The apps that only sign people in through Saros: authorized apps bound to no workload, Saros itself left out. */
export const signinApps = (apps: readonly App[]): App[] => apps.filter((a) => !a.workloadId && !a.builtIn && a.name !== SAROS_APP);

/** What the Onboard wizard opens on, from the address (`?onboard=1&kind=&edit=`, where the retired /onboarding lands). */
export function onboardOf(params: URLSearchParams | null): { open: boolean; start?: What; edit?: { id: string; kind: "agent" | "application" } } {
  if (params?.get("onboard") !== "1") return { open: false };
  const kind = params.get("kind");
  const edit = params.get("edit");
  const start: What | undefined = kind === "agent" ? "agent" : kind === "application" ? "chatbot" : kind === "signin" ? "signin" : undefined;
  return { open: true, start, ...(edit ? { edit: { id: edit, kind: kind === "application" ? "application" : "agent" } } : {}) };
}

/** The plural a link may write for a kind (`?tab=agents`), read as the kind. */
const PLURAL: Record<string, Filter> = { agents: "agent", applications: "application" };

/** The filter a `?tab=` value opens, singular or plural (an unknown one opens All). */
export const filterOf = (tab: string | null): Filter => FILTERS.find((f) => f.value === tab)?.value ?? (tab ? PLURAL[tab] : undefined) ?? "all";

/** The rows a filter lists, and its count: exactly the rows it shows. */
export const rowsFor = (rows: RegisterRow[], f: Filter): RegisterRow[] => rows.filter((w) => f === "all" || w.kind === f);

/** Sign-in apps are read from the access service, which needs the identity permission; without it they are not listed. */
function useSigninApps(): App[] | null {
  const { can, loaded } = useSession();
  const may = loaded && can("identity");
  const [apps, setApps] = useState<App[] | null>(null);
  useEffect(() => {
    if (!may) return;
    let live = true;
    void readApps().then((r) => live && setApps(r.state === "ok" ? signinApps(r.data) : []));
    return () => {
      live = false;
    };
  }, [may]);
  return may ? apps : [];
}

/** The version cell: `v<n>`, or that none is approved; unknown is said, never a zero. */
export const versionCell = (w: RegisterRow): string => (w.version !== null ? `v${w.version}` : w.approval?.state === "approved" ? "not said" : "none approved");

/** The last-run cell: when and how it ended, or "no run yet" (never a zero or a blank date). */
export const lastRunCell = (w: RegisterRow): string => (w.last_run ? [utc(w.last_run.at), w.last_run.state].filter(Boolean).join(" · ") || w.last_run.id : "no run yet");

/** The placement in words: the tier and where it may run; null fields (a service that does not answer them) say so. */
export function placementCell(w: RegisterRow): string {
  if (w.risk_tier === null && w.allowed_environments === null) return "not recorded";
  const tier = w.risk_tier === null || w.risk_tier === "unset" ? "tier not set" : `${w.risk_tier} risk`;
  const envs = w.allowed_environments === null ? "" : w.allowed_environments.length ? `runs in ${w.allowed_environments.join(", ")}` : "any environment";
  return [tier, envs].filter(Boolean).join(" · ");
}

const KIND_LABEL: Record<string, string> = { agent: "Runs and tools", application: "Chat application", declared: "Declared" };

function StateChip({ state, kind }: { state: string; kind: string }) {
  if (kind === "declared" && state === "approved") return <Status tone="neutral">nothing to approve</Status>;
  const tone = state === "approved" ? "ok" : state === "proposed" ? "warn" : state === "blocked" ? "err" : "neutral";
  return <Status tone={tone}>{state || "unknown"}</Status>;
}

/** A workload's own page (console-ia.md section 3). */
export const recordHref = (id: string): string => `/workloads/${encodeURIComponent(id)}`;

/**
 * The use cases under the register, mounted once the register answered. They name workloads from the rows read here
 * (passed down, so the register is read once); only when the register could not be read do they fall back to the
 * workloads door.
 */
export function RegisterUseCases({ rows }: { rows: RegisterRow[] | null }) {
  const { answer } = useDoor<WorkloadList>("workloads", { skip: rows !== null });
  return <UseCases workloads={rows ? null : answer} calm={!rows && answer?.state === "pending"} register={rows ?? undefined} />;
}

export function WorkloadRegister({ fallback }: { fallback: ReactNode }) {
  const params = useSearchParams();
  const router = useRouter();
  const filter = filterOf(params.get("tab"));
  const register = useResource<RegisterRow[]>(REGISTER_PATH, registerOf);
  const [open, setOpen] = useState<RegisterRow | null>(null);
  // `?onboard=1` opens the wizard whenever the address comes to say it (a link on this page changes only the query).
  const query = params?.toString() ?? "";
  const [wizard, setWizard] = useState<{ start?: What; edit?: { id: string; kind: "agent" | "application" } } | null>(() => {
    const asked = onboardOf(params);
    return asked.open ? { start: asked.start, edit: asked.edit } : null;
  });
  const [seenQuery, setSeenQuery] = useState<string>(query);
  if (seenQuery !== query) {
    setSeenQuery(query);
    const asked = onboardOf(params);
    if (asked.open) setWizard({ start: asked.start, edit: asked.edit });
  }
  const closeWizard = () => {
    setWizard(null);
    if (params?.get("onboard")) router.replace(filter === "all" ? "/workloads" : `/workloads?tab=${filter}`, { scroll: false });
  };
  const [done, setDone] = useState("");
  const apps = useSigninApps();
  const { can, loaded } = useSession();
  const may = loaded && (can("configure") || can("iam"));

  const onboard = (
    <KitButton variant={may ? "primary" : "disabled"} h={32} disabled={!may} title={may ? undefined : "Onboarding needs the configure or access admin permission."} onClick={() => setWizard({})}>
      Onboard
    </KitButton>
  );
  const wizardEl = wizard && (
    <OnboardWizard
      start={wizard.start}
      edit={wizard.edit}
      onClose={closeWizard}
      onDone={(text) => {
        closeWizard();
        setDone(text);
        register.reload?.();
      }}
    />
  );

  if (register.status === "unavailable") {
    return (
      <>
        <div className="mx-auto flex w-full max-w-[1520px] flex-wrap items-center gap-3 px-5 pt-6">
          <Status tone="neutral">register</Status>
          <span className="text-[12px] text-dim">The one list of agents and applications is not available on this service yet ({register.error?.text}).</span>
          <span className="grow" />
          {onboard}
        </div>
        {fallback}
        {wizardEl}
      </>
    );
  }

  const rows = register.data ?? null;
  const error = register.status === "error" ? (register.error?.text ?? "") : "";
  return (
    <>
      <RegisterView rows={rows} error={error} filter={filter} onFilter={(f) => router.replace(f === "all" ? "/workloads" : `/workloads?tab=${f}`)} onOpen={setOpen} open={open} onClose={() => setOpen(null)} onboard={onboard} apps={apps} done={done} onDismiss={() => setDone("")} />
      {wizardEl}
    </>
  );
}

/** The register as it renders from what was read: the filters with their counts, the table and the use cases under it. */
export function RegisterView({
  rows,
  error,
  filter,
  onFilter,
  onOpen,
  open,
  onClose,
  onboard,
  apps = [],
  done = "",
  onDismiss,
}: {
  rows: RegisterRow[] | null;
  error: string;
  filter: Filter;
  onFilter: (f: Filter) => void;
  onOpen: (w: RegisterRow) => void;
  open: RegisterRow | null;
  onClose: () => void;
  onboard: ReactNode;
  /** The sign-in-only apps; null while read. */
  apps?: App[] | null;
  done?: string;
  onDismiss?: () => void;
}) {
  const shown = filter === "signin" ? [] : rowsFor(rows ?? [], filter);
  const showApps = filter === "all" || filter === "signin";
  const [app, setApp] = useState<App | null>(null);
  const count = (f: Filter) => (f === "signin" ? (apps ? String(apps.length) : "") : rows ? String(rowsFor(rows, f).length + (f === "all" ? (apps?.length ?? 0) : 0)) : "");
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <PageHeader title="Apps and agents" action={onboard}>
        Everything onboarded to Saros: agents, chatbots, and apps that sign people in through it.
      </PageHeader>
      {done && (
        <p role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-2.5 text-[12.5px] text-fg">
          <span className="grow">{done}</span>
          <KitButton variant="secondary" h={28} onClick={onDismiss}>Dismiss</KitButton>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Kind">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            role="tab"
            aria-selected={f.value === filter}
            onClick={() => onFilter(f.value)}
            className={`focusable inline-flex h-7 items-center rounded-sm border px-2.5 text-[12px] font-medium max-sm:h-8 ${f.value === filter ? "border-transparent bg-ink text-on-ink" : "border-line-strong bg-raise text-fg hover:brightness-[1.04]"}`}
          >
            {f.label}
            {count(f.value) ? ` ${count(f.value)}` : ""}
          </button>
        ))}
      </div>
      {error && <Failure what="The workload register could not be read" message={error} />}
      {!rows && !error && <p className="text-[12px] text-faint">Reading the register…</p>}
      {rows && filter !== "signin" && shown.length === 0 && <p className="text-[12.5px] text-dim">There are none{filter === "all" ? "" : ` of this kind`}.</p>}
      {shown.length > 0 && (
        <TableScroll>
          <table className="w-full text-left text-[12.5px]">
            <thead className="sticky top-0 bg-raise text-[11px] text-faint">
              <tr>
                <th className="px-3 py-2 font-medium">Workload</th>
                <th className="px-3 py-2 font-medium">Kind</th>
                <th className="px-3 py-2 font-medium">State</th>
                <th className="px-3 py-2 font-medium">Version</th>
                <th className="px-3 py-2 font-medium">Last run</th>
                <th className="px-3 py-2 font-medium">Owner</th>
                <th className="px-3 py-2 font-medium">Use case</th>
                <th className="px-3 py-2 font-medium">Screening</th>
                <th className="px-3 py-2 font-medium">Placement</th>
                <th className="px-3 py-2 font-medium">Key</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((w) => (
                <tr key={w.id} className="cursor-pointer hover:bg-raise/40" onClick={() => onOpen(w)}>
                  <td className="px-3 py-2">
                    <button type="button" className="focusable flex flex-col text-left" onClick={() => onOpen(w)}>
                      <span className="font-medium text-fg">{w.name}</span>
                      <Mono className="text-[10.5px] text-faint">{w.id}</Mono>
                    </button>
                  </td>
                  <td className="px-3 py-2 text-dim">{KIND_LABEL[w.kind] ?? w.kind}</td>
                  <td className="px-3 py-2">
                    <StateChip state={w.retired ? "retired" : w.state} kind={w.kind} />
                  </td>
                  <td className="px-3 py-2 text-dim" data-cell="version">{versionCell(w)}</td>
                  <td className="px-3 py-2 text-dim" data-cell="last-run">{lastRunCell(w)}</td>
                  <td className="px-3 py-2 text-dim">{w.owner || <span className="text-faint">none</span>}</td>
                  <td className="px-3 py-2 text-dim">{w.use_case ? `${w.use_case.name} (${w.use_case.state.replace("_", " ")})` : <span className="text-faint">none</span>}</td>
                  <td className="px-3 py-2 text-dim">{w.screening_mode ?? <span className="text-faint">not recorded</span>}</td>
                  <td className="px-3 py-2 text-dim">{placementCell(w)}</td>
                  <td className="px-3 py-2">{w.key ? <Mono className="text-[11px]">{w.key.prefix}…</Mono> : <span className="text-faint">none</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {showApps && apps && apps.length > 0 && (
        <TableScroll>
          <table className="w-full text-left text-[12.5px]" data-table="signin-apps">
            <thead className="sticky top-0 bg-raise text-[11px] text-faint">
              <tr>
                <th className="px-3 py-2 font-medium">Sign-in app</th>
                <th className="px-3 py-2 font-medium">Roles</th>
                <th className="px-3 py-2 font-medium">What people may do</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {apps.map((a) => (
                <tr key={a.name} className="cursor-pointer hover:bg-raise/40" onClick={() => setApp(a)}>
                  <td className="px-3 py-2">
                    <button type="button" className="focusable text-left font-medium text-fg" onClick={() => setApp(a)}>
                      {appName(a.name, [a])}
                    </button>
                  </td>
                  <td className="px-3 py-2 text-dim">{(a.roles ?? []).map((r) => r.label || words(r.name)).join(", ") || <span className="text-faint">none yet</span>}</td>
                  <td className="px-3 py-2 text-dim">{(a.actions ?? []).map((x) => x.means || words(x.name)).join(", ") || <span className="text-faint">nothing yet</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {filter === "signin" && apps && apps.length === 0 && <p className="text-[12.5px] text-dim">No app signs people in through Saros yet. Onboard one with Onboard.</p>}
      {(rows || error) && filter !== "signin" && <RegisterUseCases rows={rows} />}
      {open && <WorkloadRecord w={open} onClose={onClose} />}
      {app && <AppSignInModal app={app} onClose={() => setApp(null)} />}
    </div>
  );
}

export function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-0.5 py-1">
      <span className="w-[150px] shrink-0 text-[11.5px] text-faint">{k}</span>
      <span className="min-w-0 grow text-[12.5px] break-words text-fg">{children}</span>
    </div>
  );
}


/** What a workload's record says, as rows: the modal and the workload's own page show the same. */
export function RecordRows({ w }: { w: RegisterRow }) {
  return (
    <>
      <Row k="Id">
        <Mono className="text-[11.5px]">{w.id}</Mono>
      </Row>
      <Row k="Kind">{KIND_LABEL[w.kind] ?? w.kind}</Row>
      <Row k="Can">{w.capabilities.length ? w.capabilities.join(", ") : <span className="text-faint">nothing of its own</span>}</Row>
      <Row k="State">
        <StateChip state={w.retired ? "retired" : w.state} kind={w.kind} />
      </Row>
      {w.blocked && <Row k="Blocked">{w.blocked}</Row>}
      {w.retired && <Row k="Retired">{w.retired}</Row>}
      <Row k="Owner">{[w.owner, w.team].filter(Boolean).join(" · ") || <span className="text-faint">none</span>}</Row>
      <Row k="Approval">
        {w.approval
          ? w.approval.state === "approved"
            ? [`approved${w.approval.by ? ` by ${w.approval.by}` : ""}`, utc(w.approval.at), w.approval.basis.replace("_", " ")].filter(Boolean).join(" · ")
            : `waiting${w.approval.proposed_by.length ? `; proposed by ${w.approval.proposed_by.join(", ")}` : ""}`
          : <span className="text-faint">none asked</span>}
      </Row>
      <Row k="Scopes">{w.scopes.length ? w.scopes.join(", ") : <span className="text-faint">none (global grants only)</span>}</Row>
      <Row k="Use case">{w.use_case ? `${w.use_case.name} (${w.use_case.state.replace("_", " ")})` : <span className="text-faint">none</span>}</Row>
      <Row k="Screening mode">{w.screening_mode ?? <span className="text-faint">not recorded for this kind</span>}</Row>
      <Row k="Version">{versionCell(w)}</Row>
      <Row k="Last run">{w.last_run ? <>{lastRunCell(w)} · <Mono className="text-[11px]">{w.last_run.id}</Mono></> : "no run yet"}</Row>
      <Row k="Placement">{placementCell(w)}</Row>
      <Row k="Key">{w.key ? <><Mono className="text-[11px]">{w.key.prefix}…</Mono> · {w.key.live === null ? "how many work now is not said" : `${w.key.live} live`} · environment not verified (a key carries none)</> : <span className="text-faint">none</span>}</Row>
      {w.created_at && <Row k="Registered">{utc(w.created_at)}</Row>}
    </>
  );
}

/** The record's way onward: a declared workload's set-up, or the approval progress of an agent or application. */
export function RecordAction({ w }: { w: RegisterRow }) {
  if (w.kind === "declared")
    return w.retired ? null : (
      <Button size="sm" variant="solid" tone="ink" href={workloadHref(w.id)}>
        Set up a run
      </Button>
    );
  return (
    <Button size="sm" variant="solid" tone="neutral" href={`/onboarding/${w.kind === "agent" ? "agent" : "application"}/${encodeURIComponent(w.id)}`}>
      Approval progress
    </Button>
  );
}

function WorkloadRecord({ w, onClose }: { w: RegisterRow; onClose: () => void }) {
  return (
    <DrillModal title={w.name} subtitle={w.line || undefined} href={recordHref(w.id)} size="md" onClose={onClose} actions={<RecordAction w={w} />}>
      <div className="flex flex-col px-4 py-3">
        <RecordRows w={w} />
      </div>
    </DrillModal>
  );
}
