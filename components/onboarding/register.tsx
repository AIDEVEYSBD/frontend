"use client";

import { useState, type ReactNode } from "react";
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

/**
 * The workload register: agents, applications and declared workloads in one list (`GET /api/workloads/register`).
 * Kinds are filters of one list, not separate products. A row opens its record in a modal; a new workload is onboarded
 * in the wizard. The use-case register sits under the list (`#use-cases`), so it stays reachable once the register is
 * served. When the service does not serve the register, this says so and the page below it carries on.
 */

type Filter = "all" | "agent" | "application" | "declared";
/** One filter per kind the register answers, so the counts of the kinds add up to All. */
export const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "agent", label: "Agents" },
  { value: "application", label: "Applications" },
  { value: "declared", label: "Declared" },
];

/** The plural a link may write for a kind (`?tab=agents`), read as the kind. */
const PLURAL: Record<string, Filter> = { agents: "agent", applications: "application" };

/** The filter a `?tab=` value opens, singular or plural (an unknown one opens All). */
export const filterOf = (tab: string | null): Filter => FILTERS.find((f) => f.value === tab)?.value ?? (tab ? PLURAL[tab] : undefined) ?? "all";

/** The rows a filter lists, and its count: exactly the rows it shows. */
export const rowsFor = (rows: RegisterRow[], f: Filter): RegisterRow[] => rows.filter((w) => f === "all" || w.kind === f);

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
function RegisterUseCases({ rows }: { rows: RegisterRow[] | null }) {
  const { answer } = useDoor<WorkloadList>("workloads", { skip: rows !== null });
  return <UseCases workloads={rows ? null : answer} calm={!rows && answer?.state === "pending"} register={rows ?? undefined} />;
}

export function WorkloadRegister({ fallback }: { fallback: ReactNode }) {
  const params = useSearchParams();
  const router = useRouter();
  const filter = filterOf(params.get("tab"));
  const register = useResource<RegisterRow[]>(REGISTER_PATH, registerOf);
  const [open, setOpen] = useState<RegisterRow | null>(null);

  const onboard = (
    <Button size="sm" variant="solid" tone="ink" permission="configure" href={filter === "application" ? "/onboarding?kind=application" : "/onboarding"}>
      Onboard an agent or application
    </Button>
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
      </>
    );
  }

  const rows = register.data ?? null;
  const error = register.status === "error" ? (register.error?.text ?? "") : "";
  return <RegisterView rows={rows} error={error} filter={filter} onFilter={(f) => router.replace(f === "all" ? "/workloads" : `/workloads?tab=${f}`)} onOpen={setOpen} open={open} onClose={() => setOpen(null)} onboard={onboard} />;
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
}: {
  rows: RegisterRow[] | null;
  error: string;
  filter: Filter;
  onFilter: (f: Filter) => void;
  onOpen: (w: RegisterRow) => void;
  open: RegisterRow | null;
  onClose: () => void;
  onboard: ReactNode;
}) {
  const shown = rowsFor(rows ?? [], filter);
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <PageHeader title="Workloads" action={onboard}>
        Every agent and application Saros governs, in one list.
      </PageHeader>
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
            {rows ? ` ${rowsFor(rows, f.value).length}` : ""}
          </button>
        ))}
      </div>
      {error && <Failure what="The workload register could not be read" message={error} />}
      {!rows && !error && <p className="text-[12px] text-faint">Reading the register…</p>}
      {rows && shown.length === 0 && <p className="text-[12.5px] text-dim">There are none{filter === "all" ? "" : ` of this kind`}.</p>}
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
      {(rows || error) && <RegisterUseCases rows={rows} />}
      {open && <WorkloadRecord w={open} onClose={onClose} />}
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
