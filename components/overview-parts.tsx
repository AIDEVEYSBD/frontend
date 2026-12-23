"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { hueFor } from "@/lib/hue";
import { stamp } from "@/lib/when";
import { AgentRef } from "./agent-ref";
import type { RunRow } from "@/lib/api/client";
import { BarSpark } from "./data";
import { CAT } from "./charts";
import { Button, RUN_STATE, Status } from "./ui";
import { DrillLink, DrillTable, useDrill, type DrillSize } from "./drill";
import { readInbox, type InboxRead } from "@/lib/api/approvals-ui";
import { kindLabel, type InboxItem } from "./inbox/model";
import { fmtCount, fmtMoney, fmtMs, plural, spendText, unpricedWords, useRuns, type EstateFigures, type RankRow, type RunCut } from "./overview-data";

/**
 * The Overview page's pieces: a card with a header, a body and a footer, the
 * switch between a ranking's two measures, a ranked list, a figure tile and
 * the failure chart's frame. Tiles and ranked rows open what they count in a
 * modal over the page (components/drill.tsx); the bodies of those modals are
 * here too, and only the run list reads anything of its own (the run ledger).
 */

/* ═══════════════════ drill-downs ═══════════════════ */

/** What a tile or a ranked row opens: the modal's title, one quiet line, its width and its body. */
export interface DrillSpec {
  title: ReactNode;
  subtitle?: ReactNode;
  size?: DrillSize;
  /** The modal's Go to page: the tile's or the row's href unless given; null for none. */
  goTo?: string | null;
  body: (close: () => void) => ReactNode;
}

