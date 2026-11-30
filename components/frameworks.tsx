"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Status, Tag } from "./ui";
import { Banner } from "./overlays";
import { Field, Input } from "./forms";
import { Pick } from "./select";
import { ControlRef } from "./control-ref";
import { Figures, Section } from "./section";
import { GroupHeader } from "./page-tabs";
import { DrillLink, DrillModal, useDrill } from "./drill";
import { EvidencePackPanel } from "./evidence";
import { soon } from "@/lib/soon";
import { agentHref } from "@/lib/agent-link";
import { listAgents, type AgentSummary } from "@/lib/api/l2";
import { OBLIGATION_STATUSES, getFrameworkView, listFrameworks, type AgentObligation, type FrameworkAgent, type FrameworkInfo, type ObligationControl, type RegulatoryView } from "@/lib/api/assurance";
import { CONFIGURATION_META, EMPTY_PACK_FORM, OBLIGATION_META, frameworkLine, isUnmapped, viewCounts } from "@/lib/assurance-words";
// The console's one date format: "23 Nov 2026, 11:02 UTC".
import { stamp as whenText } from "@/lib/when";

/**
 * Framework views: the estate through one framework. Each saved agent is set
 * against the framework's obligations, each obligation reading evidenced (a
 * control answering it is enforced now and fired in the period), configured
 * (one is enforced now and none fired), or not evidenced (none answering it is
 * enforced now, or none answers it), with the controls and firings behind it.
 * Enforcement is read when the view is asked for. The client's own list (the
 * ABB ICL) is a framework here once it is loaded on the Compliance page, and
 * says it is not loaded until then. The doors are lib/api/assurance.ts, the
 * words lib/assurance-words.ts.
 */

/** The plain statement for a framework with no obligations mapped. Renders nothing for one that has them. */
export function UnmappedNotice({ framework }: { framework: FrameworkInfo }) {
  if (!isUnmapped(framework)) return null;
  return <Banner tone="warn" title={`No obligations of ${framework.short} are mapped`} />;
}

/** A control's firings as a link to its evidence pack: a plain click builds the pack in a modal, as the Evidence page builds it. */
function FiringsLink({ c }: { c: ObligationControl }) {
  const href = `/evidence?control=${encodeURIComponent(c.id)}`;
  return (
    <DrillLink
      href={href}
      title={`Evidence pack · ${c.id}`}
      subtitle={c.title}
      size="xl"
      modal={() => <EvidencePackPanel form={{ ...EMPTY_PACK_FORM, control: c.id }} />}
      className="focusable rounded-sm text-dim underline"
    >
      {c.firings} firing{c.firings === 1 ? "" : "s"}
      {c.latest ? `, latest ${whenText(c.latest)}` : ""}
    </DrillLink>
  );
}

