"use client";

import { useState } from "react";
import { Mono, Status, TableScroll, Tag } from "../ui";
import { DrillModal } from "../drill";
import { useResource } from "../shell/resource";
import { DataState } from "../shell/states";
import { stamp } from "@/lib/when";
import { answeredKindLabel, answeredOf, type AnsweredItem } from "./model";

/**
 * The exception register (W3-approvals-ui-24; api/approvals.md 10.20, approvals/answered.py `exceptions`): approved
 * requests that overrode a control or a limit. A budget hold answered with a raise, an approved routing notice, and any
 * request a platform admin answered in place of the named approver role. One line per row; the row opens a modal.
 */

export const EXCEPTIONS_PATH = "/api/approvals/exceptions?limit=200";

/** What one exception overrode, as served: `{kind: "limit" | "routing_rule" | "approver_rule", ...}`. */
export interface Overrode {
  kind: string;
  metric?: string;
  limit?: number | null;
  raised_to?: number | null;
  until?: string | null;
  rule?: string | null;
  reason?: string | null;
  what?: string | null;
}

export interface ExceptionRow extends AnsweredItem {
  overrode: Overrode;
}

const objOf = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** `{exceptions: [...], count, scoped}`, read defensively: each row is an answered item plus `overrode` and `note`. */
export function exceptionsOf(body: unknown): ExceptionRow[] {
  const raw = Array.isArray(objOf(body).exceptions) ? (objOf(body).exceptions as unknown[]) : [];
  const items = answeredOf(raw);
  return raw.map((r, n) => ({ ...items[n], overrode: objOf(objOf(r).overrode) as unknown as Overrode }));
}

const num = (v: unknown): string => (typeof v === "number" ? v.toLocaleString("en") : "not recorded");

/** What was overridden, in one line. */
export function overrodeLine(o: Overrode): string {
  if (o.kind === "limit") return `Limit ${o.metric ? o.metric.replace(/_/g, " ") : "not named"} raised from ${num(o.limit)} to ${num(o.raised_to)}${o.until ? ` until ${stamp(o.until)}` : ""}`;
  if (o.kind === "routing_rule") return `Routing rule ${o.rule || "not named"} let through${o.reason ? `: ${o.reason}` : ""}`;
  if (o.kind === "approver_rule") return o.what ? o.what.charAt(0).toUpperCase() + o.what.slice(1) : "Answered in place of the named approver role";
  return o.kind ? `Overrode ${o.kind.replace(/_/g, " ")}` : "What it overrode was not recorded";
}

export const OVERRODE_LABEL: Record<string, string> = { limit: "Limit raised", routing_rule: "Routing rule", approver_rule: "Approver rule" };

export function ExceptionsTable({ rows }: { rows: readonly ExceptionRow[] }) {
  const [open, setOpen] = useState<ExceptionRow | null>(null);
  return (
    <>
      <TableScroll stack className="-mx-4 -mb-4 af-list max-w-none! border-t border-line max-sm:max-h-none!">
        <table className="w-full min-w-[860px] border-collapse text-[12px]">
          <thead>
            <tr className="border-b border-line text-left text-[10.5px] text-faint">
              <th className="py-2 pr-3 pl-4 font-medium">Approved</th>
              <th className="px-3 py-2 font-medium">Overrode</th>
              <th className="px-3 py-2 font-medium">What</th>
              <th className="py-2 pr-4 pl-3 font-medium">By</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.kind}:${r.id}`} data-exception={r.overrode.kind} onClick={() => setOpen(r)} className="cursor-pointer border-b border-line align-top transition-colors last:border-b-0 hover:bg-raise/40">
                <td className="tnum py-2.5 pr-3 pl-4 whitespace-nowrap text-dim">{r.at ? stamp(r.at) : "not recorded"}</td>
                <td className="px-3 py-2.5">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Tag tone="warn">{OVERRODE_LABEL[r.overrode.kind] ?? r.overrode.kind}</Tag>
                    <span className="line-clamp-1 text-fg">{overrodeLine(r.overrode)}</span>
                  </span>
                </td>
                <td className="max-w-[320px] px-3 py-2.5">
                  <span className="line-clamp-1 text-dim">
                    {answeredKindLabel(r.kind)} · {r.subject || "the platform"} · {r.title}
                  </span>
                </td>
                <td className="py-2.5 pr-4 pl-3 whitespace-nowrap text-fg">{r.by || "not recorded"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      {open && <ExceptionDialog row={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Line({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-3 border-b border-line py-1.5 text-[12px] last:border-b-0 max-sm:grid-cols-1">
      <span className="text-faint">{k}</span>
      <span className="min-w-0 break-words text-fg">{children}</span>
    </div>
  );
}

export function ExceptionDialog({ row: r, onClose }: { row: ExceptionRow; onClose: () => void }) {
  return (
    <DrillModal title={r.title} subtitle={`${answeredKindLabel(r.kind)} · ${r.subject || "the platform"}`} size="md" onClose={onClose}>
      <div className="flex flex-col p-4">
        <Line k="Overrode">{overrodeLine(r.overrode)}</Line>
        <Line k="Answer">
          <Status tone="ok">{r.outcome}</Status> {r.override && <Tag tone="warn">Platform-admin override</Tag>}
        </Line>
        <Line k="By">{r.by || "not recorded"}</Line>
        <Line k="When">{r.at ? stamp(r.at) : "not recorded"}</Line>
        <Line k="Digest">{r.digest ? <Mono className="text-[11px] break-all">{r.digest}</Mono> : "none"}</Line>
        {r.note && <Line k="Note">{r.note}</Line>}
        <Line k="Request">
          <Mono className="text-[11px] break-all">{r.id}</Mono>
        </Line>
      </div>
    </DrillModal>
  );
}

/** The register as a view of /approvals: read when shown, "None you can see" on an empty scoped answer. */
export function ExceptionsView() {
  const res = useResource(EXCEPTIONS_PATH, exceptionsOf);
  return (
    <DataState resource={res} what="The exception register" empty="No exception was approved" isEmpty={(rows) => rows.length === 0}>
      {(rows) => <ExceptionsTable rows={rows} />}
    </DataState>
  );
}