/** A modal's facts, label and value, two columns. A value the record does not hold is "—". */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,8.5rem)_minmax(0,1fr)] gap-x-4 gap-y-2 px-4 py-4 text-[12px] leading-[1.5] sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
      {rows.map(([k, v]) => (
        <Fragment key={k}>
          <dt className="text-faint">{k}</dt>
          <dd className="min-w-0 break-words text-fg">{v === "" || v === null || v === undefined ? "—" : v}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** A labelled part of a modal's body, a table or facts under a small heading. */
export function DrillSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col border-t border-line first:border-t-0">
      <h3 className="px-4 pt-3 pb-1 text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">{title}</h3>
      {children}
    </section>
  );
}

const LINK = "focusable rounded-sm text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg";
const RUN_LINK = `${LINK} font-mono text-[11px]`;
/** How many runs a list draws at a time. */
const RUNS_SHOWN = 200;
/** The console's one date format (lib/when.ts); unknown is "—". */
const shortWhen = (iso: string | null | undefined) => stamp(iso) || "—";
/** The ledger's count of a run's calls on a model with no price set. */
const unpricedOf = (r: RunRow): number => {
  const v = (r as unknown as { unpriced?: unknown }).unpriced;
  return typeof v === "number" ? v : Array.isArray(v) ? v.length : 0;
};
/** A run's cost as the ledger has it: the priced calls' sum, with the calls that had no price said apart, never as $0. */
function runCost(r: RunRow): string {
  const unpriced = unpricedOf(r);
  if (!r.modelCalls) return "no model call";
  if (unpriced >= r.modelCalls || typeof r.cost !== "number") return "no price set";
  const priced = r.cost > 0 && r.cost < 0.01 ? `$${r.cost.toFixed(4)}` : fmtMoney(r.cost);
  return unpriced ? `${priced} + ${unpriced} unpriced` : priced;
}

/**
 * The runs behind a figure, read from the run ledger (`GET /api/runs`) under the figure's own cut: started in the
 * window, production's only, of the app and in the state it counts. Each run's id opens the run in a modal above.
 */
export function RunsDrill({ names = {}, none, ...cut }: RunCut & { names?: Record<string, string>; /** What the list says when it holds no run. */ none: string }) {
  const { runs: shown, total, error, next, busy, moreError, loadMore } = useRuns(cut, RUNS_SHOWN);
  if (error) return <ReadError>The run ledger could not be read: {error}</ReadError>;
  if (!shown) return <Nothing>Reading the run ledger.</Nothing>;
  return (
    <>
      <DrillTable<RunRow>
        columns={[
          {
            label: "Run",
            cell: (r) => (
              <DrillLink href={`/runs?id=${encodeURIComponent(r.id)}`} className={RUN_LINK}>
                <span title={r.id}>{r.id}</span>
              </DrillLink>
            ),
            className: "min-w-[11.5rem] max-w-[22rem] break-all lg:min-w-[15rem]",
          },
          { label: "Agent", cell: (r) => <span className="text-dim">{names[r.agent] ?? (r.agent || "—")}</span> },
          { label: "State", cell: (r) => <Status tone={RUN_STATE[r.state]?.tone ?? "neutral"}>{RUN_STATE[r.state]?.label ?? r.state}</Status> },
          { label: "Created", cell: (r) => <span className="whitespace-nowrap text-dim">{shortWhen(r.at)}</span> },
          { label: "Took", cell: (r) => (typeof r.ms === "number" && r.ms > 0 && r.finished ? fmtMs(r.ms) : "—"), right: true },
          { label: "Cost", cell: (r) => <span className="whitespace-nowrap">{runCost(r)}</span>, right: true },
        ]}
        rows={shown}
        keyOf={(r) => r.id}
        empty={none}
        stack
        stickyFirst
      />
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-2 text-[11px] text-faint">
        <span data-runs-shown>{next ? `Showing ${fmtCount(shown.length)} of ${fmtCount(total)}` : plural(shown.length, "run")}</span>
        {next && (
          <Button size="sm" variant="solid" tone="neutral" loading={busy} onClick={() => void loadMore()}>
            Load more
          </Button>
        )}
        {moreError && <span className="text-err" role="alert">The next runs could not be read: {moreError}</span>}
      </div>
    </>
  );
}

/**
 * Everything the approvals inbox holds, as the Approvals page lists it (`GET /api/inbox`, one read when the drill opens): run gates,
 * attachments, policy changes, tool servers and every other kind, so the list behind "Awaiting approval" is the inbox the figure
 * counts, not only the run gates. Each row carries `data-inbox-id` (browser journeys count them).
 */
export function InboxDrill({ none }: { /** What the list says when nothing waits. */ none: string }) {
  const [read, setRead] = useState<InboxRead | null>(null);
  useEffect(() => {
    let live = true;
    readInbox().then((r) => live && setRead(r));
    return () => {
      live = false;
    };
  }, []);
  if (!read) return <Nothing>Reading the approvals inbox.</Nothing>;
  if (read.failure) return <ReadError>The approvals inbox could not be read: {read.failure}</ReadError>;
  return (
    <DrillTable<InboxItem>
      columns={[
        { label: "Kind", cell: (i) => <span className="whitespace-nowrap text-dim" data-inbox-id={i.id}>{kindLabel(i.kind)}</span> },
        { label: "Waiting on", cell: (i) => <span className="break-words">{i.title}</span>, className: "min-w-[14rem]" },
        { label: "Asked by", cell: (i) => <span className="text-dim">{i.asked_by?.name || i.asked_by?.email || "—"}</span> },
        { label: "Asked", cell: (i) => <span className="whitespace-nowrap text-dim">{shortWhen(i.asked_at)}</span> },
      ]}
      rows={read.items}
      keyOf={(i) => `${i.kind}:${i.id}`}
      empty={none}
      stack
      stickyFirst
    />
  );
}

/** What the window's model calls were costed at: the totals, then by model and by agent, from the estate answer. */
export function SpendDrill({ f }: { f: EstateFigures }) {
  const s = f.spend;
  const models = [...f.rank.models].filter((m) => m.calls > 0).sort((a, b) => (b.cost_usd ?? -1) - (a.cost_usd ?? -1) || b.calls - a.calls);
  const agents = [...f.rank.agents].filter((a) => (a.cost_usd ?? 0) > 0 || a.unpriced_calls > 0).sort((a, b) => (b.cost_usd ?? -1) - (a.cost_usd ?? -1));
  const cost = (c: number | null, unpriced: number) => (c === null ? "no price set" : `${fmtMoney(c)}${unpriced ? ` + ${unpriced} unpriced` : ""}`);
  return (
    <>
      <Facts
        rows={[
          ["Spend", spendText(s)],
          ["Model calls", fmtCount(s.calls)],
          ["Priced calls", fmtCount(s.priced_calls)],
          ["Calls with no price set", s.unpriced_calls ? unpricedWords(s) : "none"],
          ["Tokens in", fmtCount(s.tokens_in)],
          ["Tokens out", fmtCount(s.tokens_out)],
        ]}
      />
      <DrillSection title="By model">
        <DrillTable
          columns={[
            { label: "Model", cell: (m) => <span className="font-mono text-[11px]">{m.model}</span> },
            { label: "Calls", cell: (m) => fmtCount(m.calls), right: true },
            { label: "Tokens", cell: (m) => fmtCount(m.tokens), right: true },
            { label: "Cost", cell: (m) => cost(m.cost_usd, m.unpriced_calls), right: true },
          ]}
          rows={models}
          keyOf={(m) => m.model}
          empty="No model was called in this window."
        />
      </DrillSection>
      <DrillSection title="By agent">
        <DrillTable
          columns={[
            {
              label: "Agent",
              cell: (a) => (
                <AgentRef id={a.id} className={LINK}>
                  {a.name}
                </AgentRef>
              ),
            },
            { label: "Runs", cell: (a) => fmtCount(a.runs), right: true },
            { label: "Cost", cell: (a) => cost(a.cost_usd, a.unpriced_calls), right: true },
          ]}
          rows={agents}
          keyOf={(a) => a.id}
          empty="No agent spent anything in this window."
        />
      </DrillSection>
      {s.calls > 0 && <p className="border-t border-line px-4 py-2 text-[11px] text-faint">{plural(s.calls, "model call")} in the window; a call with no price set is never counted as $0.</p>}
    </>
  );
}

/* ═══════════════════ card ═══════════════════ */

export function Card({
  title,
  hue,
  meta,
  action,
  footer,
  children,
}: {
  title: string;
  /** What the header's hue follows, when the title alone would not say. */
  hue?: string;
  meta?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-label={title}>
      {/* On a phone a long title, its count and its button wrap to a second line instead of pushing the button off the card or cutting the count; from 640px it is one line. */}
      <div data-hue={hueFor((hue ?? title).toLowerCase())} className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-line bg-raise/55 px-4 py-2 sm:h-11 sm:flex-nowrap sm:py-0">
        {/* From 640px the title keeps its width and the line beside it gives way (cut, the whole of it in a title), so the two never overlap. */}
        <h2 className="min-w-0 text-[12.5px] font-semibold break-words text-fg sm:shrink-0 sm:whitespace-nowrap">{title}</h2>
        {meta && (
          <span className="min-w-0 text-[11px] text-faint sm:truncate" title={typeof meta === "string" ? meta : undefined}>
            {meta}
          </span>
        )}
        {action && (
          <>
            <span className="grow" />
            {action}
          </>
        )}
      </div>
      <div className="flex min-h-0 grow flex-col">{children}</div>
      {footer && <div className="flex min-h-11 shrink-0 items-center gap-2 border-t border-line px-4 py-2">{footer}</div>}
    </section>
  );
}

/** What a card's body says when it has nothing to list: one plain line where the rows would be. */
export function Nothing({ children }: { children: ReactNode }) {
  return <p className="px-4 py-5 text-[12px] leading-[1.55] text-faint">{children}</p>;
}

/** A read that failed, said plainly in the card it belongs to. */
export function ReadError({ children, full }: { children: ReactNode; full?: string }) {
  return (
    <p role="alert" className="px-4 py-5 text-[12px] leading-[1.55] text-err" title={full || undefined}>
      {children}
    </p>
  );
}

/**
 * A platform error in one short clause, for a one-line error state: the reason after its "cannot be read:" lead-in,
 * before ", so …", with asides in brackets taken out and the HTTP status kept. `the findings cannot be read: no Google
 * Cloud project is set (GCP_PROJECT), so there is … (503 from GET /api/security/findings)` → `no Google Cloud project is
 * set (503)`. The full message belongs in a title.
 */
export function shortReason(message: string): string {
  const code = /\b([45]\d\d)\b/.exec(message)?.[1];
  let t = message.replace(/\s*\([^()]*\)/g, "").trim();
  t = t.replace(/^[^:]{0,90}\b(?:cannot|could not|can't|did not|was not|is not)\b[^:]*:\s*/i, "");
  t = (t.split(/,\s*so\s|;\s|(?<=[.!?])\s/)[0] ?? "").replace(/[\s.,;:]+$/, "");
  if (t.length > 90) t = `${t.slice(0, 87).replace(/\s+\S*$/, "")}…`;
  if (!t) t = "no reason given";
  return code && !t.includes(code) ? `${t} (${code})` : t;
}

/** A footer's caption: what the card counted. */
export function FootNote({ children }: { children: ReactNode }) {
  return (
    <span className="min-w-0 grow truncate text-[11px] text-faint" title={typeof children === "string" ? children : undefined}>
      {children}
    </span>
  );
}

/* ═══════════════════ measure switch ═══════════════════ */

export function MeasureSwitch<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { id: T; label: string }[]; label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-px rounded-sm border border-line bg-canvas p-px" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`focusable cursor-pointer rounded-[3px] px-2 py-0.5 text-[11px] font-medium transition-colors max-sm:min-h-8 max-sm:px-3 ${value === o.id ? "bg-ink text-on-ink" : "text-faint hover:text-fg"}`}
        >
          {o.label}
        </button>
      ))}
    </span>
  );
}

