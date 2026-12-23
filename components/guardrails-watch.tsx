"use client";

import { useMemo, useState } from "react";
import { controlLabel } from "@/lib/guardrails";
import { WATCH_LABEL, type WatchEvent, type WatchKind } from "@/lib/guardrails-watch";
import { Chips, FilterBar } from "./filters";
import { Button, Mono, Status, Tag } from "./ui";
import { ControlMark, ControlRef, resolveControl } from "./control-ref";
import { CAT, Donut } from "./charts";
import { DrillLink, DrillModal } from "./drill";
import { LineageDrawer } from "./lineage";
import { Skeleton } from "./loaders";
import { Named } from "./named";
import { displayIn, useNames } from "@/lib/names";

/**
 * The injection and exfiltration watch.
 *
 * Every screened hit (a prompt or a response the screener matched), every
 * text the screener could not look at (listed apart: it is no match), every
 * taint-to-sink refusal (untrusted content that reached a tool which acts
 * outside the box) and every egress refusal (a host the policy does not
 * allow), from the journals, with the excerpt the control saw. The figures
 * come from GET /api/guardrails; this only filters and draws them. A row
 * opens its facts; from there the lineage drawer walks the because chain
 * to show what the content came from and what it fed.
 */

const KIND_TONE: Record<WatchKind, "err" | "warn"> = { screened: "err", unscreened: "warn", taint_sink: "warn", egress: "err" };

