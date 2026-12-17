"use client";

import { useState } from "react";
import { Button, Mono, Status, TableScroll, Tag } from "../ui";
import { DrillModal } from "../drill";
import { useResource } from "../shell/resource";
import { DataState } from "../shell/states";
import { runPathPath } from "@/lib/api/approvals-ui";
import { stamp } from "@/lib/when";
import { answeredKindLabel, runPathOf, viaLabel, type AnsweredItem, type RunPath } from "./model";

/**
 * Answered approvals as the service lists them (`GET /api/inbox?state=answered`, approvals/answered.py): who answered,
 * how (`via`), when, on which digest, and whether a platform admin answered past the named role. A run gate's row opens that run's
 * approval path (`GET /api/inbox?run=<id>`) in a modal, every gate in journal order.
 */
export function AnsweredTable({ items }: { items: readonly AnsweredItem[] }) {
  const [run, setRun] = useState("");
  return (
    <>
      <TableScroll stack className="-mx-4 -mb-4 af-list af-list-tall max-w-none! border-t border-line max-sm:max-h-none!">
        <table className="w-full min-w-[1020px] border-collapse text-[12px]">
          <thead>
            <tr className="border-b border-line text-left text-[10.5px] text-faint">
              <th className="py-2 pr-3 pl-4 font-medium">Answered</th>
              <th className="px-3 py-2 font-medium">What</th>
              <th className="px-3 py-2 font-medium">Answer</th>
              <th className="px-3 py-2 font-medium">By</th>
              <th className="px-3 py-2 font-medium">How</th>
              <th className="px-3 py-2 font-medium">Digest</th>
              <th className="py-2 pr-4 pl-3 font-medium">Note</th>
            </tr>
          </thead>
          <tbody>
            {items.map((a) => (
              <tr key={`${a.kind}:${a.id}:${a.at}`} data-answered-kind={a.kind} className="border-b border-line align-top last:border-b-0">
                <td className="tnum py-2.5 pr-3 pl-4 whitespace-nowrap text-dim">{a.at ? stamp(a.at) : "not recorded"}</td>
                <td data-label="" className="max-w-[360px] px-3 py-2.5 max-sm:order-first max-sm:max-w-none">
                  <span className="flex flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <Tag>{answeredKindLabel(a.kind)}</Tag>
                      <span className="text-[11px] text-dim">{a.subject || "the platform"}</span>
                    </span>
                    <span className="line-clamp-2 leading-[1.45] text-fg">{a.title}</span>
                    {a.run && (
                      <span>
                        <Button size="sm" variant="solid" tone="neutral" onClick={() => setRun(a.run)}>
                          Approval path
                        </Button>
                      </span>
                    )}
                  </span>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  <span className="flex flex-col items-start gap-1">
                    <Status tone={a.tone}>{a.outcome}</Status>
                    {a.override && <Tag tone="warn">Platform-admin override</Tag>}
                  </span>
                </td>
                <td className="max-w-[200px] px-3 py-2.5 break-words text-fg max-sm:max-w-none">{a.by || "not recorded"}</td>
                <td className={`max-w-[180px] px-3 py-2.5 max-sm:max-w-none ${a.via ? "text-dim" : "text-faint"}`} data-answered-via={a.via}>
                  {viaLabel(a.via)}
                </td>
                <td className="max-w-[160px] px-3 py-2.5">{a.digest ? <Mono className="text-[10.5px] break-all text-dim">{a.digest}</Mono> : <span className="text-faint">none</span>}</td>
                <td className="max-w-[320px] py-2.5 pr-4 pl-3 leading-[1.45] text-dim max-sm:max-w-none">{a.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      {run && <RunPathDialog run={run} onClose={() => setRun("")} />}
    </>
  );
}

/** One run's approval path, every gate in the order the journal recorded it: what it asked, and who answered, or that it waits. */
export function RunPathView({ path }: { path: RunPath }) {
  if (!path.gates.length) return <p className="text-[12px] text-faint">This run has opened no gate.</p>;
  return (
    <ol className="flex flex-col">
      {path.gates.map((g) => (
        <li key={`${g.seq}:${g.node}`} data-path-node={g.node} className="flex flex-col gap-0.5 border-b border-line py-2 text-[12px] last:border-b-0">
          <span className="flex flex-wrap items-center gap-2">
            <Mono className="text-[11px] text-fg">{g.node}</Mono>
            {g.answer ? <Status tone={g.answer.tone}>{g.answer.outcome}</Status> : <Status tone="warn">Waiting</Status>}
            {g.answer?.override && <Tag tone="warn">Platform-admin override</Tag>}
          </span>
          {g.asks && <span className="text-dim">{g.asks}</span>}
          <span className="text-[11px] text-faint">
            {[g.opened_at && `opened ${stamp(g.opened_at)}`, g.answer && `answered by ${g.answer.by || "not recorded"}${g.answer.at ? ` ${stamp(g.answer.at)}` : ""}`].filter(Boolean).join(" · ")}
          </span>
        </li>
      ))}
    </ol>
  );
}

export function RunPathDialog({ run, onClose }: { run: string; onClose: () => void }) {
  const path = useResource(runPathPath(run), runPathOf);
  return (
    <DrillModal title={`Approval path of run ${run}`} subtitle={path.data?.digest ? `digest ${path.data.digest}` : undefined} href={`/runs?id=${encodeURIComponent(run)}`} size="md" onClose={onClose}>
      <div className="p-4">
        <DataState resource={path} what="the run's approval path" isEmpty={() => false}>
          {(p: RunPath) => <RunPathView path={p} />}
        </DataState>
      </div>
    </DrillModal>
  );
}
