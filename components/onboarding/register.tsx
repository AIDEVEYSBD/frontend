"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Mono, Status, TableScroll } from "../ui";
import { DrillModal } from "../drill";
import { Failure, useDoor } from "../pending";
import { PageHeader } from "../section";
import { UseCases } from "../use-cases";
import { NotServed, readWorkloads, type RegisterRow } from "@/lib/api/onboarding";
import type { WorkloadList } from "@/lib/api/pending";
import { utc } from "./logic";
import { workloadHref } from "@/lib/workloads";

/**
 * The workload register: agents, applications and declared workloads in one list (`GET /api/workloads/register`).
 * Kinds are filters of one list, not separate products. A row opens its record in a modal; a new workload is onboarded
 * in the wizard. The use-case register sits under the list (`#use-cases`), so it stays reachable once the register is
 * served. When the service does not serve the register, this says so and the page below it carries on.
 */

type Filter = "all" | "agent" | "application";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "agent", label: "Agents" },
  { value: "application", label: "Applications" },
];

const KIND_LABEL: Record<string, string> = { agent: "Runs and tools", application: "Chat application", declared: "Declared" };

function StateChip({ state, kind }: { state: string; kind: string }) {
  if (kind === "declared" && state === "approved") return <Status tone="neutral">nothing to approve</Status>;
  const tone = state === "approved" ? "ok" : state === "proposed" ? "warn" : state === "blocked" ? "err" : "neutral";
  return <Status tone={tone}>{state || "unknown"}</Status>;
}

/** A workload's own page (console-ia.md section 3). */
export const recordHref = (id: string): string => `/workloads/${encodeURIComponent(id)}`;

/** The use cases under the register, with the workloads door they name workloads from (read only once the register answered). */
function RegisterUseCases() {
  const { answer } = useDoor<WorkloadList>("workloads");
  return <UseCases workloads={answer} calm={answer?.state === "pending"} />;
}

export function WorkloadRegister({ fallback }: { fallback: ReactNode }) {
  const params = useSearchParams();
  const router = useRouter();
  const filter = (FILTERS.find((f) => f.value === params.get("tab"))?.value ?? "all") as Filter;
  const [rows, setRows] = useState<RegisterRow[] | null>(null);
  const [error, setError] = useState("");
  const [off, setOff] = useState<NotServed | null>(null);
  const [open, setOpen] = useState<RegisterRow | null>(null);

  const load = useCallback(() => {
    readWorkloads()
      .then((r) => {
        setRows(r);
        setError("");
        setOff(null);
      })
      .catch((e: Error) => (e instanceof NotServed ? setOff(e) : setError(e.message)));
  }, []);
  useEffect(load, [load]);

  const onboard = (
    <Button size="sm" variant="solid" tone="ink" permission="configure" href={filter === "application" ? "/onboarding?kind=application" : "/onboarding"}>
      Onboard an agent or application
    </Button>
  );

  if (off) {
    return (
      <>
        <div className="mx-auto flex w-full max-w-[1520px] flex-wrap items-center gap-3 px-5 pt-6">
          <Status tone="neutral">register</Status>
          <span className="text-[12px] text-dim">The one list of agents and applications is not available on this service yet ({off.method} {off.path} answered {off.status}).</span>
          <span className="grow" />
          {onboard}
        </div>
        {fallback}
      </>
    );
  }

  const shown = (rows ?? []).filter((w) => filter === "all" || w.kind === filter);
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
            onClick={() => router.replace(f.value === "all" ? "/workloads" : `/workloads?tab=${f.value}`)}
            className={`focusable inline-flex h-7 items-center rounded-sm border px-2.5 text-[12px] font-medium max-sm:h-8 ${f.value === filter ? "border-transparent bg-ink text-on-ink" : "border-line-strong bg-raise text-fg hover:brightness-[1.04]"}`}
          >
            {f.label}
            {rows ? ` ${rows.filter((w) => f.value === "all" || w.kind === f.value).length}` : ""}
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
                <th className="px-3 py-2 font-medium">Owner</th>
                <th className="px-3 py-2 font-medium">Use case</th>
                <th className="px-3 py-2 font-medium">Screening</th>
                <th className="px-3 py-2 font-medium">Key</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((w) => (
                <tr key={w.id} className="cursor-pointer hover:bg-raise/40" onClick={() => setOpen(w)}>
                  <td className="px-3 py-2">
                    <button type="button" className="focusable flex flex-col text-left" onClick={() => setOpen(w)}>
                      <span className="font-medium text-fg">{w.name}</span>
                      <Mono className="text-[10.5px] text-faint">{w.id}</Mono>
                    </button>
                  </td>
                  <td className="px-3 py-2 text-dim">{KIND_LABEL[w.kind] ?? w.kind}</td>
                  <td className="px-3 py-2">
                    <StateChip state={w.retired ? "retired" : w.state} kind={w.kind} />
                  </td>
                  <td className="px-3 py-2 text-dim">{w.owner || <span className="text-faint">none</span>}</td>
                  <td className="px-3 py-2 text-dim">{w.use_case ? `${w.use_case.name} (${w.use_case.state.replace("_", " ")})` : <span className="text-faint">none</span>}</td>
                  <td className="px-3 py-2 text-dim">{w.screening_mode ?? <span className="text-faint">not recorded</span>}</td>
                  <td className="px-3 py-2">{w.key ? <Mono className="text-[11px]">{w.key.prefix}…</Mono> : <span className="text-faint">none</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {(rows || error) && <RegisterUseCases />}
      {open && <WorkloadRecord w={open} onClose={() => setOpen(null)} />}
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
      <Row k="Key">{w.key ? <><Mono className="text-[11px]">{w.key.prefix}…</Mono> · {w.key.live === null ? "how many work now is not said" : `${w.key.live} live`}</> : <span className="text-faint">none</span>}</Row>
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