/* ═══════════════════ ranked list ═══════════════════ */

/**
 * Rank, name, a bar proportional to the leader, the figure. The rows share
 * one grid, so the figure column is as wide as its widest figure, every bar
 * starts on the same edge and sits on a track of the same length.
 */
export function RankList({
  rows,
  format,
  measure,
  drill,
}: {
  rows: RankRow[];
  format: (v: number) => string;
  /** What the figure counts, for a screen reader. */
  measure: string;
  /** What a row's name opens over the page. Left out (or null for a row), a row whose href names a record opens that record's card, and any other href is a link. */
  drill?: (row: RankRow) => DrillSpec | null;
}) {
  const lead = rows[0]?.value ?? 0;
  const modal = useDrill();
  return (
    // Below 1024px the bar is a fixed 4.5rem, so the name keeps the width; a name runs to two lines rather than being cut.
    <ol className="grid grid-cols-[auto_minmax(0,1fr)_4.5rem_auto] gap-x-3 px-4 py-1 lg:grid-cols-[auto_minmax(0,1.5fr)_minmax(0,1fr)_auto]">
      {modal.element}
      {rows.map((r, i) => {
        const spec = drill?.(r) ?? null;
        // At least 36px tall (a touch target on a phone); the name inside runs to two lines rather than being cut.
        const face = `focusable flex min-h-9 items-center self-stretch rounded-sm py-1 text-left leading-snug break-words text-mist hover:text-fg hover:underline ${r.code ? "font-mono text-[11px]" : "text-[12px]"}`;
        const name = (
          <span className="line-clamp-2 min-w-0" title={r.label}>
            {r.label}
          </span>
        );
        return (
        <li key={r.key} className="col-span-4 grid min-h-9 grid-cols-subgrid items-center border-b border-line last:border-0">
          <span className="tnum w-3 font-mono text-[10.5px] text-faint">{i + 1}</span>
          {r.href && spec ? (
            <DrillLink href={r.href} className={face} title={spec.title} subtitle={spec.subtitle} size={spec.size ?? "md"} goTo={spec.goTo} modal={spec.body}>
              {name}
            </DrillLink>
          ) : r.href ? (
            <DrillLink href={r.href} className={face}>
              {name}
            </DrillLink>
          ) : spec ? (
            <button
              type="button"
              className={`${face} cursor-pointer`}
              onClick={() => modal.open(spec.body, { title: spec.title, subtitle: spec.subtitle, size: spec.size ?? "md", href: spec.goTo ?? undefined })}
            >
              {name}
            </button>
          ) : (
            <span title={r.label} className={`line-clamp-2 py-1.5 leading-snug break-words text-mist ${r.code ? "font-mono text-[11px]" : "text-[12px]"}`}>
              {r.label}
            </span>
          )}
          <span className="block h-1.5 overflow-hidden rounded-[2px] bg-raise" aria-hidden>
            <span className="block h-full min-w-[2px] rounded-[2px]" style={{ width: `${lead > 0 ? (r.value / lead) * 100 : 0}%`, background: CAT[1] }} />
          </span>
          <span className="tnum min-w-7 text-right font-mono text-[11px] text-dim" aria-label={`${format(r.value)} ${measure}`}>
            {format(r.value)}
          </span>
        </li>
        );
      })}
    </ol>
  );
}

