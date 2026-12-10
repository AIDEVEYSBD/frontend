"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ACTIONS,
  FAMILIES,
  NO_FILTERS,
  PLACES,
  PLACE_LABEL,
  actionLook,
  detectionPageOf,
  familyLabel,
  filterCount,
  filterQuery,
  filtersFromSearch,
  optionsFrom,
  serve,
  sourceLabel,
  detectionWhom,
  type Detection,
  type DetectionFilters,
  type FilterKey,
  type Served,
} from "@/lib/api/security-ui";
import { stamp } from "@/lib/when";
import { soon } from "@/lib/soon";
import { Button, Mono, Status, Tag } from "../ui";
import { Pick } from "../select";
import { DrillModal } from "../drill";
import { LIST_POLL_MS, SecurityHeader, SecurityPage, ServedFailure, usePoll } from "./area";
import { useWorkloads } from "./use-workloads";

/**
 * Every detection on record (GET /api/detections), newest first, filtered on the service by family, place, control,
 * action, workload and mode. The filters live in the address, so a link to a filtered view lands on it. A row opens
 * the detection in a modal; its run, when it has one, is the modal's "Go to page". The newest page is read again every
 * 30 seconds while the tab is visible.
 */

const PAGE = 100;

type Read = { filters: string; got: Served<unknown> };

