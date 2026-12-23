"use client";

import { useEffect, useState } from "react";
import { attachableTools, listAttached, type RegistryTool } from "@/lib/api/l2";
import type { AttachedRow } from "@/lib/attached";
import { Failure } from "./pending";
import { Mono, Status, TableScroll } from "./ui";

/**
 * The registered tools external agents are granted, Saros's own included, with who holds each: the registry
 * (`GET /api/attached/registry`) joined with every attached agent's grants (`GET /api/attached`).
 */

export interface GrantedTool {
  name: string;
  /** "Built in", or the tool server's name; "" for a grant whose tool is not registered. */
  from: string;
  risk: string;
  description: string;
  /** `why`: why a holder's calls are refused now; "" when they are answered. */
  agents: { id: string; name: string; why: string }[];
}

export function grantedTools(registry: readonly RegistryTool[], agents: readonly Pick<AttachedRow, "id" | "name" | "grants" | "blocked" | "approval">[]): GrantedTool[] {
  const holders = new Map<string, GrantedTool["agents"]>();
  for (const a of agents) for (const g of a.grants ?? []) holders.set(g, [...(holders.get(g) ?? []), { id: a.id, name: a.name || a.id, why: a.blocked ? "blocked" : a.approval?.state === "awaiting" ? "not approved yet" : "" }]);
  const known = new Map(registry.map((t) => [t.name, t]));
  return [...holders].map(([name, held]) => {
    const t = known.get(name);
    return { name, from: t ? (t.server === "builtin" ? "Built in" : t.label || t.server) : "", risk: t?.risk ?? "", description: t?.description ?? "", agents: held };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function GrantedTools() {
  const [read, setRead] = useState<{ rows: GrantedTool[]; error: string } | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([attachableTools(), listAttached()]).then(
      ([tools, list]) => live && setRead({ rows: grantedTools(tools, list.agents as unknown as AttachedRow[]), error: "" }),
      (e: Error) => live && setRead({ rows: [], error: e.message }),
    );
    return () => {
      live = false;
    };
  }, []);
  if (!read) return <p className="px-4 py-3 text-[11.5px] text-faint">Reading what external agents are granted…</p>;
  if (read.error) return <Failure inline what="What external agents are granted could not be read" message={read.error} />;
  return <GrantedToolsTable rows={read.rows} />;
}

export function GrantedToolsTable({ rows }: { rows: GrantedTool[] }) {
  if (!rows.length) return <p className="px-4 py-3 text-[11.5px] text-faint">No external agent is granted a tool.</p>;
  return (
    <TableScroll stack stickyFirst className="max-h-[420px] overflow-y-auto border-b border-line">
      <table className="w-full min-w-[640px] border-collapse text-[11.5px]">
        <thead className="sticky top-0 z-10 bg-surface">
          <tr className="border-b border-line text-left text-[10.5px] text-faint">
            <th className="px-4 py-2 font-medium">Tool</th>
            <th className="px-3 py-2 font-medium">External agents granted it</th>
            <th className="px-3 py-2 font-medium">Risk</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.name} className="border-b border-line align-top last:border-0">
              <td data-label="" className="px-4 py-2.5">
                <span className="flex flex-col gap-0.5">
                  <Mono className="text-[11px] text-fg">{t.name}</Mono>
                  <span className={`text-[10.5px] ${t.from ? "text-faint" : "text-err"}`}>{t.from || "Not registered: calls are refused"}</span>
                  {t.description && <span className="line-clamp-2 max-w-[56ch] text-[10.5px] leading-[1.45] text-faint">{t.description}</span>}
                </span>
              </td>
              <td className="px-3 py-2.5">
                <span className="flex flex-wrap gap-x-3 gap-y-1">
                  {t.agents.map((a) => (
                    <span key={a.id}>
                      <a href={`/workloads/${encodeURIComponent(a.id)}`} className="focusable rounded-sm text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">
                        {a.name}
                      </a>
                      {a.why && <span className="text-warn"> ({a.why})</span>}
                    </span>
                  ))}
                </span>
              </td>
              <td className="px-3 py-2.5">{t.risk ? <Status tone={t.risk === "read" ? "ok" : t.risk === "destructive" ? "err" : "warn"}>{t.risk}</Status> : <span className="text-faint">not stated</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
