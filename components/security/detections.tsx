"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  ACTIONS,
  NO_FILTERS,
  PLACES,
  PLACE_LABEL,
  MODE_LABEL,
  actionLook,
  detectionFamily,
  noAccessToRead,
  NO_ACCESS_TO_READ,
  detectionLook,
  letThrough,
  onlyNoted,
  detectionPageOf,
  emptyLine,
  familyLabel,
  familyOptions,
  filterCount,
  filterQuery,
  filtersFromSearch,
  optionsFrom,
  readOr,
  securityPath,
  sourceLabel,
  detectionWhom,
  type Detection,
  type DetectionFilters,
  type DetectionPage,
  type FilterKey,
} from "@/lib/api/security-ui";
import { ApiError, getJson } from "@/lib/api/shell";
import { useResource } from "@/components/shell/resource";
import { stamp } from "@/lib/when";
import { soon } from "@/lib/soon";
import { Button, Mono, Status, Tag } from "../ui";
import { Pick } from "../select";
import { DrillModal } from "../drill";
import { FailureLine, LIST_POLL_MS, ReadState, SecurityHeader, SecurityPage } from "./area";
import { RefusedCallsButton } from "./refused-calls";
import { useWorkloads } from "./use-workloads";

/**
 * Every detection on record (GET /api/detections), newest first, filtered on the service by family, place, control,
 * action, workload and mode. The filters live in the address, so a link to a filtered view lands on it. A row opens
 * the detection in a modal; its run, when it has one, is the modal's "Go to page". The newest page is read again every
 * 30 seconds while the tab is visible (not once older pages are loaded, so they are not dropped).
 *
 * The filters are read-only: they sit in a `role="search"` region, the convention the auditor walk reads as "narrows
 * what is shown", never as a write.
 */

const PAGE = 100;

export const readDetectionPage = readOr(detectionPageOf, "GET /api/detections", "a list of detections");

/**
 * The Control filter is typed: any control the service records can be asked for, not only the controls of the rows
 * already loaded (the service names no list of controls it has detections for). The controls on screen are offered as
 * suggestions.
 */
export function controlSuggestions(rows: readonly Pick<Detection, "control">[], chosen: string): string[] {
  return optionsFrom(rows.map((d) => d.control), chosen);
}

export function Detections() {
  const [filters, setFilters] = useState<DetectionFilters>(NO_FILTERS);
  const [ready, setReady] = useState(false);
  const [older, setOlder] = useState<{ path: string; rows: Detection[]; next: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<ApiError | null>(null);
  const [open, setOpen] = useState<Detection | null>(null);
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

  const q = filterQuery(filters);
  const path = ready ? securityPath("detections", { query: { ...q, limit: PAGE } }) : null;
  const more = older && older.path === path ? older : null;
  const first = useResource<DetectionPage>(path, readDetectionPage, { pollMs: more ? 0 : LIST_POLL_MS });

  useEffect(() => {
    if (!ready) return;
    window.history.replaceState(null, "", `${window.location.pathname}${Object.keys(q).length ? `?${new URLSearchParams(q)}` : ""}`);
    // `path` carries the filters as sent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ready]);

  const page = first.status === "ready" ? first.data : undefined;
  const rows = [...(page?.detections ?? []), ...(more?.rows ?? [])];
  const next = more ? more.next : (page?.next ?? null);

  const loadOlder = async () => {
    if (!next || !path) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const p = await getJson(securityPath("detections", { query: { ...filterQuery(filters, next), limit: PAGE } }), { read: readDetectionPage });
      setOlder({ path, rows: [...(more?.rows ?? []), ...p.detections], next: p.next });
    } catch (e) {
      if (e instanceof ApiError) setMoreError(e);
    } finally {
      setLoadingMore(false);
    }
  };

  const set = (k: FilterKey, v: string) => setFilters((f) => ({ ...f, [k]: v }));
  const workloadOptions = optionsFrom([...workloads.all.map((w) => w.id), ...rows.map((d) => d.workload)], filters.workload);
  const familyChoices = familyOptions(rows.map((d) => d.family));
  const n = filterCount(filters);

  return (
    <SecurityPage>
      <SecurityHeader page="detections" actions={<><RefusedCallsButton /><Button size="sm" variant="solid" tone="neutral" onClick={first.reload}>Refresh</Button></>}>
        Every screening verdict, tool refusal and denied call on record, in both modes.
      </SecurityHeader>

      {first.status !== "unavailable" && (
        <section role="search" aria-label="Filters" data-filters="detections" className="flex flex-wrap items-end gap-2 rounded-lg border border-line bg-surface px-3 py-2.5 elev-1">
          <Filter label="Family">
            <Pick size="sm" aria-label="Family" value={filters.family} onChange={(v) => set("family", v)} options={[{ value: "", label: "Any family" }, ...familyChoices.map((f) => ({ value: f, label: familyLabel(f) }))]} />
          </Filter>
          <Filter label="Place">
            <Pick size="sm" aria-label="Place" value={filters.place} onChange={(v) => set("place", v)} options={[{ value: "", label: "Any place" }, ...PLACES.map((p) => ({ value: p, label: PLACE_LABEL[p] }))]} />
          </Filter>
          <Filter label="Action">
            <Pick size="sm" aria-label="Action" value={filters.action} onChange={(v) => set("action", v)} options={[{ value: "", label: "Any action" }, ...ACTIONS.map((a) => ({ value: a, label: actionLook(a).label }))]} />
          </Filter>
          <Filter label="Mode">
            <Pick size="sm" aria-label="Mode" value={filters.mode} onChange={(v) => set("mode", v)} options={[{ value: "", label: "Any mode" }, { value: "enforce", label: "Enforce" }, { value: "monitor", label: MODE_LABEL.monitor }]} />
          </Filter>
          <Filter label="Workload">
            <Pick size="sm" aria-label="Workload" value={filters.workload} onChange={(v) => set("workload", v)} options={[{ value: "", label: "Any workload" }, ...workloadOptions.map((w) => ({ value: w, label: w }))]} />
          </Filter>
          <Filter label="Control">
            <ControlFilter value={filters.control} suggestions={controlSuggestions(rows, filters.control)} onChange={(v) => set("control", v)} />
          </Filter>
          <span className="grow" />
          <ClearFilters n={n} onClear={() => setFilters(NO_FILTERS)} />
        </section>
      )}

      <ReadState resource={first} what="Detections" rows={6} />

      {page && (
        <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-busy={first.refreshing || undefined}>
          <div className="flex flex-wrap items-baseline gap-2 border-b border-line px-4 py-2.5">
            <span className="text-[15px] font-semibold">Detections</span>
            <span className="tnum text-[11.5px] text-faint">
              {rows.length.toLocaleString("en-GB")} shown{next ? ", more on record" : ""}
            </span>
          </div>
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-[12px] text-dim">{emptyLine(page.scoped, n ? "No detection on record matches these filters." : "No detection is on record on this deployment.")}</p>
          ) : (
            <DetectionTable rows={rows} onOpen={setOpen} />
          )}
          {(next || moreError) && (
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
              {next && (
                <Button size="sm" variant="solid" tone="neutral" loading={loadingMore} onClick={loadOlder}>
                  Older detections
                </Button>
              )}
              <FailureLine error={moreError} />
            </div>
          )}
        </section>
      )}

      {open && <DetectionModal d={open} onClose={() => setOpen(null)} />}
    </SecurityPage>
  );
}

