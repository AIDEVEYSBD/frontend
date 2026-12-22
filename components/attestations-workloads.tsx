"use client";

import dynamic from "next/dynamic";
import { DrillLink } from "./drill";
import { Failure } from "./pending";
import { Switch } from "./forms";
import { Figures, Section } from "./section";
import { ReadNote } from "./access/parts";
import { Status } from "./ui";
import { NONE_YOU_CAN_SEE } from "./shell/states";
import { attestHref } from "@/lib/api/l5";
import type { Read } from "@/lib/api/access-ui";
import type { WorkloadStanding, WorkloadStandings } from "@/lib/api/workload-ceremony";
import { personText } from "@/lib/workload-ceremony";
import { whenText } from "@/lib/lifecycle";

const RecordDrill = dynamic(() => import("./apps/record-drill").then((m) => m.RecordDrillBody), { ssr: false, loading: () => <p className="m-0 px-[22px] py-4 text-[12.5px] text-faint">Reading its record…</p> });

/** Where one stands: never green unless its owner has attested and the next is not due. */
export function standingOfWorkload(w: Pick<WorkloadStanding, "overdue" | "last" | "dueAt">): { label: string; tone: "ok" | "warn" | "err" | "neutral" } {
  if (w.overdue) return { label: "Overdue", tone: "err" };
  if (!w.dueAt) return { label: "Not approved yet", tone: "neutral" };
  return w.last ? { label: "Current", tone: "ok" } : { label: "Never attested", tone: "warn" };
}

/** The registered agents and applications, the longest overdue first (`GET /api/attestations/workloads`). A row opens its record; an overdue one at Attest. */
export function WorkloadStandingsView({ read, overdueOnly, onOverdueOnly }: { read: Read<WorkloadStandings> | null; overdueOnly: boolean; onOverdueOnly: (on: boolean) => void }) {
  if (read?.state === "unavailable") return <ReadNote read={read} />;
  if (read?.state === "error") return <Failure what="The attestations of registered agents and applications could not be read" message={read.message} />;
  const d = read?.data ?? null;
  const rows = (d?.workloads ?? []).filter((w) => !overdueOnly || w.overdue);
  return (
    <>
      {d && (
        <Figures
          items={[
            { k: "Agents and applications", v: d.workloads.length },
            { k: "Overdue", v: d.overdue },
            { k: "Never attested", v: d.workloads.filter((w) => !w.last && w.dueAt).length },
          ]}
        />
      )}
      <Section title="Agents and applications" hue="approvals" meta={d?.periodDays ? `attested every ${d.periodDays} days` : undefined} action={<Switch label="Overdue only" checked={overdueOnly} onChange={onOverdueOnly} />}>
        {!d ? (
          <p className="text-[12px] text-faint">Reading…</p>
        ) : !rows.length ? (
          <p className="text-[12px] text-faint">{d.workloads.length ? "None is overdue." : d.scoped ? NONE_YOU_CAN_SEE : "No agent or application is registered yet."}</p>
        ) : (
          <WorkloadStandingsTable rows={rows} />
        )}
      </Section>
    </>
  );
}

export function WorkloadStandingsTable({ rows }: { rows: WorkloadStanding[] }) {
  return (
    <div className="af-list af-list-tall af-stack af-sticky-first overflow-x-auto rounded-md border border-line">
      <table className="w-full border-collapse text-[11.5px] sm:min-w-[680px]">
        <thead>
          <tr className="border-b border-line bg-raise/40 text-left text-[10.5px] whitespace-nowrap text-faint">
            {["Name", "Standing", "Owner", "Last attested", "Due"].map((h) => (
              <th key={h} className="px-3 py-1.5 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((w) => {
            const s = standingOfWorkload(w);
            return (
              <tr key={w.id} className="border-b border-line align-top last:border-0" data-workload={w.id}>
                <td data-label="" className="px-3 py-1.5">
                  <DrillLink href={w.overdue ? attestHref(w.id) : `/workloads/${encodeURIComponent(w.id)}?tab=approvals`} title={w.name} subtitle="Owner attestation" size="xl" modal={() => <RecordDrill id={w.id} at="approvals" attest={w.overdue} />} className="focusable rounded-sm font-medium text-fg hover:underline">
                    {w.name}
                  </DrillLink>
                  <span className="block text-[10.5px] text-faint">{w.kind === "application" ? "Application" : "Agent"} · {w.id}</span>
                </td>
                <td data-label="Standing" className="px-3 py-1.5"><Status tone={s.tone}>{s.label}</Status></td>
                <td data-label="Owner" className="px-3 py-1.5 text-dim">{personText(w.owner) || "None on record"}</td>
                <td data-label="Last attested" className="px-3 py-1.5 text-dim">{w.last ? [whenText(w.last.at), w.last.by, w.last.version !== null ? `version ${w.last.version}` : ""].filter(Boolean).join(" · ") : "Never"}</td>
                <td data-label="Due" className="px-3 py-1.5 text-faint">{whenText(w.dueAt) || "Nothing due yet"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
