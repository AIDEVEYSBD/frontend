"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

/**
 * The chart block of an answer (components/answer-blocks.tsx): one or two
 * series over shared points, as 2px lines over a tinted area on a hairline
 * grid. The categorical slots are app/globals.css's assistant block
 * (--ask-cat-1..6: blue, magenta, olive, violet, teal, amber), validated as an
 * ordered set in both themes; red is never a slot, so red always means
 * something.
 */

export const ANSWER_SLOTS = ["var(--ask-cat-1)", "var(--ask-cat-2)", "var(--ask-cat-3)", "var(--ask-cat-4)", "var(--ask-cat-5)", "var(--ask-cat-6)"];


/** Round tick steps: 1, 2, 2.5 or 5 times a power of ten. */
function niceStep(raw: number): number {
  if (!(raw > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

/**
 * The chart block of an answer: one or two series over shared points, as 2px lines over a tinted area on a
 * hairline grid, in the answers' first two categorical slots. A null is a gap in the line, never a zero. Hover,
 * or focus and the arrow keys, show every series' value at a point; two series carry a legend; a single series
 * labels its last value. `fmt` writes a value as the block's format does (components/answer-blocks.tsx).
 */
export function BlockChart({
  x,
  series,
  fmt,
  tick = fmt,
  height = 180,
  colours: given,
}: {
  x: string[];
  series: { label: string; values: (number | null)[] }[];
  fmt: (v: number) => string;
  tick?: (v: number) => string;
  height?: number;
  /** Each series' colour, when the caller knows what it means (a failure is red); else the slots in order. */
  colours?: string[];
}) {
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, "");
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(Math.round(el.getBoundingClientRect().width));
    const seen = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  const known = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const n = x.length;
  const colours = series.map((_, k) => given?.[k] ?? ANSWER_SLOTS[k % ANSWER_SLOTS.length]);

  let body: React.ReactNode = null;
  if (!known.length) {
    body = <p className="py-6 text-center text-[11px] text-faint">No point has a value in the record.</p>;
  } else if (width > 0) {
    const lo0 = Math.min(0, ...known);
    const hi0 = Math.max(0, ...known);
    const step = niceStep((hi0 - lo0) / 4 || 1);
    const lo = Math.floor(lo0 / step) * step;
    const hi = Math.max(lo + step, Math.ceil(hi0 / step) * step);
    const ticks: number[] = [];
    for (let v = lo; v <= hi + step / 1000; v += step) ticks.push(Number(v.toPrecision(12)));
    const padL = Math.max(28, Math.max(...ticks.map((t) => tick(t).length)) * 6 + 10);
    const padR = series.length === 1 ? 14 : 10;
    const padT = series.length === 1 ? 18 : 8;
    const padB = 22;
    const plotW = Math.max(40, width - padL - padR);
    const plotH = height - padT - padB;
    const px = (i: number) => padL + (n === 1 ? plotW / 2 : (i * plotW) / (n - 1));
    const py = (v: number) => padT + plotH * (1 - (v - lo) / (hi - lo));
    const base = py(Math.max(lo, Math.min(0, hi)));
    const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 70))));
    const short = (l: string) => l.replace(/^week of /i, "");

    // Each series as runs of points with a value: a null breaks the line.
    const runs = series.map((s) => {
      const out: { i: number; v: number }[][] = [];
      let cur: { i: number; v: number }[] = [];
      s.values.forEach((v, i) => {
        if (v === null) {
          if (cur.length) out.push(cur);
          cur = [];
        } else cur.push({ i, v });
      });
      if (cur.length) out.push(cur);
      return out;
    });
    const line = (r: { i: number; v: number }[]) => r.map((p, k) => `${k ? "L" : "M"}${px(p.i).toFixed(1)},${py(p.v).toFixed(1)}`).join("");
    const area = (r: { i: number; v: number }[]) => `${line(r)}L${px(r[r.length - 1].i).toFixed(1)},${base.toFixed(1)}L${px(r[0].i).toFixed(1)},${base.toFixed(1)}Z`;

    const pick = (e: PointerEvent<SVGSVGElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      const i = n === 1 ? 0 : Math.round(((e.clientX - r.left - padL) / plotW) * (n - 1));
      setAt(Math.max(0, Math.min(n - 1, i)));
    };
    const last = series.length === 1 ? runs[0].at(-1)?.at(-1) : undefined;

    body = (
      <>
        <svg width={width} height={height} role="img" aria-label={`${series.map((s) => s.label).join(" and ")} over ${n} points, from ${x[0]} to ${x[n - 1]}`} onPointerMove={pick} onPointerLeave={() => setAt(null)} className="block touch-none select-none">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={padL + plotW} y1={py(t)} y2={py(t)} stroke="var(--ask-line)" strokeWidth={1} shapeRendering="crispEdges" />
              <text x={padL - 6} y={py(t)} dy="0.32em" textAnchor="end" className="tnum fill-[var(--t-fg-3)] text-[9.5px]">
                {tick(t)}
              </text>
            </g>
          ))}
          <line x1={padL} x2={padL + plotW} y1={base} y2={base} stroke="var(--ask-line-strong)" strokeWidth={1} shapeRendering="crispEdges" />
          {x.map((l, i) =>
            i % every === 0 ? (
              <text key={i} x={px(i)} y={height - 6} textAnchor={n > 1 && i === 0 ? "start" : n > 1 && i === n - 1 ? "end" : "middle"} className="fill-[var(--t-fg-3)] text-[9.5px]">
                {short(l)}
              </text>
            ) : null,
          )}
          {/* Only the first series is filled, from its colour at the line to nothing at the base: two fills would mix. */}
          <defs>
            <linearGradient id={`fill${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={colours[0]} stopOpacity={0.28} />
              <stop offset="1" stopColor={colours[0]} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          {runs.map((rs, k) => (
            <g key={k}>
              {k === 0 &&
                rs.filter((r) => r.length > 1).map((r, j) => <path key={`a${j}`} d={area(r)} fill={`url(#fill${uid})`} />)}
              {rs.filter((r) => r.length > 1).map((r, j) => (
                <path key={`l${j}`} d={line(r)} fill="none" stroke={colours[k]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              ))}
              {/* A point with no neighbour that has a value has no line: it is drawn as a dot. */}
              {rs.filter((r) => r.length === 1).map((r, j) => (
                <circle key={`d${j}`} cx={px(r[0].i)} cy={py(r[0].v)} r={3.5} fill={colours[k]} stroke="var(--ask-surface)" strokeWidth={2} />
              ))}
            </g>
          ))}
          {last && at === null && (
            <g>
              <circle cx={px(last.i)} cy={py(last.v)} r={4} fill={colours[0]} stroke="var(--ask-surface)" strokeWidth={2} />
              <text x={px(last.i)} y={py(last.v) - 9} textAnchor={last.i === n - 1 ? "end" : "middle"} className="tnum fill-[var(--t-fg-2)] text-[10px] font-semibold">
                {fmt(last.v)}
              </text>
            </g>
          )}
          {at !== null && (
            <g pointerEvents="none">
              <line x1={px(at)} x2={px(at)} y1={padT} y2={base} stroke="var(--ask-line-strong)" strokeWidth={1} />
              {series.map((s, k) => {
                const v = s.values[at];
                return v === null ? null : <circle key={k} cx={px(at)} cy={py(v)} r={4.5} fill={colours[k]} stroke="var(--ask-surface)" strokeWidth={2} />;
              })}
            </g>
          )}
        </svg>
        {at !== null && (
          <div
            role="status"
            className="ask-tip pointer-events-none absolute top-1 z-10 min-w-[8.5rem] rounded-md px-2.5 py-1.5 text-[11px] leading-[1.5]"
            style={{ left: Math.min(Math.max(px(at), 70), width - 70), transform: "translateX(-50%)" }}
          >
            <span className="block font-semibold text-fg">{x[at]}</span>
            {series.map((s, k) => (
              <span key={k} className="flex items-center gap-1.5 text-dim">
                <span className="h-0.5 w-2.5 shrink-0 rounded-full" style={{ background: colours[k] }} />
                <span className="min-w-0 flex-1 truncate">{s.label}</span>
                <span className={`tnum font-semibold ${s.values[at] === null ? "font-normal text-dim italic" : "text-fg"}`}>{s.values[at] === null ? "none" : fmt(s.values[at] as number)}</span>
              </span>
            ))}
          </div>
        )}
      </>
    );
  }

  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      setAt((a) => Math.max(0, Math.min(n - 1, (a ?? (e.key === "ArrowRight" ? -1 : n)) + (e.key === "ArrowRight" ? 1 : -1))));
    } else if (e.key === "Home") setAt(0);
    else if (e.key === "End") setAt(n - 1);
    else if (e.key === "Escape") setAt(null);
  };

  return (
    <div className="flex flex-col gap-1.5">
      {/* Every series is named beside its colour, one series as much as two. */}
      <span className="flex flex-wrap gap-x-3.5 gap-y-1 text-[10.5px] text-dim">
        {series.map((s, k) => (
          <span key={k} className="flex items-center gap-1.5">
            <span className="h-[3px] w-3.5 shrink-0 rounded-full" style={{ background: colours[k] }} />
            {s.label}
          </span>
        ))}
      </span>
      <div ref={box} tabIndex={0} onKeyDown={key} onBlur={() => setAt(null)} className="focusable relative min-w-0" style={{ minHeight: height }}>
        {body}
      </div>
    </div>
  );
}
