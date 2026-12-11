"use client";

import { useState } from "react";
import { Button, Mono, Status, TableScroll } from "../ui";
import { DrillModal } from "../drill";
import { whenFull } from "../dataset-parts";
import { readWorkloadSearchById, readWorkloadSearches, type SearchPassage, type WorkloadSearch } from "@/lib/api/access-ui";
import { ReadNote, useRead } from "./parts";

/** A workload's kind as the record names it (CONTRACTS §2.14): an agent or an application; anything else as recorded. */
export function kindText(kind: string): string {
  return kind === "agent" ? "Agent" : kind === "application" ? "Application" : kind || "Workload";
}

/** One search's counts, in a line: `answered · 2 returned · 1 withheld`. */
export function searchLine(s: WorkloadSearch): string {
  const parts = [s.outcome || "no outcome recorded"];
  if (s.code) parts.push(s.code);
  if (s.returned !== null) parts.push(`${s.returned} returned`);
  if (s.withheld) parts.push(`${s.withheld} withheld`);
  return parts.join(" · ");
}

/** Where a passage came from: `access-policy, section Scope (store-1, document doc-7 v1)`. */
export function passageFrom(p: SearchPassage): string {
  const where = [p.store, p.document ? `document ${p.document}${p.version !== null ? ` v${p.version}` : ""}` : ""].filter(Boolean).join(", ");
  return `${p.source || "source not recorded"}${p.section ? `, section ${p.section}` : ", no section"}${where ? ` (${where})` : ""}`;
}

/**
 * The searches workloads made (api/knowledge.md §9.6), newest first: one workload's when `workload` is given, otherwise every
 * workload this person may see. Opening a search lists the passages it handed over, with their source and section. A service
 * that does not serve the record says not available; a failed read says so, never "no searches".
 */
export function WorkloadSearches({ workload, name, onClose }: { workload?: { kind: string; id: string }; name?: string; onClose: () => void }) {
  const { read } = useRead(() => readWorkloadSearches(workload?.id ?? ""), [workload?.id]);
  const [open, setOpen] = useState<string | null>(null);
  const searches = read?.state === "ok" ? read.data.searches : null;
  const title = workload ? `Searches of ${name || workload.id}` : "Workload searches";
  return (
    <DrillModal title={title} subtitle={workload ? `${kindText(workload.kind)} ${workload.id}` : "Every workload you may see, newest first"} size="lg" count={searches?.length} onClose={onClose}>
      <div className="flex flex-col" data-searches={read === null ? "reading" : read.state}>
        {read === null && <p className="px-4 py-3 text-[12px] text-faint">Reading the searches…</p>}
        {read && read.state !== "ok" && (
          <div className="px-4 py-3">
            {read.state === "error" ? <p className="text-[11.5px] text-err">The searches could not be read: {read.message}</p> : <ReadNote read={read} />}
          </div>
        )}
        {searches && searches.length === 0 && <p className="px-4 py-3 text-[12px] text-faint">{workload ? "This workload has made no search." : "No workload has made a search."}</p>}
        {searches && searches.length > 0 && (
          <TableScroll stack>
            <table className="w-full border-collapse text-[11.5px]">
              <thead>
                <tr className="border-b border-line text-left text-[10.5px] text-faint">
                  <th className="px-4 py-2 font-medium">When</th>
                  <th className="px-3 py-2 font-medium">Workload</th>
                  <th className="px-3 py-2 font-medium">Outcome</th>
                  <th className="px-3 py-2 font-medium">Stores</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {searches.map((s) => (
                  <SearchRow key={s.id} s={s} open={open === s.id} onToggle={() => setOpen(open === s.id ? null : s.id)} />
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </div>
    </DrillModal>
  );
}

export function SearchRow({ s, open, onToggle }: { s: WorkloadSearch; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="border-b border-line align-top" data-search={s.id}>
        <td data-label="When" className="tnum px-4 py-2 whitespace-nowrap text-dim">{whenFull(s.at)}</td>
        <td data-label="Workload" className="px-3 py-2">
          <span className="text-[10.5px] text-faint" data-kind={s.workload.kind}>{kindText(s.workload.kind)}</span>
          <Mono className="block text-[11px] text-fg">{s.workload.id}</Mono>
        </td>
        <td data-label="Outcome" className="px-3 py-2">
          {s.outcome === "answered" ? <span className="text-dim">{searchLine(s)}</span> : <Status tone="warn">{searchLine(s)}</Status>}
        </td>
        <td data-label="Stores" className="px-3 py-2 text-dim">{s.stores.join(", ") || <span className="text-ghost">none</span>}</td>
        <td className="px-3 py-2 text-right">
          <Button size="sm" variant="solid" tone="neutral" onClick={onToggle} aria-expanded={open}>
            {open ? "Hide passages" : "Passages"}
          </Button>
        </td>
      </tr>
      {open && (
        <tr className="border-b border-line bg-raise/40">
          <td colSpan={5} className="px-4 py-2">
            <Passages id={s.id} />
          </td>
        </tr>
      )}
    </>
  );
}

function Passages({ id }: { id: string }) {
  const { read } = useRead(() => readWorkloadSearchById(id), [id]);
  if (read === null) return <span className="text-[11.5px] text-faint">Reading the passages…</span>;
  if (read.state !== "ok") return read.state === "error" ? <span className="text-[11.5px] text-err">The passages could not be read: {read.message}</span> : <ReadNote read={read} />;
  return <PassageList passages={read.data.passages} />;
}

/** The passages a search handed over, in rank order, each with its source, section, store and document version. */
export function PassageList({ passages }: { passages: SearchPassage[] }) {
  if (passages.length === 0) return <span className="text-[11.5px] text-faint">This search handed over no passage.</span>;
  return (
    <ol className="flex flex-col gap-1" data-passages={passages.length}>
      {passages.map((p) => (
        <li key={`${p.rank}-${p.passage}`} className="flex gap-2 text-[11.5px]">
          <span className="tnum w-5 shrink-0 text-faint">{p.rank}</span>
          <span className="text-dim">
            <Mono className="text-[11px] text-fg">passage {p.passage}</Mono> from {passageFrom(p)}
          </span>
        </li>
      ))}
    </ol>
  );
}
