"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { api, errorText } from "@/lib/api/client";
import { isSink, lineageOf, type Hop, type LineageEntry } from "@/lib/lineage";
import { carriedAfter, reachOf, wholeRunMarks } from "@/lib/run-trust";
import { clock } from "@/lib/run-fold";
import { DrillModal } from "./drill";
import { Button, Mono, Tag } from "./ui";
import { ControlRef } from "./control-ref";
import { Skeleton } from "./loaders";
import { WithheldLine, recordView } from "./access/withheld";

/**
 * The taint lineage drawer: one entry of one run, with the entries it was
 * derived from above it and the entries it fed below it.
 *
 * Opened from the Runs transcript (the Taints filter, or any refusal) and
 * from the Controls watch. The Runs page hands over the entries it already
 * holds; the watch names a run and the record is read from the runs door.
 * The walk itself is lib/lineage.ts; this only draws it. Any row can become
 * the root, so a reviewer follows the chain hop by hop without leaving.
 */

const KIND_LABEL: Record<string, string> = {
  "run.start": "start",
  "run.end": "run done",
  "node.enter": "step",
  "node.exit": "step done",
  "model.call": "reasoning",
  "tool.call": "tool",
  "tool.result": "returned",
  "gate.open": "escalation",
  "gate.answer": "decision",
  taint: "taint mark",
  denied: "refused",
  "contract.breach": "contract",
  error: "error",
  note: "note",
};

const KIND_TONE: Record<string, string> = {
  denied: "text-err",
  "contract.breach": "text-err",
  error: "text-err",
  taint: "text-warn",
  "gate.open": "text-warn",
  "model.call": "text-run",
  "tool.result": "text-ok",
};

/** A row reached because a mark covers the whole run: no link in the journal says so, and the row says which kind it is. */
const covered = (entry: LineageEntry) => ({ entry, depth: 0 as const, via: "" as const });

function Row({ hop, root, wholeRun, onFocus }: { hop: Hop | { entry: LineageEntry; depth: 0; via: "" }; root?: boolean; wholeRun?: boolean; onFocus: (id: string) => void }) {
  const e = hop.entry;
  const control = e.data?.control ? String(Array.isArray(e.data.control) ? e.data.control[0] : e.data.control) : "";
  const tool = typeof e.data?.tool === "string" ? e.data.tool : "";
  return (
    <div
      className={`flex items-start gap-3 border-b border-line py-2 pr-4 pl-[calc(16px+var(--hop)*14px)] last:border-0 max-sm:gap-2 max-sm:pl-[calc(16px+var(--hop)*6px)] ${root ? "bg-raise/50" : ""}`}
      style={{ "--hop": Math.min(hop.depth, 6) } as CSSProperties}
    >
      <Mono className="w-9 shrink-0 pt-0.5 text-[10.5px] text-ghost">{clock(e.t)}</Mono>
      <span className="flex min-w-0 grow flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className={`text-[10.5px] font-medium ${KIND_TONE[e.kind] ?? "text-dim"}`}>{KIND_LABEL[e.kind] ?? e.kind}</span>
          <span className="max-w-full min-w-0 truncate text-[12px] font-medium text-fg" title={e.title || tool || e.kind}>{e.title || tool || e.kind}</span>
          {tool && e.title !== tool && <Mono className="text-[10.5px] text-mist">{tool}</Mono>}
          {e.tainted && <Tag tone="warn">tainted</Tag>}
          {control && <ControlRef control={control} />}
          {e.node && <span className="text-[10.5px] text-ghost">{e.node}</span>}
        </span>
        {e.detail && <span className={`text-[11px] leading-[1.5] text-faint ${root ? "break-words whitespace-pre-wrap" : "line-clamp-2"}`}>{e.detail}</span>}
        {/* An entry id is drawn at its own size (Mono's 12px overrode it) so it fits whole on a phone; a longer one wraps, with the full id in a tooltip. */}
        <span className="flex flex-wrap items-center gap-x-2">
          <code className="tnum max-w-full min-w-0 font-mono text-[9.5px] text-ghost [overflow-wrap:anywhere]" title={e.id}>
            {e.id}
          </code>
          {wholeRun && <span className="text-[9.5px] text-ghost">whole run</span>}
          {hop.depth > 0 && (
            <span className="text-[9.5px] text-ghost">
              {hop.depth === 1 ? "direct" : `${hop.depth} hops`} · via <span className="whitespace-nowrap">{hop.via}</span>
            </span>
          )}
        </span>
        {/* On a phone the button sits under the entry, so the id keeps the row's width. */}
        {!root && (
          <span className="pt-1 sm:hidden">
            <Button size="sm" variant="quiet" onClick={() => onFocus(e.id)}>Focus</Button>
          </span>
        )}
      </span>
      {!root && (
        <span className="shrink-0 max-sm:hidden">
          <Button size="sm" variant="quiet" onClick={() => onFocus(e.id)}>Focus</Button>
        </span>
      )}
    </div>
  );
}