/* ═══════════════════ figure tile ═══════════════════ */

/**
 * One figure of the band. A plain click opens what it counts in a modal over the page (`drill`), with Go
 * to page to `href`; an href that names a record (the approvals) opens that record's card when no `drill`
 * is given. The tile stays a link to `href`, so a middle or Cmd click opens the page in a new tab.
 */
export function FigureTile({
  label,
  chip,
  value,
  off = false,
  sub,
  href,
  tone,
  drill,
}: {
  label: string;
  /** The window the figure is cut over; none for a figure that is about now. */
  chip?: string;
  /** The figure, or null while it is being read (or could not be). */
  value: string | null;
  /** A read that failed or is not built: the tile says so in place of a figure ("Not read" unless a word is given, such as "Not built"). */
  off?: boolean | string;
  sub: string;
  href: string;
  /** A tone on the figure, only when the state warrants it. */
  tone?: "run" | "warn" | "err";
  /** What the tile opens over the page; left out, a record href opens its card and any other href is a link. */
  drill?: DrillSpec | null;
}) {
  const face = "focusable -mr-px -mb-px flex min-w-0 flex-col gap-1.5 border-r border-b border-line px-4 py-3 text-left hover:bg-raise/50";
  const inner = (
    <>
      <span className="flex items-center gap-1.5">
        <span className="truncate text-[11px] text-faint" title={label}>
          {label}
        </span>
        {chip && <span className="rounded-[3px] border border-line bg-canvas px-1 font-mono text-[9px] leading-[14px] text-dim">{chip}</span>}
      </span>
      {off && value === null ? (
        <span className="flex h-[22px] items-center text-[12px] text-faint">{typeof off === "string" ? off : "Not read"}</span>
      ) : (
        <span className="tnum text-[22px] leading-none font-semibold tracking-[-0.02em]" style={tone && value !== null ? { color: `var(--color-${tone})` } : undefined}>
          {value ?? "—"}
        </span>
      )}
      <span className="truncate text-[10.5px] text-ghost" title={off && value === null ? undefined : sub}>
        {off && value === null ? "\u00a0" : sub}
      </span>
    </>
  );
  return drill ? (
    <DrillLink href={href} className={face} title={drill.title} subtitle={drill.subtitle} size={drill.size ?? "lg"} goTo={drill.goTo} modal={drill.body}>
      {inner}
    </DrillLink>
  ) : (
    <DrillLink href={href} className={face}>
      {inner}
    </DrillLink>
  );
}