/**
 * The Control filter: typed, applied when the person presses Enter or leaves the field (not on every key, which would
 * ask the service once per letter), with the controls on screen as suggestions.
 */
export function ControlFilter({ value, suggestions, onChange }: { value: string; suggestions: string[]; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => soon(() => setDraft(value)), [value]);
  const apply = () => draft.trim() !== value && onChange(draft.trim());
  return (
    <>
      <input
        type="search"
        aria-label="Control"
        placeholder="Any control"
        list="detection-controls"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={apply}
        onKeyDown={(e) => e.key === "Enter" && apply()}
        className="focusable h-8 rounded-md border border-line-strong bg-field px-2.5 font-mono text-[12px] text-fg placeholder:font-sans placeholder:text-ghost"
      />
      <datalist id="detection-controls">
        {suggestions.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
    </>
  );
}

/** The detections table: when, who, where, which control and family (or the reason of a denied call), what was done, in which mode. */
export function DetectionTable({ rows, onOpen }: { rows: Detection[]; onOpen: (d: Detection) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[860px] text-left text-[12px]">
        <thead className="border-b border-line bg-canvas text-[11px] text-dim">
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
            <tr key={d.id} onClick={() => onOpen(d)} className="cursor-pointer border-b border-line last:border-0 hover:bg-raise/50">
              <td className="tnum px-4 py-2 whitespace-nowrap text-dim">{stamp(d.at) || "—"}</td>
              <td className="px-3 py-2">
                <button type="button" onClick={(e) => (e.stopPropagation(), onOpen(d))} className={`focusable rounded-sm text-left font-medium ${d.workload ? "text-fg" : "text-faint"}`} aria-haspopup="dialog">
                  {detectionWhom(d.workload)}
                </button>
              </td>
              <td className="px-3 py-2 text-dim">{placeShown(d.place)}</td>
              <td className="px-3 py-2">
                <span className="flex flex-col">
                  <span className="text-fg">{noAccessToRead(d) ? NO_ACCESS_TO_READ : d.action === "refused" && d.reasons[0] ? d.reasons[0][0].toUpperCase() + d.reasons[0].slice(1) : detectionFamily(d)}</span>
                  <Mono className="text-[10.5px] break-all text-faint">{d.control}</Mono>
                </span>
              </td>
              <td className="px-3 py-2">
                <Tag tone={detectionLook(d).tone}>{detectionLook(d).label}</Tag>
                {d.softened && !letThrough(d) && <span className="ml-1.5 text-[10.5px] text-faint">softened</span>}
              </td>
              <td className="px-3 py-2 text-dim">{d.mode ? MODE_SHOWN[d.mode] ?? d.mode : <span className="text-faint" title="Mode not recorded: a row recorded before the mode was kept">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Where a detection was read, in sentence case when the service names a place the console has no label for. */
function placeShown(place: string): string {
  const label = PLACE_LABEL[place as keyof typeof PLACE_LABEL] ?? place;
  return label ? label[0].toUpperCase() + label.slice(1) : "—";
}

const MODE_SHOWN: Record<string, string> = MODE_LABEL;

/** Clearing the filters only narrows nothing again: a solid neutral button, never the red of cancel or delete. */
export function ClearFilters({ n, onClear }: { n: number; onClear: () => void }) {
  if (n <= 0) return null;
  return (
    <Button size="sm" variant="solid" tone="neutral" onClick={onClear}>
      Clear {n} filter{n === 1 ? "" : "s"}
    </Button>
  );
}

function Filter({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="flex min-w-[150px] flex-col gap-1">
      <span className="text-[10.5px] font-medium tracking-[0.04em] text-faint uppercase">{label}</span>
      {children}
    </span>
  );
}

/** One detection, as the service recorded it. */
export function DetectionModal({ d, onClose }: { d: Detection; onClose: () => void }) {
  const look = detectionLook(d);
  return (
    <DrillModal
      title={d.control}
      subtitle={`${detectionFamily(d)} · ${PLACE_LABEL[d.place] ?? d.place} · ${stamp(d.at) || "time not recorded"}`}
      href={d.run ? `/runs?id=${encodeURIComponent(d.run)}` : undefined}
      size="lg"
      onClose={onClose}
      actions={
        <>
          <Tag tone={look.tone}>{look.label}</Tag>
          {d.mode ? <Status tone={d.mode === "monitor" ? "queue" : "neutral"}>{MODE_LABEL[d.mode]}</Status> : <Status tone="neutral">mode not recorded</Status>}
          {d.softened && !letThrough(d) && <Status tone="warn">softened by the screening profile</Status>}
        </>
      }
    >
      <DetectionFacts d={d} />
    </DrillModal>
  );
}

/** What a detection's modal shows: who, which run and call, where it was read from, the reasons, the policy and where it was enforced, and what the recorder kept. */
export function DetectionFacts({ d }: { d: Detection }) {
  const detail = Object.entries(d.detail).filter(([k]) => k !== "reasons");
  return (
    <>
      {letThrough(d) && (
        <p className="border-b border-line px-4 py-2.5 text-[12.5px] text-fg" data-let-through>
          {d.family === "screener_unavailable" ? "The call went through without being screened. In Enforce it would have been refused."
            : onlyNoted(d) ? "The call went through unchanged. In Enforce it would go through too."
            : "The call went through unchanged. In Enforce this would have stopped, held or masked it."}
        </p>
      )}
      <dl className="grid grid-cols-1 gap-px bg-line sm:grid-cols-2">
        <Cell k="Workload" v={detectionWhom(d.workload)} />
        <Cell k="Run" v={d.run ? <Mono className="text-[11px]">{d.run}</Mono> : d.runsHidden ? "A run you can't see" : "None: a call outside a run"} />
        {d.completion && <Cell k="Model call" v={<Mono className="text-[11px]">{d.completion}</Mono>} />}
        <Cell k="Read from" v={<span title={d.source ?? undefined}>{sourceLabel(d.source)}</span>} />
        <Cell k="Detection id" v={<Mono className="text-[11px]">{d.id}</Mono>} />
        <Cell k="Reasons" v={d.reasons.length ? d.reasons.join("; ") : "none recorded"} />
        {d.policyRef && <Cell k="Policy or rule" v={<Mono className="text-[11px]">{d.policyRef}</Mono>} />}
        {d.enforcementPoint && <Cell k={letThrough(d) ? "Seen at" : "Enforced at"} v={d.enforcementPoint} />}
      </dl>
      {detail.length > 0 && (
        <div className="border-t border-line px-4 py-3">
          <span className="text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">What the recorder kept (masked)</span>
          <pre className="mt-1.5 max-h-[320px] overflow-auto rounded-md border border-line bg-canvas p-2.5 font-mono text-[11px] leading-[1.5] whitespace-pre-wrap text-dim">
            {JSON.stringify(Object.fromEntries(detail), null, 2)}
          </pre>
        </div>
      )}
    </>
  );
}

function Cell({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 bg-surface px-4 py-2.5">
      <dt className="text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">{k}</dt>
      <dd className="text-[12px] leading-[1.55] text-fg">{v}</dd>
    </div>
  );
}