export function LineageDrawer({
  runId,
  entryId,
  entries,
  onClose,
}: {
  runId: string;
  entryId: string;
  /** The journal, when the caller already holds it; otherwise the run record is read. */
  entries?: LineageEntry[];
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<LineageEntry[] | null>(entries ?? null);
  const [error, setError] = useState("");
  /** The record withheld its entries' content from this reader (no `replay.read`): said once, never drawn. */
  const [withheld, setWithheld] = useState(false);
  const [focus, setFocus] = useState(entryId);

  useEffect(() => {
    if (entries) return;
    let stop = false;
    api
      .GET("/api/runs/{run_id}", { params: { path: { run_id: runId } } })
      .then(({ data, error: err, response }) => {
        if (stop) return;
        if (!data) {
          setError(errorText(err, response));
          return;
        }
        const shown = recordView(data);
        setWithheld(shown.withheld);
        setLoaded((shown.record.journal?.entries ?? []) as LineageEntry[]);
      })
      .catch((e: Error) => !stop && setError(e.message));
    return () => {
      stop = true;
    };
  }, [runId, entries]);

  const lineage = useMemo(() => (loaded ? lineageOf(loaded, focus) : null), [loaded, focus]);
  const root = lineage?.root ?? null;
  /* Beside what the journal links: a mark that covers the whole run reaches every later entry the service marked, and such an entry
     carries every mark before it. Listed apart, because it is not a trace of a value. */
  const reach = useMemo(() => {
    if (!loaded || !lineage?.root) return { marks: [], carried: [] };
    const linked = new Set([...lineage.upstream, ...lineage.downstream].map((h) => h.entry.id));
    const apart = (list: LineageEntry[]) => list.filter((e) => !linked.has(e.id));
    return { marks: apart(wholeRunMarks(loaded, lineage.root)), carried: apart(carriedAfter(loaded, lineage.root)) };
  }, [loaded, lineage]);
  const sinks = (lineage?.sinks.length ?? 0) + reach.carried.filter(isSink).length;
  const hidden = root?.kind === "taint" && reachOf(root) === "withheld";

  return (
    <DrillModal
      title={`Lineage · ${focus}`}
      subtitle={
        root
          ? `${root.title || root.kind} in run ${runId}`
          : `Run ${runId}`
      }
      href={`/runs?id=${encodeURIComponent(runId)}&entry=${encodeURIComponent(focus)}`}
      onClose={onClose}
      actions={
        <span className="flex flex-wrap items-center gap-2">
          {lineage?.taintedUpstream && <Tag tone="warn">untrusted content upstream</Tag>}
          {sinks > 0 && <Tag tone="err">{sinks} sink{sinks === 1 ? "" : "s"} or refusal{sinks === 1 ? "" : "s"} reached</Tag>}
          {focus !== entryId && (
            <Button size="sm" variant="quiet" onClick={() => setFocus(entryId)}>Back to {entryId}</Button>
          )}
        </span>
      }
    >
      {error && <p className="px-4 py-3 text-[11.5px] text-err">{error}</p>}
      {withheld && (
        <div className="px-4 pt-3">
          <WithheldLine compact />
        </div>
      )}
      {!error && !lineage && (
        <div className="p-4">
          <Skeleton lines={4} />
        </div>
      )}
      {lineage && !root && <p className="px-4 py-3 text-[11.5px] text-faint">The record holds no entry {focus}.</p>}
      {lineage && root && (
        <div className="flex flex-col">
          <span className="border-b border-line bg-raise/40 px-4 py-1.5 text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">
            Derived from · {lineage.upstream.length}{lineage.missing.length ? ` · ${lineage.missing.length} cited but not on the record` : ""}
          </span>
          {lineage.upstream.length === 0 && reach.marks.length === 0 && <p className="px-4 py-2 text-[11px] text-faint">Nothing: this entry cites no earlier one.</p>}
          {[...lineage.upstream].reverse().map((h) => (
            <Row key={h.entry.id} hop={h} onFocus={setFocus} />
          ))}
          {reach.marks.length > 0 && (
            <>
              <p className="border-b border-line px-4 py-1.5 text-[11px] text-warn">Came after {reach.marks.length === 1 ? "a mark that covers" : `${reach.marks.length} marks that cover`} the whole run.</p>
              {reach.marks.map((e) => (
                <Row key={e.id} hop={covered(e)} wholeRun onFocus={setFocus} />
              ))}
            </>
          )}
          {lineage.missing.length > 0 && (
            <p className="px-4 py-2 text-[11px] text-warn">
              Cited but not on the record: {lineage.missing.join(", ")}.
            </p>
          )}
          <span className="border-y border-line bg-raise/40 px-4 py-1.5 text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">The entry</span>
          <Row hop={{ entry: root, depth: 0, via: "" }} root onFocus={setFocus} />
          <span className="border-y border-line bg-raise/40 px-4 py-1.5 text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">Fed into · {lineage.downstream.length}</span>
          {lineage.downstream.length === 0 && (
            <p className="px-4 py-2 text-[11px] text-faint">{hidden ? "Where it went is withheld." : reach.carried.length ? "No entry cites it by name." : root.kind === "taint" && reachOf(root) === "run" ? "No later call so far." : "Nothing cites this entry."}</p>
          )}
          {lineage.downstream.map((h) => (
            <Row key={h.entry.id} hop={h} onFocus={setFocus} />
          ))}
          {reach.carried.length > 0 && (
            <>
              <span className="border-y border-line bg-raise/40 px-4 py-1.5 text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">Whole run · {reach.carried.length}</span>
              <p className="border-b border-line px-4 py-1.5 text-[11px] text-faint">Saros cannot see inside the agent, so every later call counts as carrying it.</p>
              {reach.carried.map((e) => (
                <Row key={e.id} hop={covered(e)} wholeRun onFocus={setFocus} />
              ))}
            </>
          )}
        </div>
      )}
    </DrillModal>
  );
}