/**
 * The band of figure tiles. Tiles wrap two to a row on a phone, three on a mid-width window and five across
 * above that, and the tiles of a short last row grow to fill it, so no row ends on an empty cell.
 */
export function FigureBand({ children }: { children: ReactNode }) {
  return (
    <div className="@container">
      <div className="flex flex-wrap overflow-hidden rounded-lg border border-line bg-surface elev-1 [&>*]:grow [&>*]:basis-1/2 @min-[460px]:[&>*]:basis-1/3 @min-[760px]:[&>*]:basis-1/5">{children}</div>
    </div>
  );
}

/** A figure inside a card (p50, p95, failed runs). */
export function CardFigure({ label, value, tone }: { label: string; value: string; tone?: "err" }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-[11px] text-faint">{label}</span>
      <span className="tnum text-[22px] leading-none font-semibold tracking-[-0.02em]" style={tone ? { color: `var(--color-${tone})` } : undefined}>
        {value}
      </span>
    </div>
  );
}

/* ═══════════════════ failure chart ═══════════════════ */

/** The column chart at the width of its card: `BarSpark` draws to a pixel width, so the frame is measured. */
export function TrendBars({ points, from, to }: { points: number[]; from: string; to: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    measure.observe(el);
    return () => measure.disconnect();
  }, []);
  const peak = Math.max(...points);
  return (
    <div className="flex flex-col gap-1.5">
      <div ref={frame} className="h-12 border-b border-line-strong" role="img" aria-label={`Failed runs per bucket, oldest first: ${points.join(", ")}`}>
        {width > 0 && peak > 0 && <BarSpark points={points} width={width} height={48} tone="err" />}
      </div>
      <div className="flex justify-between font-mono text-[9.5px] text-faint">
        <span>{from}</span>
        <span>{to}</span>
      </div>
    </div>
  );
}
