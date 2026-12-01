"use client";

import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { askAbout, loadCard, resolveHref, type CardData, type CardKind, type CardLoad, type ControlCard, type DocumentCard, type RunCard, type WorkflowCard } from "@/lib/assistant-cards";
import { idParts } from "@/lib/answer-blocks";
import { Button, RUN_STATE as RUN_WORDS } from "./ui";

/**
 * A record or page drawn inside the conversation, where an answer's tile,
 * table row or link was clicked: the chat is never left on the first click.
 * The card reads the record through the console's own API routes
 * (lib/assistant-cards.ts) and shows its key facts. It is read-only: a solid
 * "Go to page" is the one control that leaves for the console page, and a link
 * inside the card (a run's workflow, a control's last firing) opens in the
 * card itself, with a way back.
 *
 * Colours are the assistant's tokens (`--ask-*`, app/globals.css), each kind of
 * card in its own categorical colour; red only ever means a failure.
 */

/* ═══════════════════ colour ═══════════════════ */

type Tone = "red" | "orange" | "amber" | "green" | "blue" | "teal" | "violet" | "olive" | "magenta" | "slate";

/** Text on a solid colour (a kind's icon, Ask about this): white in light, near-black in dark. */
const ON_SOLID = "var(--ask-on-action, #ffffff)";

const KIND: Record<CardKind, { label: string; colour: string; icon: ReactNode }> = {
  run: { label: "Run", colour: "var(--ask-blue, var(--t-c2))", icon: <IconPlay /> },
  workflow: { label: "Workflow", colour: "var(--ask-violet, var(--t-c10))", icon: <IconFlow /> },
  control: { label: "Control", colour: "var(--ask-magenta, var(--t-c9))", icon: <IconShield /> },
  document: { label: "Knowledge document", colour: "var(--ask-olive, var(--t-c5))", icon: <IconDoc /> },
  page: { label: "Console page", colour: "var(--ask-slate, var(--t-fg-4))", icon: <IconPage /> },
  unknown: { label: "Link", colour: "var(--ask-slate, var(--t-fg-4))", icon: <IconPage /> },
};

/** The console's run states (components/ui.tsx RUN_STATE) in the answer blocks' tones, so a row and its card agree. */
const RUN_TONE: Record<string, Tone> = { done: "green", failed: "red", killed: "red", suspended: "amber", running: "blue", closed: "slate" };
const DOC_TONE: Record<string, Tone> = { admitted: "green", indexed: "green", ingested: "green", staged: "amber", pending: "amber", fetched: "blue", rejected: "red", failed: "red" };
const HARNESS_TONE: Record<string, Tone> = { sequence: "slate", delegate: "violet", await: "amber" };

/* ═══════════════════ values ═══════════════════ */