export function Detections() {
  const [filters, setFilters] = useState<DetectionFilters>(NO_FILTERS);
  const [ready, setReady] = useState(false);
  const [first, setFirst] = useState<Read | null>(null);
  const [more, setMore] = useState<Detection[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  const [open, setOpen] = useState<Detection | null>(null);
  const [tick, setTick] = useState(0);
  const workloads = useWorkloads();

  // The address's filters, once, before the first read.
  useEffect(
    () =>
      soon(() => {
        setFilters(filtersFromSearch(window.location.search));
        setReady(true);
      }),
    [],
  );

  const key = JSON.stringify(filterQuery(filters));
  useEffect(() => {
    if (!ready) return;
    const q = filterQuery(filters);
    const url = `${window.location.pathname}${Object.keys(q).length ? `?${new URLSearchParams(q)}` : ""}`;
    window.history.replaceState(null, "", url);
    let live = true;
    void serve<unknown>("detections", { query: { ...q, limit: PAGE } }).then((got) => {
      if (!live) return;
      const page = got.state === "ok" ? detectionPageOf(got.data) : null;
      setFirst({ filters: key, got: got.state === "ok" && !page ? { state: "error", message: "GET /api/detections answered without a list of detections" } : got });
      setMore([]);
      setMoreError("");
      setNext(page?.next ?? null);
    });
    return () => {
      live = false;
    };
    // `key` is the filters as sent; `tick` reads again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ready, tick]);

  const page = first?.got.state === "ok" ? detectionPageOf(first.got.data) : null;
  const rows = useMemo(() => [...(page?.detections ?? []), ...more], [page, more]);
  const stale = first !== null && first.filters !== key;
  // The newest page is asked again on the list interval; not once older pages are loaded, so they are not dropped.
  usePoll(more.length || first?.got.state === "unavailable" ? 0 : LIST_POLL_MS, () => setTick((t) => t + 1));

  const older = async () => {
    if (!next) return;
    setLoadingMore(true);
    setMoreError("");
    const got = await serve<unknown>("detections", { query: { ...filterQuery(filters, next), limit: PAGE } });
    setLoadingMore(false);
    const p = got.state === "ok" ? detectionPageOf(got.data) : null;
    if (!p) {
      setMoreError(got.state === "error" ? got.message : got.state === "unavailable" ? "older detections are not served" : "the answer carried no list of detections");
      return;
    }
    setMore((m) => [...m, ...p.detections]);
    setNext(p.next);
  };

  const set = (k: FilterKey, v: string) => setFilters((f) => ({ ...f, [k]: v }));
  const workloadOptions = optionsFrom([...workloads.all.map((w) => w.id), ...rows.map((d) => d.workload)], filters.workload);
  const controlOptions = optionsFrom(rows.map((d) => d.control), filters.control);
  const n = filterCount(filters);

  return (
    <SecurityPage>
      <SecurityHeader page="detections" actions={<Button size="sm" variant="solid" tone="ink" onClick={() => setTick((t) => t + 1)}>Refresh</Button>}>
        Every screening verdict and tool refusal on record, in both modes.
      </SecurityHeader>

      {first?.got.state !== "unavailable" && (
      <section aria-label="Filters" className="flex flex-wrap items-end gap-2 rounded-lg border border-line bg-surface px-3 py-2.5 elev-1">
        <Filter label="Family">
          <Pick size="sm" aria-label="Family" value={filters.family} onChange={(v) => set("family", v)} options={[{ value: "", label: "Any family" }, ...FAMILIES.map((f) => ({ value: f, label: familyLabel(f) }))]} />
        </Filter>
        <Filter label="Place">
          <Pick size="sm" aria-label="Place" value={filters.place} onChange={(v) => set("place", v)} options={[{ value: "", label: "Any place" }, ...PLACES.map((p) => ({ value: p, label: PLACE_LABEL[p] }))]} />
        </Filter>
        <Filter label="Action">
          <Pick size="sm" aria-label="Action" value={filters.action} onChange={(v) => set("action", v)} options={[{ value: "", label: "Any action" }, ...ACTIONS.map((a) => ({ value: a, label: a }))]} />
        </Filter>
        <Filter label="Mode">
          <Pick size="sm" aria-label="Mode" value={filters.mode} onChange={(v) => set("mode", v)} options={[{ value: "", label: "Any mode" }, { value: "enforce", label: "Enforce" }, { value: "monitor", label: "Monitor" }]} />
        </Filter>
        <Filter label="Workload">
          <Pick size="sm" aria-label="Workload" value={filters.workload} onChange={(v) => set("workload", v)} options={[{ value: "", label: "Any workload" }, ...workloadOptions.map((w) => ({ value: w, label: w }))]} />
        </Filter>
        <Filter label="Control">
          <Pick size="sm" aria-label="Control" value={filters.control} onChange={(v) => set("control", v)} options={[{ value: "", label: "Any control" }, ...controlOptions.map((c) => ({ value: c, label: c }))]} />
        </Filter>
        <span className="grow" />
        {n > 0 && (
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setFilters(NO_FILTERS)}>
            Clear {n} filter{n === 1 ? "" : "s"}
          </Button>
        )}
      </section>
      )}

      {first && first.got.state !== "ok" && <ServedFailure served={first.got} what="Detections" compact={false} />}
      {!first && <p className="text-[12px] text-faint">Reading detections…</p>}

      {page && (
        <section className={`flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1 ${stale ? "opacity-60" : ""}`} aria-busy={stale || undefined}>
          <div className="flex flex-wrap items-baseline gap-2 border-b border-line px-4 py-2.5">
            <span className="text-[13px] font-semibold">Detections</span>
            <span className="tnum text-[11.5px] text-faint">
              {rows.length.toLocaleString("en-GB")} shown{next ? ", more on record" : ""}
            </span>
          </div>
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-[12px] text-dim">{n ? "No detection on record matches these filters." : "No detection is on record on this deployment."}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-left text-[12px]">
                <thead className="border-b border-line bg-canvas text-[10.5px] tracking-[0.04em] text-faint uppercase">
                  <tr>
                    <th className="px-4 py-2 font-medium">When</th>
                    <th className="px-3 py-2 font-medium">Workload</th>
                    <th className="px-3 py-2 font-medium">Place</th>
                    <th className="px-3 py-2 font-medium">Control</th>
                    <th className="px-3 py-2 font-medium">Action</th>
                    <th className="px-3 py-2 font-medium">Mode</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((d) => (
                    <tr key={d.id} onClick={() => setOpen(d)} className="cursor-pointer border-b border-line last:border-0 hover:bg-raise/50">
                      <td className="tnum px-4 py-2 whitespace-nowrap text-dim">{stamp(d.at) || "—"}</td>
                      <td className="px-3 py-2">
                        <button type="button" onClick={(e) => (e.stopPropagation(), setOpen(d))} className="focusable rounded-sm text-left font-medium text-fg" aria-haspopup="dialog">
                          {detectionWhom(d.workload)}
                        </button>
                      </td>
                      <td className="px-3 py-2 text-dim">{PLACE_LABEL[d.place] ?? d.place}</td>
                      <td className="px-3 py-2">
                        <span className="flex flex-col">
                          <Mono className="text-[11px] break-all text-fg">{d.control}</Mono>
                          <span className="text-[10.5px] text-faint">{familyLabel(d.family)}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <Tag tone={actionLook(d.action).tone}>{actionLook(d.action).label}</Tag>
                        {d.softened && <span className="ml-1.5 text-[10.5px] text-faint">softened</span>}
                      </td>
                      <td className="px-3 py-2 text-dim">{d.mode ?? <span className="text-faint" title="A row recorded before the mode was kept">not recorded</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(next || moreError) && (
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
              {next && (
                <Button size="sm" variant="solid" tone="ink" loading={loadingMore} onClick={older}>
                  Older detections
                </Button>
              )}
              {moreError && <span className="text-[11.5px] text-err" role="alert">Older detections could not be read: {moreError}</span>}
            </div>
          )}
        </section>
      )}

      {open && <DetectionModal d={open} onClose={() => setOpen(null)} />}
    </SecurityPage>
  );
}

function Filter({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="flex min-w-[150px] flex-col gap-1">
      <span className="text-[10.5px] font-medium tracking-[0.04em] text-faint uppercase">{label}</span>
      {children}
    </span>
  );
}

/** One detection, as the service recorded it. */
export function DetectionModal({ d, onClose }: { d: Detection; onClose: () => void }) {
  const look = actionLook(d.action);
  const detail = Object.entries(d.detail).filter(([k]) => k !== "reasons");
  return (
    <DrillModal
      title={d.control}
      subtitle={`${familyLabel(d.family)} · ${PLACE_LABEL[d.place] ?? d.place} · ${stamp(d.at) || "time not recorded"}`}
      href={d.run ? `/runs?id=${encodeURIComponent(d.run)}` : undefined}
      size="lg"
      onClose={onClose}
      actions={
        <>
          <Tag tone={look.tone}>{look.label}</Tag>
          {d.mode ? <Status tone={d.mode === "monitor" ? "queue" : "neutral"}>{d.mode} mode</Status> : <Status tone="neutral">mode not recorded</Status>}
          {d.softened && <Status tone="warn">softened by the screening profile</Status>}
        </>
      }
    >
      <dl className="grid grid-cols-1 gap-px bg-line sm:grid-cols-2">
        <Cell k="Workload" v={detectionWhom(d.workload)} />
        <Cell k="Run" v={d.run ? <Mono className="text-[11px]">{d.run}</Mono> : "None: a call outside a run"} />
        {d.completion && <Cell k="Model call" v={<Mono className="text-[11px]">{d.completion}</Mono>} />}
        <Cell k="Read from" v={<span title={d.source ?? undefined}>{sourceLabel(d.source)}</span>} />
        <Cell k="Detection id" v={<Mono className="text-[11px]">{d.id}</Mono>} />
        <Cell k="Reasons" v={d.reasons.length ? d.reasons.join("; ") : "none recorded"} />
      </dl>
      {detail.length > 0 && (
        <div className="border-t border-line px-4 py-3">
          <span className="text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">What the recorder kept (masked)</span>
          <pre className="mt-1.5 max-h-[320px] overflow-auto rounded-md border border-line bg-canvas p-2.5 font-mono text-[11px] leading-[1.5] whitespace-pre-wrap text-dim">
            {JSON.stringify(Object.fromEntries(detail), null, 2)}
          </pre>
        </div>
      )}
    </DrillModal>
  );
}

function Cell({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 bg-surface px-4 py-2.5">
      <dt className="text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">{k}</dt>
      <dd className="text-[12px] leading-[1.55] text-fg">{v}</dd>
    </div>
  );
}
