"use client";

import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { modeName } from "@/lib/rule-mode";
import { type ReactNode } from "react";
import { DrillLink } from "../drill";
import { Button, Mono, Status } from "../ui";
import { useDoor } from "../pending";
import { UseCases } from "../use-cases";
import type { RegisterRow } from "@/lib/api/onboarding";
import type { AddRequest } from "@/lib/api/add-requests";
import type { WorkloadList } from "@/lib/api/pending";
import { saidNo, utc } from "./logic";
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

/** What the Onboard wizard opens on, from the address (`?onboard=1&kind=&edit=&name=`, where the retired /onboarding lands). */
export function onboardOf(params: URLSearchParams | null): { open: boolean; start?: What; edit?: { id: string; kind: "agent" | "application" }; /** The name to add it under. */ name?: string } {
  if (params?.get("onboard") !== "1") return { open: false };
  const kind = params.get("kind");
  const edit = params.get("edit");
  const start: What | undefined = kind === "agent" ? "agent" : kind === "application" ? "chatbot" : kind === "signin" ? "signin" : undefined;
  const name = params.get("name")?.trim();
  return { open: true, start, ...(name ? { name } : {}), ...(edit ? { edit: { id: edit, kind: kind === "application" ? "application" : "agent" } } : {}) };
}

/** The version cell: `v<n>`, or that none is approved; unknown is said, never a zero. */
export const versionCell = (w: RegisterRow): string => (w.version !== null ? `v${w.version}` : w.approval?.state === "approved" ? "not said" : "none approved");

/** The last-run cell: when and how it ended, or "no run yet" (never a zero or a blank date). */
export const lastRunCell = (w: RegisterRow): string => (w.last_run ? [utc(w.last_run.at), w.last_run.state].filter(Boolean).join(" · ") || w.last_run.id : w.runsHidden ? RUNS_HIDDEN : "no run yet");

/** The placement in words: the tier and where it may run; null fields (a service that does not answer them) say so. */
export function placementCell(w: RegisterRow): string {
  if (w.risk_tier === null && w.allowed_environments === null) return "not recorded";
  const tier = w.risk_tier === null || w.risk_tier === "unset" ? "tier not set" : `${w.risk_tier} risk`;
  const envs = w.allowed_environments === null ? "" : w.allowed_environments.length ? `runs in ${w.allowed_environments.join(", ")}` : "any environment";
  return [tier, envs].filter(Boolean).join(" · ");
}

/** The kinds in the words Apps and agents lists them under. */
const KIND_LABEL: Record<string, string> = { agent: "Agent", application: "Chat application", declared: "Workload" };

/** A cell's words as a value starts: with a capital. */
const cap = (t: string): string => (t ? t[0].toUpperCase() + t.slice(1) : t);

/** An empty value: "—", with what it means on hover. */
const Empty = ({ why }: { why: string }) => (
  <span className="text-faint" title={why}>
    —
  </span>
);

function StateChip({ state, kind }: { state: string; kind: string }) {
  if (kind === "declared" && state === "approved") return <Status tone="neutral">Nothing to approve</Status>;
  const tone = state === "approved" ? "ok" : state === "proposed" ? "warn" : state === "blocked" ? "err" : "neutral";
  const said = (state || "unknown").replace(/_/g, " ");
  return <Status tone={tone}>{said[0].toUpperCase() + said.slice(1)}</Status>;
}

/** A workload's own page (console-ia.md section 3). */
export const recordHref = (id: string): string => `/workloads/${encodeURIComponent(id)}`;

/**
 * The use cases under the register, mounted once the register answered. They name workloads from the rows read here
 * (passed down, so the register is read once); only when the register could not be read do they fall back to the
 * workloads door.
 */
export function RegisterUseCases({ rows, requests, refresh, onRequest }: { rows: RegisterRow[] | null; requests?: readonly AddRequest[]; refresh?: number; onRequest?: (id: string) => void }) {
  const { answer } = useDoor<WorkloadList>("workloads", { skip: rows !== null });
  return <UseCases workloads={rows ? null : answer} calm={!rows && answer?.state === "pending"} register={rows ?? undefined} requests={requests} refresh={refresh} onRequest={onRequest} />;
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
export function RecordRows({ w, kind, changeLine }: { w: RegisterRow; /** What it is, as the lists call it; from the register's kind when left out. */ kind?: string; /** The button that changes what it does. */ changeLine?: ReactNode }) {
  return (
    <>
      <Row k="Id">
        <Mono className="text-[11.5px]">{w.id}</Mono>
      </Row>
      <Row k="Kind">{kind ?? KIND_LABEL[w.kind] ?? w.kind}</Row>
      <Row k="What it does">{w.line?.trim() || <Empty why="Not written" />} {changeLine}</Row>
      <Row k="Can">{w.capabilities.length ? w.capabilities.join(", ") : <Empty why="Nothing of its own" />}</Row>
      <Row k="State">
        <StateChip state={w.retired ? "retired" : w.state} kind={w.kind} />
      </Row>
      {w.blocked && <Row k="Blocked">{w.blocked}</Row>}
      {w.retired && <Row k="Retired">{w.retired}</Row>}
      <Row k="Owner">{[w.owner, w.team].filter(Boolean).join(" · ") || <Empty why="No owner named" />}</Row>
      <Row k="Approval">
        {w.approval
          ? w.approval.state === "approved"
            ? [`Approved${w.approval.by ? ` by ${w.approval.by}` : ""}`, utc(w.approval.at), w.approval.basis.replace("_", " ")].filter(Boolean).join(" · ")
            : w.approval.state === "rejected" && !w.retired
              ? `Rejected ${w.approval.rejected ? saidNo(w.approval.rejected) : ""}`.trim()
              : `${w.retired ? "Never approved" : "Waiting"}${w.approval.proposed_by.length ? `; proposed by ${w.approval.proposed_by.join(", ")}` : ""}`
          : <Empty why="No approval asked" />}
      </Row>
      <Row k="Scopes">{w.scopes.length ? w.scopes.join(", ") : <span className="text-faint">None: only access that applies everywhere</span>}</Row>
      <Row k="Use case">{w.use_case ? `${w.use_case.name} (${w.use_case.state.replace("_", " ")})` : <Empty why="No use case names it" />}</Row>
      <Row k="Content and risk rules">{w.rule_mode ? modeName(w.rule_mode.mode) : <Empty why="Not recorded for this kind" />}</Row>
      <Row k="Version">{w.version !== null ? versionCell(w) : cap(versionCell(w))}</Row>
      <Row k="Last run">{w.last_run ? <>{lastRunCell(w)} · <DrillLink href={`/runs?id=${encodeURIComponent(w.last_run.id)}`} className="focusable rounded-sm text-fg underline"><Mono className="text-[11px]">{w.last_run.id}</Mono></DrillLink></> : cap(lastRunCell(w))}</Row>
      <Row k="Placement">{cap(placementCell(w))}</Row>
      <Row k="Key">{w.key ? <><Mono className="text-[11px]">{w.key.prefix}…</Mono> · {w.key.live === null ? "how many work now is not said" : `${w.key.live} live`} · environment not verified (a key carries none)</> : <Empty why="No key issued" />}</Row>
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
