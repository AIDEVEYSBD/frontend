"use client";

import { type ReactNode } from "react";
import { Button, Mono, Status } from "../ui";
import { useDoor } from "../pending";
import { UseCases } from "../use-cases";
import type { RegisterRow } from "@/lib/api/onboarding";
import type { WorkloadList } from "@/lib/api/pending";
import { utc } from "./logic";
import { workloadHref } from "@/lib/workloads";
import type { What } from "../onboard/logic";
import { type App } from "@/lib/api/access-ui";
import { SAROS_APP } from "../access/people-logic";

/**
 * The workload register's shared parts: a record's rows and cells, the address Onboard opens on, the sign-in-only apps,
 * and the use cases drawn under Apps and agents (components/apps/page.tsx draws the list itself).
 */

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