/** One obligation for one agent: the controls answering it, their enforcement now and their firings. */
function ObligationDetail({ o }: { o: AgentObligation }) {
  const m = OBLIGATION_META[o.status];
  return (
    <div className="flex flex-col gap-3 p-4">
      <span className="flex flex-wrap items-center gap-2">
        <Status tone={m.tone}>{m.label}</Status>
        {o.detail && (
          <span className="line-clamp-2 min-w-0 text-[12px] leading-[1.55] text-dim" title={o.detail}>
            {o.detail}
          </span>
        )}
      </span>
      {o.controls.length ? (
        // Below 640px each control is a card of "label: value" lines inside the modal; from 640px a table that fits it.
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="af-stack w-full border-collapse text-[11.5px] sm:min-w-[560px]">
            <thead>
              <tr className="border-b border-line bg-raise/40 text-left text-[10.5px] text-faint">
                <th className="px-3 py-1.5 font-medium">Control</th>
                <th className="px-3 py-1.5 font-medium">Enforcement now</th>
                <th className="px-3 py-1.5 font-medium">Firings in the period</th>
              </tr>
            </thead>
            <tbody>
              {o.controls.map((c) => {
                const conf = CONFIGURATION_META[c.configuration] ?? { label: c.configuration, tone: "neutral" as const };
                return (
                  <tr key={c.id} className="border-b border-line align-top last:border-0">
                    <td data-label="" className="px-3 py-1.5">
                      <ControlRef control={c.id} />
                      <span className="mt-0.5 block text-fg">{c.title}</span>
                    </td>
                    <td data-label="Enforcement now" className="px-3 py-1.5">
                      <span className="inline-flex">
                        <Tag tone={conf.tone}>{conf.label}</Tag>
                      </span>
                      {/* The engine's own sentence is one line here; the whole of it is the title. */}
                      {c.detail && (
                        <span className="mt-0.5 line-clamp-1 max-w-[46ch] leading-[1.5] text-faint" title={c.detail}>
                          {c.detail}
                        </span>
                      )}
                    </td>
                    <td data-label="Firings in the period" className="px-3 py-1.5 whitespace-nowrap">
                      {c.firings === null ? <span className="text-faint">acts outside a run</span> : c.firings > 0 ? <FiringsLink c={c} /> : <span className="text-faint">no firing</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-[12px] text-faint">No control answers it.</p>
      )}
    </div>
  );
}

/** An obligation's line; a click opens it in a modal with the controls behind its reading. */
function ObligationRow({ o, agent }: { o: AgentObligation; agent: string }) {
  const m = OBLIGATION_META[o.status];
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="focusable flex w-full cursor-pointer items-center gap-2 border-b border-line px-3 py-1.5 text-left text-[11.5px] last:border-b-0 hover:bg-raise/40 max-sm:min-h-9"
      >
        <span className="shrink-0 font-mono text-[10.5px] text-mist">{o.ref}</span>
        <span className="min-w-0 flex-1 text-fg">{o.name}</span>
        <span title={o.detail || undefined} className="inline-flex shrink-0">
          <Status tone={m.tone}>{m.label}</Status>
        </span>
      </button>
      {open && (
        <DrillModal title={`${o.ref} · ${o.name}`} subtitle={`${agent} · ${o.controls.length} control${o.controls.length === 1 ? "" : "s"} answering it`} size="lg" onClose={() => setOpen(false)}>
          <ObligationDetail o={o} />
        </DrillModal>
      )}
    </>
  );
}

function AgentCard({ a }: { a: FrameworkAgent }) {
  return (
    <div className="overflow-hidden rounded-md border border-line">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/40 px-3 py-2">
        <DrillLink href={agentHref(a.agent)} className="focusable rounded-sm text-[12.5px] font-semibold text-fg hover:underline">
          {a.agent}
        </DrillLink>
        {a.deployed && <Tag>deployed version {a.deployed.version}</Tag>}
        <span className="grow" />
        <span className="text-[10.5px] text-faint">{OBLIGATION_STATUSES.filter((s) => a.summary[s]).map((s) => `${a.summary[s]} ${OBLIGATION_META[s].label.toLowerCase()}`).join(" · ") || "no obligations mapped"}</span>
      </div>
      {a.obligations.length ? (
        a.obligations.map((o) => <ObligationRow key={`${o.ref}:${o.name}`} o={o} agent={a.agent} />)
      ) : (
        <p className="px-3 py-2 text-[11px] text-faint">No obligations mapped.</p>
      )}
    </div>
  );
}

/** The estate through one framework. Presentational. */
export function FrameworkViewPanel({ view }: { view: RegulatoryView }) {
  const unmapped = isUnmapped(view.framework);
  const counts = viewCounts(view);
  return (
    <div className="@container flex flex-col gap-3">
      <UnmappedNotice framework={view.framework} />
      {!unmapped && <Figures items={OBLIGATION_STATUSES.map((s) => ({ k: OBLIGATION_META[s].label.toLowerCase(), v: counts[s] }))} />}
      {/* One line: the framework and the period. Where the mapping comes from and the as-of sentence are its title. */}
      <p
        className="text-[11px] break-words text-faint"
        title={
          [view.framework.mapping.length ? `Mapped from ${view.framework.mapping.join(" and ")}.` : "", view.as_of ? `${view.as_of.charAt(0).toUpperCase()}${view.as_of.slice(1)}.` : ""].filter(Boolean).join(" ") || undefined
        }
      >
        {view.framework.name} · {whenText(view.period.from)} to {whenText(view.period.to)}
      </p>
      {view.agents.length ? (
        <div className="af-list af-list-tall grid grid-cols-1 items-start gap-3 @3xl:grid-cols-2">
          {view.agents.map((a) => (
            <AgentCard key={a.agent} a={a} />
          ))}
        </div>
      ) : (
        <p className="text-[12px] text-faint">No agent is saved yet.</p>
      )}
    </div>
  );
}

function FrameworksPage() {
  const params = useSearchParams();
  const router = useRouter();
  const drill = useDrill();
  const [frameworks, setFrameworks] = useState<FrameworkInfo[] | null>(null);
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  /** Why the agents were not read: the agent picker says so, never offering an empty list as the estate's. */
  const [agentsError, setAgentsError] = useState("");
  const [agent, setAgent] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [view, setView] = useState<RegulatoryView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const name = params.get("name") ?? frameworks?.[0]?.id ?? "";
  const iso = (local: string): string | undefined => (local && !Number.isNaN(Date.parse(local)) ? new Date(local).toISOString() : local || undefined);
  const load = useCallback(() => {
    if (!name) return;
    setBusy(true);
    getFrameworkView(name, { agent: agent || undefined, from: iso(from), to: iso(to) })
      .then((v) => {
        setView(v);
        setError("");
      })
      .catch((e) => {
        setView(null);
        setError((e as Error).message);
      })
      .finally(() => setBusy(false));
  }, [name, agent, from, to]);
  useEffect(() => soon(load), [load]);
  useEffect(() => {
    listFrameworks()
      .then(setFrameworks)
      .catch((e) => setError((e as Error).message));
    listAgents()
      .then((a) => {
        setAgents(a);
        setAgentsError("");
      })
      .catch((e) => {
        setAgents([]);
        setAgentsError((e as Error).message);
      });
  }, []);
  const groups = useMemo(() => {
    const all = frameworks ?? [];
    return [
      { title: "Regulations", rows: all.filter((f) => f.kind === "regulation") },
      { title: "Frameworks", rows: all.filter((f) => f.kind !== "regulation") },
    ];
  }, [frameworks]);
  // A framework catalogue that did not answer: the failure is shown above, and both panels say they were not read.
  const quietDown = Boolean(error) && !frameworks;
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <GroupHeader group="assurance" tab="frameworks">
        Each saved agent against one framework&rsquo;s obligations.
      </GroupHeader>
      {error && (
        <Banner tone="err" title="Could not read the framework">
          {error}
        </Banner>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <Section title="Frameworks and regulations" hue="control">
          {frameworks === null && <p className="text-[12px] text-faint">{quietDown ? "Not read." : "Reading the catalogue…"}</p>}
          {frameworks?.length === 0 && <p className="text-[12px] text-faint">No framework or regulation is in the catalogue.</p>}
          {groups.map((g) =>
            g.rows.length ? (
              <div key={g.title} className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-dim">{g.title}</span>
                <ul className="grid grid-cols-2 gap-x-2 sm:grid-cols-3 lg:grid-cols-1">
                  {g.rows.map((f) => (
                    <li key={f.id}>
                      <button
                        type="button"
                        onClick={() => router.push(`/frameworks?name=${encodeURIComponent(f.id)}`, { scroll: false })}
                        aria-current={f.id === name || undefined}
                        className={`focusable flex w-full cursor-pointer flex-col rounded-sm px-2 py-1.5 text-left hover:bg-raise/40 ${f.id === name ? "bg-raise/60" : ""}`}
                      >
                        <span className="text-[12px] font-medium text-fg">{f.short}</span>
                        <span className={`text-[10.5px] ${isUnmapped(f) ? "text-warn" : "text-faint"}`}>{frameworkLine(f)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
        </Section>
        <Section
          title={view?.framework.short ?? "View"}
          hue="control"
          meta={view ? `${view.count} agent${view.count === 1 ? "" : "s"}` : error ? "not read" : frameworks?.length === 0 ? undefined : name ? "reading…" : "pick one"}
          action={
            name ? (
              <Button
                size="sm"
                variant="solid"
                tone="neutral"
                disabled={!view || isUnmapped(view.framework)}
                onClick={() =>
                  drill.open(<EvidencePackPanel form={{ ...EMPTY_PACK_FORM, framework: name }} />, {
                    title: `Evidence pack · ${view?.framework.short ?? name}`,
                    subtitle: view?.framework.name,
                    href: `/evidence?framework=${encodeURIComponent(name)}`,
                  })
                }
              >
                Evidence pack
              </Button>
            ) : quietDown ? (
              <Button size="sm" variant="solid" tone="neutral" disabled>
                Evidence pack
              </Button>
            ) : undefined
          }
        >
          <div className="@container">
          <div className="grid grid-cols-1 gap-3 @xl:grid-cols-3">
            <Field label="Agent" error={agentsError ? `the agents could not be read: ${agentsError}` : undefined}>
              <Pick value={agent} onChange={setAgent} options={[{ value: "", label: "Every agent" }, ...agents.map((a) => ({ value: a.id, label: a.name }))]} />
            </Field>
            <Field label="From" hint="default: 30 days back">
              <Input type="datetime-local" value={from} onChange={setFrom} />
            </Field>
            <Field label="To" hint="default: now">
              <Input type="datetime-local" value={to} onChange={setTo} />
            </Field>
          </div>
          </div>
          {view ? <FrameworkViewPanel view={view} /> : busy ? <p className="text-[12px] text-faint">Reading…</p> : quietDown ? <p className="text-[12px] text-faint">Not read.</p> : null}
        </Section>
      </div>
      {drill.element}
    </div>
  );
}

export function FrameworksView() {
  return (
    <Suspense>
      <FrameworksPage />
    </Suspense>
  );
}