function ago(iso: string, now: number): string {
  if (!iso) return "unknown";
  const mins = Math.round((now - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

function toggleIn(s: Set<string>, v: string): Set<string> {
  const n = new Set(s);
  if (n.has(v)) n.delete(v);
  else n.add(v);
  return n;
}

/** A register control by its number and title; any other key in the words every page uses for it. */
function labelOf(key: string): string {
  const c = resolveControl(key);
  return c ? `${c.id} ${c.title}` : controlLabel(key);
}

export function GuardrailsWatch({ events }: { events: WatchEvent[] | null }) {
  const [now] = useState(() => Date.now());
  const names = useNames();
  const [kinds, setKinds] = useState<Set<string>>(new Set());
  const [controls, setControls] = useState<Set<string>>(new Set());
  const [subjects, setSubjects] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<WatchEvent | null>(null);
  const [lineage, setLineage] = useState<{ run: string; entry: string } | null>(null);

  const all = useMemo(() => events ?? [], [events]);
  const shown = useMemo(
    () => all.filter((e) => (!kinds.size || kinds.has(e.kind)) && (!controls.size || controls.has(e.control)) && (!subjects.size || subjects.has(e.subject.id))),
    [all, kinds, controls, subjects],
  );
  const countBy = (pick: (e: WatchEvent) => string, from: WatchEvent[]) => {
    const m = new Map<string, number>();
    for (const e of from) m.set(pick(e), (m.get(pick(e)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const byControl = countBy((e) => e.control, all);
  const bySubject = countBy((e) => e.subject.id, all);
  const filterCount = kinds.size + controls.size + subjects.size;
  const clear = () => {
    setKinds(new Set());
    setControls(new Set());
    setSubjects(new Set());
  };

  const tiles: { id: WatchKind | "flagged" | "subjects"; label: string; value: number; sub: string; tone?: "err" | "warn" }[] = [
    { id: "screened", label: "Screened hits", value: all.filter((e) => e.kind === "screened").length, sub: "prompts and responses the screener matched", tone: "err" },
    { id: "flagged", label: "Of which flagged", value: all.filter((e) => e.kind === "screened" && e.action === "flagged").length, sub: "recorded and let through under a flag policy" },
    { id: "unscreened", label: "Not screened", value: all.filter((e) => e.kind === "unscreened").length, sub: "the screener could not answer, nothing was looked at", tone: "warn" },
    { id: "taint_sink", label: "Taint to sink", value: all.filter((e) => e.kind === "taint_sink").length, sub: "untrusted content stopped at a tool that acts outside", tone: "warn" },
    { id: "egress", label: "Egress refused", value: all.filter((e) => e.kind === "egress").length, sub: "hosts outside the allowlist", tone: "err" },
    { id: "subjects", label: "Applications and agents", value: bySubject.length, sub: "with at least one event" },
  ];

  const donut = byControl.slice(0, 8).map(([label, value], i) => ({ label: labelOf(label), value, color: CAT[i % CAT.length], key: label }));

  return (
    <>
      {/* ── the band ── */}
      <div className="grid grid-cols-2 overflow-hidden rounded-md border border-line bg-surface sm:grid-cols-6">
        {tiles.map((t) => {
          const active = (t.id === "screened" || t.id === "unscreened" || t.id === "taint_sink" || t.id === "egress") && kinds.has(t.id);
          return (
            <div
              key={t.id}
              role="button"
              tabIndex={0}
              onClick={() => {
                if (t.id === "flagged") setKinds(new Set(["screened"]));
                else if (t.id === "subjects") clear();
                else setKinds((k) => (k.has(t.id) && k.size === 1 ? new Set() : new Set([t.id])));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  (e.currentTarget as HTMLElement).click();
                }
              }}
              aria-pressed={active}
              className={`focusable -mr-px -mb-px flex min-w-0 cursor-pointer flex-col gap-1 border-r border-b border-line px-3 py-2.5 text-left transition-colors ${active ? "bg-raise/80" : "hover:bg-raise/50"}`}
            >
              {/* The figure stays plain; a tone is a dot beside the label. */}
              <span className="flex min-w-0 items-center gap-1.5 text-[10.5px] text-faint" title={t.label}>
                {t.tone && t.value > 0 && <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${t.tone === "err" ? "bg-err" : "bg-warn"}`} />}
                <span className="truncate">{t.label}</span>
              </span>
              <span className="tnum text-[22px] leading-none font-semibold tracking-[-0.02em] text-fg">
                {events ? t.value.toLocaleString("en-GB") : "…"}
              </span>
              <span className="line-clamp-2 text-[10px] leading-[1.35] break-words text-ghost" title={t.sub}>{t.sub}</span>
            </div>
          );
        })}
      </div>

      {/* Nothing on record yet: one empty line in the list below, not an empty chart and empty filters beside it. */}
      {(!events || all.length > 0) && (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        {/* ── by control ── */}
        <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
          <div className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line bg-raise/55 px-4 py-2.5">
            <span className="text-[15px] font-semibold tracking-[-0.005em]">Events by control</span>
            <span className="text-[11px] leading-[1.55] text-faint">pick one to filter</span>
          </div>
          <div className="p-4">
            {!events && <Skeleton lines={4} />}
            {events && donut.length === 0 && <p className="text-[11.5px] text-faint">Nothing on the watch yet.</p>}
            {donut.length > 0 && (
              <Donut
                data={donut}
                size={110}
                onPick={(label) => {
                  const key = donut.find((d) => d.label === label)?.key;
                  if (key) setControls((c) => toggleIn(c, key));
                }}
              />
            )}
          </div>
        </section>

        {/* ── filters ── */}
        <section className="flex flex-col gap-2 rounded-lg border border-line bg-surface px-4 py-3 elev-1">
          <FilterBar count={filterCount} onClear={clear}>
            <Chips
              label="Kind"
              items={(["screened", "unscreened", "taint_sink", "egress"] as WatchKind[]).map((k) => ({ value: k, label: WATCH_LABEL[k], count: events ? all.filter((e) => e.kind === k).length : undefined, active: kinds.has(k), tone: KIND_TONE[k] }))}
              onToggle={(v) => setKinds((s) => toggleIn(s, v))}
            />
            <Chips
              label="Control"
              items={byControl.slice(0, 10).map(([k, n]) => ({ value: k, label: resolveControl(k)?.id ?? controlLabel(k), count: n, active: controls.has(k) }))}
              onToggle={(v) => setControls((s) => toggleIn(s, v))}
            />
            <Chips
              label="Application or agent"
              items={bySubject.slice(0, 10).map(([k, n]) => ({ value: k, label: k ? displayIn(names, k) : "(unnamed)", count: n, active: subjects.has(k) }))}
              onToggle={(v) => setSubjects((s) => toggleIn(s, v))}
            />
          </FilterBar>
        </section>
      </div>
      )}

      {/* ── the list ── */}
      <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
        <div className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line bg-raise/55 px-4 py-2.5">
          <span className="text-[15px] font-semibold tracking-[-0.005em]">Events</span>
          <span className="max-w-[110ch] text-[11px] leading-[1.55] text-faint">
            {events ? `${shown.length.toLocaleString("en-GB")} of ${all.length.toLocaleString("en-GB")} · newest first · excerpts masked` : "Reading the run records…"}
          </span>
        </div>
        <div className="af-scroll-x af-sticky-first">
          <table className="af-stack w-full min-w-[920px] border-collapse text-[11.5px]">
            <thead className="sticky top-0 z-10 bg-surface">
              <tr className="border-b border-line text-left text-[10.5px] text-faint">
                <th className="px-4 py-2 font-medium">Kind</th>
                <th className="px-3 py-2 font-medium">Control</th>
                <th className="px-3 py-2 font-medium">Application or agent</th>
                <th className="px-3 py-2 font-medium">Principal</th>
                <th className="px-3 py-2 font-medium">What the control saw</th>
                <th className="px-3 py-2 text-right font-medium">When</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <tr key={e.id} onClick={() => setOpen(e)} className="cursor-pointer border-b border-line last:border-0 hover:bg-raise/40">
                  <td data-label="Kind" className="px-4 py-2 align-top max-sm:!bg-transparent">
                    <Status tone={e.action === "flagged" ? "warn" : KIND_TONE[e.kind]}>{WATCH_LABEL[e.kind]}</Status>
                    <span className="block text-[10px] text-ghost">{e.action}{e.tool ? ` · ${e.tool}` : ""}</span>
                  </td>
                  <td data-label="Control" className="px-3 py-2 align-top"><ControlMark control={e.control} /></td>
                  <td data-label="Application or agent" className="px-3 py-2 align-top">
                    <span className="flex flex-col">
                      <span className="text-[12px] font-medium text-fg">{e.subject.id ? <Named id={e.subject.id} /> : "(unnamed)"}</span>
                      <span className="text-[10.5px] text-faint">{e.subject.kind}{e.node ? ` · ${e.node}` : ""}</span>
                    </span>
                  </td>
                  <td data-label="Principal" className="px-3 py-2 align-top text-dim">{e.principal || <span className="text-ghost">—</span>}</td>
                  <td data-label="What the control saw" className="px-3 py-2 align-top">
                    <span className="line-clamp-2 max-w-[48ch] font-mono text-[10.5px] leading-[1.5] text-mist">{e.excerpt || e.detail || e.title}</span>
                  </td>
                  <td data-label="When" className="tnum px-3 py-2 text-right align-top whitespace-nowrap text-faint" title={e.at || undefined}>{ago(e.at, now)}</td>
                </tr>
              ))}
              {events && shown.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-[11.5px] text-faint">{all.length ? "Nothing matches these filters." : "No injection, taint-to-sink or egress event on record yet."}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {open && (
        <DrillModal
          title={`${WATCH_LABEL[open.kind]} · ${open.subject.id ? displayIn(names, open.subject.id) : "(unnamed)"}`}
          subtitle={open.detail || open.title}
          href={open.run ? `/runs?id=${encodeURIComponent(open.run)}` : undefined}
          onClose={() => setOpen(null)}
          actions={
            <span className="flex flex-wrap items-center gap-2">
              <Tag tone={open.action === "flagged" ? "warn" : "err"}>{open.action}</Tag>
              <Button size="sm" variant="solid" tone="neutral" onClick={() => setLineage({ run: open.run, entry: open.entry })} disabled={!open.entry}>Lineage</Button>
            </span>
          }
        >
          <div className="grid grid-cols-1 gap-px bg-line md:grid-cols-2">
            <Fact k="Control" v={resolveControl(open.control) ? <ControlRef control={open.control} size="md" /> : <ControlMark control={open.control} />} />
            <Fact
              k={open.subject.kind === "application" ? "Application" : "Agent"}
              v={
                open.subject.kind === "application" ? (
                  <DrillLink href={`/applications/${encodeURIComponent(open.subject.id)}`} className="focusable underline"><Named id={open.subject.id} /></DrillLink>
                ) : (
                  open.subject.id ? <Named id={open.subject.id} /> : "(unnamed)"
                )
              }
            />
            <Fact k="Principal" v={open.principal || "none presented"} />
            <Fact k="Tool" v={open.tool || "none"} />
            <Fact
              k="Run · entry"
              v={
                <Mono className="text-[11px]">
                  <DrillLink href={`/runs?id=${encodeURIComponent(open.run)}`} className="focusable rounded-sm underline">{open.run}</DrillLink> · {open.entry || "—"}
                </Mono>
              }
            />
            <Fact k="When" v={`${ago(open.at, now)} · ${open.at ? new Date(open.at).toLocaleString("en-GB") : "unknown"} · ${(open.t / 1000).toFixed(1)}s into the run`} />
          </div>
          <div className="flex flex-col gap-1 border-t border-line px-4 py-3">
            <span className="text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">What the control saw · masked by credential shape</span>
            <pre className="max-h-64 overflow-auto rounded-sm border border-line bg-canvas px-3 py-2 font-mono text-[10.5px] leading-[1.55] whitespace-pre-wrap text-mist">{open.excerpt || open.detail || "(no excerpt recorded)"}</pre>
          </div>
          {open.because.length > 0 && (
            <p className="border-t border-line px-4 py-2 text-[10.5px] text-ghost">Derived from {open.because.join(", ")}.</p>
          )}
        </DrillModal>
      )}

      {lineage && <LineageDrawer runId={lineage.run} entryId={lineage.entry} onClose={() => setLineage(null)} />}
    </>
  );
}

function Fact({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 bg-surface px-4 py-2.5">
      <span className="text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">{k}</span>
      <span className="text-[11.5px] leading-[1.6] text-faint">{v}</span>
    </div>
  );
}