function when(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  return new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function took(ms: number | null): string | null {
  if (ms === null || ms < 0) return null;
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min`;
  return `${(ms / 3_600_000).toFixed(1)} h`;
}

function size(bytes: number | null): string | null {
  if (bytes === null) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** One line on what a page shows: the description's first sentence. */
function firstSentence(s: string): string {
  const m = /^(.+?[.!?])(\s|$)/.exec(s.trim());
  return m ? m[1] : s;
}

const words = (s: string) => s.replace(/_/g, " ");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const n = (v: number) => v.toLocaleString("en-GB");

/* ═══════════════════ pieces ═══════════════════ */

function Chip({ t, children, title }: { t: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className="ask-chip" data-tone={t}>
      {children}
    </span>
  );
}

function PlainChip({ children, mono = false }: { children: ReactNode; mono?: boolean }) {
  return (
    <span className={`ask-chip ${mono ? "font-mono font-medium" : ""}`} data-tone="slate" data-plain="">
      {children}
    </span>
  );
}

function None({ children = "none" }: { children?: ReactNode }) {
  return <span className="text-dim italic">{children}</span>;
}

function Id({ id }: { id: string }) {
  return (
    <>
      {idParts(id).map((p, k) => (
        <Fragment key={k}>
          {k > 0 && <wbr />}
          <span className="whitespace-nowrap">{p}</span>
        </Fragment>
      ))}
    </>
  );
}

function Fact({ label, children, mono = false, wide = false }: { label: string; children: ReactNode; mono?: boolean; wide?: boolean }) {
  return (
    <div className={`min-w-0 ${wide ? "col-span-full" : ""}`}>
      <dt className="text-[10.5px] font-medium tracking-[0.04em] text-dim uppercase">{label}</dt>
      <dd className={`mt-0.5 text-[12.5px] leading-snug break-words text-fg ${mono ? "font-mono text-[11.5px]" : ""}`}>{children ?? <None />}</dd>
    </div>
  );
}

function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-x-4 gap-y-3">{children}</dl>;
}

/** A passage with a coloured edge: an error, a gate, a statement. */
function Note({ label, t, children }: { label: string; t: Tone; children: ReactNode }) {
  return (
    <div
      data-tone={t}
      className="rounded-md border-l-[3px] px-3 py-2"
      style={{ borderColor: "var(--ask-tone)", background: "color-mix(in oklab, var(--ask-tone) var(--ask-tint), var(--ask-surface))" }}
    >
      <div className="text-[10.5px] font-semibold tracking-[0.04em] uppercase" style={{ color: "var(--ask-tone-ink)" }}>
        {label}
      </div>
      <div className="mt-0.5 text-[12.5px] leading-relaxed text-fg">{children}</div>
    </div>
  );
}

/** A link inside a card that opens its record in the card, not on a page. */
function Inner({ onOpen, children, mono = true }: { onOpen: () => void; children: ReactNode; mono?: boolean }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`focusable cursor-pointer text-left underline decoration-dotted underline-offset-2 hover:decoration-solid max-sm:min-h-8 max-sm:py-1.5 ${mono ? "font-mono text-[11.5px]" : ""}`}
      style={{ color: "var(--ask-blue-ink, var(--t-queue))" }}
    >
      {children}
    </button>
  );
}

/** A small heading inside a card body. */
function Sub({ children }: { children: ReactNode }) {
  return <div className="text-[10.5px] font-medium tracking-[0.04em] text-dim uppercase">{children}</div>;
}

/* ═══════════════════ the card ═══════════════════ */

export function InChatCard({ href, label, onClose, onSend, busy }: { href: string; label?: string; onClose: () => void; onSend: (text: string) => void; busy: boolean }) {
  /** The card's own trail: a link inside the card opens here, and Back returns. */
  const [trail, setTrail] = useState<{ href: string; label?: string }[]>([{ href, label }]);
  const at = trail[trail.length - 1];
  const target = resolveHref(at.href);
  const [load, setLoad] = useState<{ key: string; tick: number; value: CardLoad } | null>(null);
  /** Bumped by Try again. */
  const [tick, setTick] = useState(0);
  const key = `${at.href}\u0000${at.label ?? ""}`;

  // A new href or label starts the trail again (adjusted while rendering, not in an effect after it).
  const origin = `${href}\u0000${label ?? ""}`;
  const [startedAt, setStartedAt] = useState(origin);
  if (startedAt !== origin) {
    setStartedAt(origin);
    setTrail([{ href, label }]);
  }

  useEffect(() => {
    let live = true;
    loadCard(resolveHref(at.href)).then((value) => {
      if (live) setLoad({ key, tick, value });
    });
    return () => {
      live = false;
    };
  }, [at.href, key, tick]);

  const kind = KIND[target.kind];
  const ready = load && load.key === key ? load.value : null;
  const data = ready?.state === "ok" ? ready.data : null;
  const open = (h: string, l?: string) => setTrail((t) => [...t, { href: h, label: l }]);
  const title = data ? titleOf(data) : at.label || target.id || kind.label;
  // "Go to page" for anything with a console page, except a record the console said is not there.
  const gone = ready?.state === "missing" && ready.notFound;
  const leaves = target.kind !== "unknown" && !gone;

  return (
    <article
      className="af-fade-up w-full max-w-[760px] overflow-hidden rounded-lg border"
      data-card={target.kind}
      style={{ borderColor: `color-mix(in oklab, ${kind.colour} 34%, var(--ask-line, var(--t-line)))`, background: "var(--ask-surface, var(--t-surface))", boxShadow: "var(--shadow-2)" }}
      aria-label={`${kind.label}: ${title}`}
    >
      <header
        className="flex items-start gap-3 px-3.5 py-3"
        style={{ background: `color-mix(in oklab, ${kind.colour} 12%, var(--ask-surface, var(--t-surface)))`, borderBottom: `1px solid color-mix(in oklab, ${kind.colour} 26%, var(--ask-line, var(--t-line)))` }}
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-md" style={{ background: kind.colour, color: ON_SOLID }} aria-hidden>
          {kind.icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {trail.length > 1 && (
              <button
                type="button"
                onClick={() => setTrail((t) => t.slice(0, -1))}
                className="focusable inline-flex cursor-pointer items-center gap-1 rounded-sm bg-surface px-1.5 py-0.5 text-[10.5px] font-semibold text-fg hover:brightness-95 max-sm:min-h-8 max-sm:px-2.5"
                aria-label="Back to the previous card"
              >
                <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden>
                  <path d="M10 3 5 8l5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Back
              </button>
            )}
            <span className="text-[10.5px] font-semibold tracking-[0.07em] uppercase" style={{ color: `color-mix(in oklab, ${kind.colour} 65%, var(--t-fg))` }}>
              {kind.label}
            </span>
            {target.id && (
              <span className="min-w-0 font-mono text-[10.5px] text-dim" title={target.id}>
                <Id id={target.id} />
              </span>
            )}
          </div>
          <h3 className="mt-0.5 text-[14.5px] leading-snug font-semibold break-words text-fg">{title}</h3>
        </div>
        <Button size="sm" variant="solid" tone="err" onClick={onClose}>
          Close
        </Button>
      </header>

      <div className="space-y-3 px-3.5 py-3">
        {!ready ? <Skeleton /> : ready.state === "missing" ? <Missing load={ready} kind={target.kind} onRetry={() => setTick((v) => v + 1)} /> : <Body data={ready.data} open={open} onSend={onSend} busy={busy} />}
      </div>

      {(data || leaves) && (
        <footer className="flex flex-wrap items-center gap-2 border-t px-3.5 py-2.5" style={{ borderColor: "var(--ask-line, var(--t-line))", background: "var(--ask-surface-2, var(--t-canvas))" }}>
          {data && (
            <button
              type="button"
              disabled={busy}
              title={busy ? "Wait for the answer that is coming" : undefined}
              onClick={() => onSend(askAbout(data))}
              className="focusable inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm px-3 text-[12px] font-medium whitespace-nowrap transition-[filter,opacity] hover:brightness-[1.08] active:brightness-95 disabled:cursor-not-allowed disabled:opacity-45"
              style={{ background: "var(--ask-action, var(--t-ink))", color: ON_SOLID }}
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden>
                <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
              </svg>
              Ask about this
            </button>
          )}
          {leaves && (
            <Button size="sm" variant="solid" tone="ink" href={at.href} className="h-8">
              <span className="inline-flex items-center gap-1.5" data-go-to-page="">
                Go to page
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden>
                  <path d="M3 8h9.5M8.5 4l4 4-4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </Button>
          )}
        </footer>
      )}
    </article>
  );
}

function titleOf(d: CardData): string {
  switch (d.kind) {
    case "run":
      return d.run.workflow ? `${d.run.workflow} run` : d.run.id;
    case "workflow":
      return d.workflow.name;
    case "control":
      return d.control.title;
    case "document":
      return d.document.title;
    case "page":
      return d.page.id && d.page.path === "/evals" ? `Eval set ${d.page.id}` : d.page.title;
  }
}

function Skeleton() {
  const bar = (w: string) => <div className="af-pulse h-3 rounded-sm bg-raise" style={{ width: w }} />;
  return (
    <div className="space-y-3" aria-busy="true" role="status">
      <span className="sr-only">Loading</span>
      <div className="flex gap-2">
        <div className="af-pulse h-5 w-16 rounded-full bg-raise" />
        <div className="af-pulse h-5 w-20 rounded-full bg-raise" />
      </div>
      {bar("92%")}
      {bar("70%")}
      <div className="grid grid-cols-3 gap-4 pt-1">
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-1.5">
            {bar("50%")}
            {bar("80%")}
          </div>
        ))}
      </div>
    </div>
  );
}

function Missing({ load, kind, onRetry }: { load: Extract<CardLoad, { state: "missing" }>; kind: CardKind; onRetry: () => void }) {
  const head = load.notFound ? "Not found" : load.notAllowed ? "Not allowed" : kind === "unknown" ? "Not a console link" : "Could not be read";
  return (
    <div className="space-y-2.5" role="alert">
      <Note label={head} t={load.notFound || kind === "unknown" ? "slate" : "red"}>
        {load.reason}
      </Note>
      {!load.notFound && !load.notAllowed && kind !== "unknown" && (
        <Button size="sm" variant="solid" tone="neutral" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

function Body({ data, open, onSend, busy }: { data: CardData; open: (href: string, label?: string) => void; onSend: (text: string) => void; busy: boolean }) {
  switch (data.kind) {
    case "run":
      return <RunBody r={data.run} open={open} />;
    case "workflow":
      return <WorkflowBody w={data.workflow} open={open} />;
    case "control":
      return <ControlBody c={data.control} open={open} />;
    case "document":
      return <DocumentBody d={data.document} />;
    case "page":
      return (
        <div className="space-y-2.5">
          <p className="line-clamp-2 text-[12.5px] leading-relaxed text-mist">{firstSentence(data.page.shows)}</p>
          {data.page.suggested.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {data.page.suggested.slice(0, 3).map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={busy}
                  onClick={() => onSend(q)}
                  className="ask-pill focusable cursor-pointer rounded-full px-2.5 py-1 text-left text-[11.5px] font-medium disabled:cursor-not-allowed disabled:opacity-45 max-sm:min-h-8"
                >
                  {q}
                </button>
              ))}
            </div>
          )}
        </div>
      );
  }
}

/* ═══════════════════ one card per kind ═══════════════════ */

function RunBody({ r, open }: { r: RunCard; open: (href: string, label?: string) => void }) {
  const words_ = RUN_WORDS[r.state]?.label ?? (r.state ? cap(words(r.state)) : "No state recorded");
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip t={RUN_TONE[r.state] ?? "slate"}>{words_}</Chip>
        {r.refusals > 0 && <Chip t="red">{n(r.refusals)} refused</Chip>}
        {r.gate && <Chip t="amber">Waiting on a person</Chip>}
      </div>
      {r.gate && (
        <Note label={`Gate at ${r.gate.node || "a step"}`} t="amber">
          <span className="line-clamp-3">{r.gate.asks || `A ${words(r.gate.kind)} is waiting.`}</span>
          {(r.gate.approvers.length > 0 || r.gate.timeoutS !== null) && (
            <span className="mt-1 block text-[11.5px] text-dim">
              {r.gate.approvers.length > 0 && <>Approvers: {r.gate.approvers.join(", ")}</>}
              {r.gate.approvers.length > 0 && r.gate.timeoutS !== null && " · "}
              {r.gate.timeoutS !== null && <>times out after {took(r.gate.timeoutS * 1000)}</>}
            </span>
          )}
        </Note>
      )}
      <Facts>
        <Fact label="Workflow">
          {r.workflow ? (
            <Inner onOpen={() => open(`/runs?agent=${encodeURIComponent(r.workflow)}`, r.workflow)}>
              <Id id={r.workflow} />
            </Inner>
          ) : null}
        </Fact>
        <Fact label="Took">{took(r.durationMs) ?? (r.state === "running" || r.state === "suspended" ? <None>not yet</None> : null)}</Fact>
        <Fact label="Model calls">{n(r.modelCalls)}</Fact>
        <Fact label="Tool calls">{n(r.toolCalls)}</Fact>
        <Fact label="Refusals">{n(r.refusals)}</Fact>
        <Fact label="Files produced">{n(r.artifacts)}</Fact>
        {r.digest && (
          <Fact label="Spec digest" mono>
            {r.digest}
          </Fact>
        )}
        {r.recordId && r.recordId !== r.id && (
          <Fact label="Runtime id" mono>
            {r.recordId}
          </Fact>
        )}
      </Facts>
      {r.error ? (
        <Note label={r.state === "killed" ? "Why it was stopped" : "Error"} t="red">
          <span className="line-clamp-4 font-mono text-[11.5px] break-words">{r.error}</span>
        </Note>
      ) : (
        r.firstRefusal && (
          <Note label={`First refusal${r.firstRefusal.node ? ` at ${r.firstRefusal.node}` : ""}`} t="red">
            <span className="font-medium">{r.firstRefusal.title}</span>
            {r.firstRefusal.detail && <span className="mt-0.5 line-clamp-2 block text-[11.5px] text-dim">{r.firstRefusal.detail}</span>}
          </Note>
        )
      )}
      {r.result.length > 0 && <ResultBox rows={r.result} />}
    </>
  );
}

/** A run's result fields, capped and scrolling within themselves, the foot fading while more is below. */
function ResultBox({ rows }: { rows: [string, string][] }) {
  const box = useRef<HTMLDListElement>(null);
  const [fade, setFade] = useState(false);
  const measure = useCallback(() => {
    const el = box.current;
    if (el) setFade(el.scrollHeight > el.clientHeight + 1 && el.scrollTop + el.clientHeight < el.scrollHeight - 2);
  }, []);
  useEffect(measure, [measure, rows]);
  return (
    <div>
      <Sub>Result</Sub>
      <dl
        ref={box}
        onScroll={measure}
        className={`mt-1 grid max-h-[8.5rem] grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 overflow-y-auto overscroll-contain rounded-md border px-2.5 py-2 text-[11.5px] leading-[1.45] ${fade ? "ask-fade" : ""}`}
        style={{ background: "var(--ask-surface-2, var(--t-canvas))", borderColor: "var(--ask-line, var(--t-line))" }}
      >
        {rows.map(([k, v]) => (
          <Fragment key={k}>
            <dt className="text-dim">{k}</dt>
            <dd className="min-w-0 break-words text-fg [overflow-wrap:anywhere]">{v}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}

function WorkflowBody({ w, open }: { w: WorkflowCard; open: (href: string, label?: string) => void }) {
  return (
    <>
      {w.description && <p className="line-clamp-3 text-[12.5px] leading-relaxed text-mist">{w.description}</p>}
      <Facts>
        <Fact label="Owner">{w.owner || null}</Fact>
        <Fact label="Steps">{n(w.steps.length)}</Fact>
        <Fact label="Tools">{w.tools === null ? null : n(w.tools)}</Fact>
        <Fact label="Gates">{w.gates === null ? null : n(w.gates)}</Fact>
        {w.trigger && <Fact label="Trigger">{words(w.trigger)}</Fact>}
      </Facts>
      {w.steps.length > 0 && (
        <div>
          <Sub>Steps</Sub>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {w.steps.slice(0, 14).map((s) => (
              <Chip key={s.id} t={HARNESS_TONE[s.harness] ?? "slate"} title={s.harness ? `${s.label}: ${s.harness}` : s.label}>
                {s.label}
              </Chip>
            ))}
            {w.steps.length > 14 && <PlainChip>+{w.steps.length - 14} more</PlainChip>}
          </div>
        </div>
      )}
      {w.runs && w.runs.length > 0 && (
        <div>
          <Sub>Recent runs</Sub>
          <ul className="mt-1 flex flex-col gap-1">
            {w.runs.map((r) => (
              <li key={r.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                <Chip t={RUN_TONE[r.state] ?? "slate"}>{RUN_WORDS[r.state]?.label ?? cap(words(r.state))}</Chip>
                <Inner onOpen={() => open(`/runs?id=${encodeURIComponent(r.id)}`, r.id)}>
                  <Id id={r.id} />
                </Inner>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function ControlBody({ c, open }: { c: ControlCard; open: (href: string, label?: string) => void }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <PlainChip>{c.family}</PlainChip>
        {c.journal && c.journal !== "—" && <PlainChip mono>{c.journal}</PlainChip>}
        {c.firings !== null && <Chip t={c.firings > 0 ? "magenta" : "slate"}>{c.firings === 0 ? "No firings on record" : `${n(c.firings)} firing${c.firings === 1 ? "" : "s"}`}</Chip>}
      </div>
      <p className="line-clamp-3 text-[12.5px] leading-relaxed text-fg" title={c.statement}>
        {c.statement}
      </p>
      <Facts>
        <Fact label="How it is met" wide>
          <span className="line-clamp-3 text-mist">{c.implementation}</span>
        </Fact>
        {c.firings === null && (
          <Fact label="Firings" wide>
            <None>{c.firingsUnread || "not read"}</None>
          </Fact>
        )}
        {c.byAgent.length > 0 && (
          <Fact label="Where it fired" wide>
            {c.byAgent.slice(0, 4).map(([a, k], i) => (
              <Fragment key={a}>
                {i > 0 && <span className="text-faint"> · </span>}
                <Inner onOpen={() => open(`/runs?agent=${encodeURIComponent(a)}`, a)}>{a}</Inner>
                <span className="tnum text-dim"> {n(k)}</span>
              </Fragment>
            ))}
          </Fact>
        )}
      </Facts>
      {c.recent.length > 0 && (
        <div>
          <Sub>Latest firings</Sub>
          <ul className="mt-1 flex flex-col gap-1.5">
            {c.recent.map((e, i) => (
              <li key={`${e.run}-${i}`} className="min-w-0 text-[12px] leading-snug">
                <span className="text-fg">{e.title}</span>
                <span className="block">
                  <Inner onOpen={() => open(`/runs?id=${encodeURIComponent(e.run)}`, e.run)}>
                    <Id id={e.run} />
                  </Inner>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {c.references.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {c.references.map((r) => (
            <PlainChip key={`${r.std}-${r.ref}`}>
              <span title={r.name}>
                {r.std} {r.ref}
              </span>
            </PlainChip>
          ))}
        </div>
      )}
    </>
  );
}

function DocumentBody({ d }: { d: DocumentCard }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        {d.status && <Chip t={DOC_TONE[d.status] ?? "slate"}>{cap(words(d.status))}</Chip>}
        {d.licence && <PlainChip>{cap(words(d.licence))} licence</PlainChip>}
      </div>
      <Facts>
        <Fact label="Source">{d.source || null}</Fact>
        <Fact label="Publisher">{d.publisher || null}</Fact>
        <Fact label="Passages">{d.chunks === null ? null : n(d.chunks)}</Fact>
        <Fact label="Sections">{n(d.sections)}</Fact>
        <Fact label="Size">{size(d.bytes)}</Fact>
        <Fact label="Fetched">{when(d.fetchedAt)}</Fact>
        {d.decidedBy && <Fact label="Decided by">{d.decidedBy}</Fact>}
        {d.host && (
          <Fact label="From" mono>
            {d.host}
          </Fact>
        )}
      </Facts>
    </>
  );
}

/* ═══════════════════ icons ═══════════════════ */

const ICON: CSSProperties = { width: 16, height: 16 };

function IconShield() {
  return (
    <svg viewBox="0 0 16 16" fill="none" style={ICON} aria-hidden>
      <path d="M8 1.8 13 3.6v4.1c0 3-2.1 5.3-5 6.5-2.9-1.2-5-3.5-5-6.5V3.6z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="m5.8 8 1.6 1.6 2.9-3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function IconPlay() {
  return (
    <svg viewBox="0 0 16 16" fill="none" style={ICON} aria-hidden>
      <circle cx="8" cy="8" r="6.2" stroke="currentColor" strokeWidth="1.6" />
      <path d="M6.6 5.4v5.2L10.8 8z" fill="currentColor" />
    </svg>
  );
}
function IconFlow() {
  return (
    <svg viewBox="0 0 16 16" fill="none" style={ICON} aria-hidden>
      <rect x="1.8" y="2.2" width="4.4" height="3.6" rx="1" stroke="currentColor" strokeWidth="1.5" />
      <rect x="9.8" y="10.2" width="4.4" height="3.6" rx="1" stroke="currentColor" strokeWidth="1.5" />
      <path d="M4 5.8v2.7c0 1 .8 1.7 1.7 1.7h4.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
function IconDoc() {
  return (
    <svg viewBox="0 0 16 16" fill="none" style={ICON} aria-hidden>
      <path d="M3 2.5h4.2c.5 0 .8.4.8.8v10.2c0-.6-.5-1-1-1H3zM13 2.5H8.8c-.5 0-.8.4-.8.8v10.2c0-.6.5-1 1-1h4z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
function IconPage() {
  return (
    <svg viewBox="0 0 16 16" fill="none" style={ICON} aria-hidden>
      <path d="M4 1.8h5.2L12.5 5v9.2H4z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M6.3 8.5h4M6.3 11h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
