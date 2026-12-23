"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Named } from "./named";
import { usePathname } from "next/navigation";
import { CONTROLS, FAMILIES, controlLabel, explainControl } from "@/lib/guardrails";
import { GUARDRAILS } from "@/lib/data-guardrails";
import { enforcementOf, servedReferences, useControls, type ControlsRead } from "@/lib/controls-status";
import { ask, type Answer } from "@/lib/api/pending";
import { AnswerFailure } from "./pending";
import { Mono } from "./ui";
import { DrillLink } from "./drill";

/**
 * A reference to a control in the register, wherever a control fired.
 *
 * A refusal, a taint mark, a gate or a kill is the register doing its job;
 * the entry that records it should name the control the way the register
 * does, with its identifier, so a reviewer can go from the firing to the
 * control statement in one click. A plain click on the chip opens the
 * control over the page the reader is on (ControlDetail, the same body the
 * Controls page opens); its "Go to page" goes to the Controls page with the
 * control opened. The anchor keeps its href, so a new tab still works.
 */

const FAMILY_COLOR: Record<string, string> = {
  AC: "var(--t-c1)", DP: "var(--t-c2)", HO: "var(--t-c8)", IN: "var(--t-c5)", RS: "var(--t-c7)", AU: "var(--t-c3)", ID: "var(--t-c9)",
};

/** Each cited standard's mark colour. */
export const STD_TONE: Record<string, string> = {
  "OWASP Agentic": "var(--t-c2)", "OWASP LLM": "var(--t-c7)", "NIST AI RMF": "var(--t-c5)", "ISO/IEC 42001": "var(--t-c1)", "EU AI Act": "var(--t-c8)",
};

/** One cited entry of a standard, as a small chip. */
export function StandardChip({ std, ref_, name }: { std: string; ref_: string; name: string }) {
  return (
    <span title={`${std} — ${name}`} className="inline-flex items-center gap-1 rounded-sm border border-line bg-raise px-1.5 py-px text-[9.5px] text-dim">
      <span className="size-1.5 rounded-[2px]" style={{ background: STD_TONE[std] ?? "var(--t-fg-4)" }} />
      {ref_}
    </span>
  );
}

/** The control an operator kill is the evidence of. */
export const KILL_CONTROL = "AF-RS-03";

/** Resolve a journal control key (`capability`, `taint`, `contract.breach`) or a register id (`AF-AC-01`). */
export function resolveControl(key: string): { id: string; title: string; family: string; statement: string } | null {
  const byId = CONTROLS.find((c) => c.id === key);
  if (byId) return { id: byId.id, title: byId.title, family: byId.family, statement: byId.statement };
  const why = explainControl(key);
  if (!why.id) return null;
  const c = CONTROLS.find((x) => x.id === why.id)!;
  return { id: c.id, title: c.title, family: c.family, statement: c.statement };
}

/** The record of firings (`GET /api/guardrails`) as a control's detail reads it. */
export interface FiringRecord {
  counts: Record<string, number>;
  byAgent?: Record<string, Record<string, number>>;
  recent: { control: string; run: string; agent: string; node: string; title: string; detail: string; at: string }[];
}

/** The keys a control is counted under: its journal key (a refusal) and its catalogue id (a kill or a marking). */
function keysOf(c: { id: string; journal: string }): string[] {
  return (c.journal === c.id ? [c.id] : [c.journal, c.id]).filter((k) => k !== "—");
}
const sumOf = (m: Record<string, number> | undefined, c: { id: string; journal: string }) => keysOf(c).reduce((n, k) => n + (m?.[k] ?? 0), 0);

function Cell({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 bg-surface px-4 py-2.5">
      <span className="text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">{k}</span>
      <span className="text-[11.5px] leading-[1.6] text-faint">{v}</span>
    </div>
  );
}

type Fact = { fact: string; holds: boolean | null; said: string; unused: boolean };

/** One fact's verdict. A fact on a path nobody is on was not judged: its "holds" holds for nobody, so it is never green. */
export function factVerdict(f: Fact): { word: string; tone: "text-ok" | "text-err" | "text-warn" | "text-faint" } {
  if (f.unused) return { word: "not judged", tone: "text-faint" };
  return f.holds === true ? { word: "holds", tone: "text-ok" } : f.holds === false ? { word: "does not hold", tone: "text-err" } : { word: "not known", tone: "text-warn" };
}

/** The one line counting a control's checks; green only when every judged check holds and none is unknown or unjudged. */
export function factCountLine(facts: Fact[]): { line: string; tone: string } {
  const judged = facts.filter((f) => !f.unused);
  const held = judged.filter((f) => f.holds === true).length;
  const broken = judged.filter((f) => f.holds === false).length;
  const unknown = judged.length - held - broken;
  const unjudged = facts.length - judged.length;
  const line = [
    `${held} of ${facts.length} check${facts.length === 1 ? "" : "s"} hold${held === 1 && facts.length === 1 ? "s" : ""}`,
    broken ? `${broken} do${broken === 1 ? "es" : ""} not` : "",
    unknown ? `${unknown} not known` : "",
    unjudged ? `${unjudged} not judged` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return { line, tone: broken ? "text-err" : unknown ? "text-warn" : unjudged || !held ? "text-faint" : "text-ok" };
}

/** The checks behind "On this deployment now": one counting line, the engine's own sentences folded away. */
export function FactChecks({ facts }: { facts: Fact[] }) {
  if (!facts.length) return null;
  const { line, tone } = factCountLine(facts);
  return (
    <details className="text-[10.5px]">
      <summary className={`focusable w-fit cursor-pointer rounded-sm leading-4 select-none max-sm:py-2 ${tone}`}>{line}</summary>
      <span className="mt-1 flex max-h-40 flex-col gap-0.5 overflow-y-auto text-dim">
        {facts.map((f, i) => {
          const v = factVerdict(f);
          return (
            <span key={i} className="line-clamp-2" title={f.said || f.fact}>
              <span className={v.tone}>{v.word}</span> · {f.said || f.fact}
            </span>
          );
        })}
      </span>
    </details>
  );
}

/**
 * One register control in full: the standards it cites, whether this
 * deployment enforces it now, its firings, implementation, evidence, family,
 * framework domains, the guardrails it implements, and its latest firings
 * (each opens its run). Drawn from the controls answer and the firing record;
 * null for either leaves out what it would have said. The body of every
 * control's modal.
 */
export function ControlDetail({ id, status, record, recordAnswer }: { id: string; status: ControlsRead | null; record: FiringRecord | null; recordAnswer?: Answer<unknown> | null }) {
  const control = CONTROLS.find((c) => c.id === id);
  if (!control) return <p className="px-4 py-3 text-[12px] text-faint">{id} is not in the register.</p>;
  const served = status?.state === "ok" ? status.frameworks : null;
  const placed = (served ?? []).filter((f) => f.basis === "placed");
  const mapWhy = !status ? "Reading…" : status.state === "pending" ? "Not built" : status.state !== "ok" ? "Not read" : served === null ? "—" : "";
  const refs = servedReferences(status, control.id);
  const placedIn = (obligations: { ref: string; name: string; controls: string[] }[]) => obligations.find((o) => o.controls.includes(control.id)) ?? null;
  const fired = control.journal === "—" ? null : sumOf(record?.counts, control);
  const firings = record ? record.recent.filter((e) => keysOf(control).includes(e.control)).slice(0, 8) : [];
  const implementsGuardrails = GUARDRAILS.filter((g) => g.implementedBy.includes(control.id));
  return (
    <>
      <div className="flex flex-wrap gap-1 border-b border-line px-4 py-3">
        {refs.refs === null ? (
          <span className="text-[11px] text-faint">—</span>
        ) : !refs.refs.length ? (
          <span className="text-[11px] text-faint">No standard is cited for it.</span>
        ) : (
          refs.refs.map((x) => <StandardChip key={`${x.std}${x.ref}`} std={x.std} ref_={x.ref} name={x.name} />)
        )}
      </div>
      <div className="grid grid-cols-1 gap-px bg-line md:grid-cols-2">
        <Cell
          k="On this deployment now"
          v={
            status?.state === "ok" ? (
              (() => {
                const enf = enforcementOf(status, control.id)!;
                const facts = status.byId.get(control.id)?.facts ?? [];
                return (
                  <span className="flex flex-col gap-1">
                    <span>{`${enf.label[0].toUpperCase()}${enf.label.slice(1)}`}</span>
                    {/* One line counts the checks; the engine's own sentences stay folded away. */}
                    <FactChecks facts={facts} />
                  </span>
                );
              })()
            ) : status ? (
              <AnswerFailure inline answer={status} what="Not reported" />
            ) : (
              "Reading…"
            )
          }
        />
        {status?.state === "ok" && status.byId.has(control.id) ? (
          <Cell
            k="Firings on this deployment"
            v={(() => {
              const st = status.byId.get(control.id)!;
              return st.fired === null ? <span title={st.firedWhy || undefined}>—</span> : st.fired.toLocaleString("en-GB");
            })()}
          />
        ) : (
          record && <Cell k="Firings on record" v={fired === null ? "Outside the run" : fired.toLocaleString("en-GB")} />
        )}
        <Cell k="Intended implementation" v={control.implementation} />
        <Cell k="Evidence" v={control.evidence} />
        {control.journal !== "—" && <Cell k="Journalled as" v={<Mono className="text-[11px]">{control.journal}</Mono>} />}
        <Cell k="Platform family" v={FAMILIES.find((f) => f.id === control.family)?.name ?? control.family} />
        <Cell k="Framework domains" v={placed.length ? placed.map((g) => `${g.short}: ${placedIn(g.obligations)?.name ?? "—"}`).join(" · ") : mapWhy || "No framework places it in a domain."} />
        <Cell k="Derives from" v={refs.refs === null ? "—" : refs.refs.length ? refs.refs.map((x) => `${x.std} ${x.ref}: ${x.name}`).join(" · ") : "No standard is cited for it."} />
        {record && fired !== null && fired > 0 && Object.entries(record.byAgent ?? {}).some(([, m]) => sumOf(m, control) > 0) && (
          <Cell
            k="Fired in"
            v={Object.entries(record.byAgent ?? {})
              .map(([a, m]) => [a, sumOf(m, control)] as const)
              .filter(([, n]) => n > 0)
              .map(([a, n]) => `${a} (${n})`)
              .join(", ")}
          />
        )}
        {implementsGuardrails.length > 0 && <Cell k="Implements guardrails" v={implementsGuardrails.map((g) => `${g.id} ${g.area}`).join(" · ")} />}
      </div>
      {recordAnswer && recordAnswer.state !== "ok" && (
        <p className="border-t border-line px-4 py-2.5">
          <AnswerFailure inline answer={recordAnswer} what="The record of firings could not be read" />
        </p>
      )}
      {firings.length > 0 && (
        <div className="flex flex-col border-t border-line">
          <span className="px-4 pt-3 pb-1 text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">Latest firings · open one for its run</span>
          {firings.map((e, i) => (
            <DrillLink key={`${e.run}-${i}`} href={`/runs?id=${encodeURIComponent(e.run)}`} className="focusable flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line px-4 py-2 last:border-0 hover:bg-raise/40 sm:flex-nowrap">
              <span className="flex min-w-0 grow flex-col max-sm:basis-full">
                <span className="truncate text-[11.5px] text-fg" title={e.title}>{e.title}</span>
                <span className="truncate text-[10.5px] text-faint" title={e.detail}>{e.detail}</span>
              </span>
              <span className="text-[10.5px] break-all text-ghost sm:shrink-0 sm:break-normal">
                <Named id={e.agent} />
                {e.node ? ` · ${e.node}` : ""}
              </span>
            </DrillLink>
          ))}
        </div>
      )}
    </>
  );
}

/** ControlDetail for a modal opened away from the Controls page: it reads the controls answer and the firing record itself. */
function ControlDetailLive({ id }: { id: string }) {
  const status = useControls();
  const [answer, setAnswer] = useState<Answer<unknown> | null>(null);
  const [record, setRecord] = useState<FiringRecord | null>(null);
  useEffect(() => {
    let stop = false;
    ask<FiringRecord>("guardrails").then((a) => {
      if (stop) return;
      // An answer that is not the record is a failed read, never a record to draw.
      if (a.state === "ok" && (!a.data || typeof a.data.counts !== "object")) {
        setAnswer({ state: "error", message: "GET /api/guardrails answered with something that is not the record of firings" });
        return;
      }
      setAnswer(a);
      if (a.state === "ok") setRecord({ counts: a.data.counts, byAgent: a.data.byAgent, recent: Array.isArray(a.data.recent) ? a.data.recent : [] });
    });
    return () => {
      stop = true;
    };
  }, []);
  return <ControlDetail id={id} status={status} record={record} recordAnswer={answer} />;
}

export function ControlRef({ control, size = "sm" }: { control: string; size?: "sm" | "md" }) {
  const pathname = usePathname();
  const c = resolveControl(control);
  if (!c) return null;
  const family = FAMILIES.find((f) => f.id === c.family)?.name ?? c.family;
  return (
    // Not the row it sits in: a click of any kind on the chip is the chip's (a plain click is held by the modal itself).
    <span className="contents" title={`${c.id} · ${family}. ${c.statement}`} onClick={(e) => e.stopPropagation()}>
      <DrillLink
        href={`/guardrails?control=${encodeURIComponent(c.id)}`}
        title={`${c.id} · ${c.title}`}
        subtitle={c.statement}
        // On the Controls page the modal is the control in full: no page to go to.
        goTo={pathname === "/guardrails" ? null : undefined}
        modal={() => <ControlDetailLive id={c.id} />}
        className={`focusable relative inline-flex max-w-full items-center gap-1.5 rounded-sm border border-line bg-surface font-medium text-fg transition-colors hover:border-line-strong hover:bg-raise max-sm:before:absolute max-sm:before:inset-x-0 max-sm:before:content-[''] ${
          size === "md" ? "px-2 py-1 text-[11px] max-sm:before:-inset-y-1" : "px-1.5 py-px text-[10px] max-sm:before:-inset-y-[7px]"
        }`}
      >
        <span className="size-1.5 shrink-0 rounded-[2px]" style={{ background: FAMILY_COLOR[c.family] ?? "var(--t-fg-4)" }} />
        <span className="tnum shrink-0 font-mono">{c.id}</span>
        <span className="truncate text-faint">{c.title}</span>
      </DrillLink>
    </span>
  );
}

/** A control as a chip: its register row when it has one, else the key in words, since a refusal must still say what refused it. */
export function ControlMark({ control }: { control: string }) {
  if (!control) return null;
  if (resolveControl(control)) return <ControlRef control={control} />;
  // No register row: the key's own line in words (lib/guardrails.ts CONTROL_LABELS), with the key itself on hover.
  return (
    <span title={control} className="inline-flex items-center rounded-sm border border-line bg-surface px-1.5 py-px text-[10px] font-medium text-fg">
      {controlLabel(control)}
    </span>
  );
}
