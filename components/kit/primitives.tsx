"use client";

import { forwardRef } from "react";
import type { CSSProperties, ReactNode } from "react";
import { UNKNOWN } from "./format";
import { AFMark } from "@/components/brand";
import { PartBoundary } from "@/components/block-boundary";

export const MONO = "var(--ar-mono)";

/** The product's mark (components/brand.tsx) on the brand tile. */
export function Mark({ size = 26 }: { size?: 26 | 44 }) {
  const big = size === 44;
  return (
    <span aria-hidden="true" style={{
      display: "grid", placeItems: "center", width: size, height: size, flexShrink: 0,
      background: "var(--brand)", color: "var(--brand-ink)", borderRadius: big ? 4 : 3,
    }}><AFMark size={big ? 26 : 16} /></span>
  );
}

export function Kicker({ children, small = false, style, as: Tag = "div", id }: {
  children: ReactNode; small?: boolean; style?: CSSProperties; as?: "div" | "span" | "dt" | "h2" | "h3"; id?: string;
}) {
  return (
    <Tag id={id} style={{
      margin: 0, fontSize: small ? 10.5 : 11, fontWeight: 500, color: "var(--ar-text3)",
      letterSpacing: ".04em", textTransform: "uppercase", ...style,
    }}>{children}</Tag>
  );
}

export function CardTitle({ title, sub, right, style, id }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; style?: CSSProperties; id?: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap", ...style }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, minWidth: 0 }}>
        <span id={id} style={{ fontSize: 15, fontWeight: 600 }}>{title}</span>
        {sub != null && <span style={{ fontSize: 11, color: "var(--ar-text3)" }}>{sub}</span>}
      </div>
      {right}
    </div>
  );
}

export type DotTone = "ok" | "run" | "warn" | "err" | "idle" | "muted" | "neutral" | "accent";
const DOT: Record<DotTone, string> = {
  ok: "var(--ar-ok)", run: "var(--ar-accent)", warn: "var(--ar-accent)", err: "var(--ar-err)",
  idle: "var(--ar-line)", muted: "var(--ar-muted)", neutral: "var(--ar-text3)", accent: "var(--ar-accent)",
};

export function Dot({ tone, size = 6, pulse = false, style, hollow = false }: {
  tone: DotTone; size?: number; pulse?: boolean; style?: CSSProperties; hollow?: boolean;
}) {
  return (
    <span aria-hidden="true" className={pulse ? "ar-pulse" : undefined} style={{
      display: "block", width: size, height: size, borderRadius: size / 2 + 0.5, flexShrink: 0,
      background: hollow ? "transparent" : DOT[tone], border: hollow ? "1px solid var(--ar-line-strong)" : undefined, ...style,
    }} />
  );
}

export type ChipTone = "ok" | "err" | "warn" | "neutral";
export type Sev = "critical" | "high" | "medium" | "low" | "info";
export const SEVS: Sev[] = ["critical", "high", "medium", "low"];
export const SEV_FG: Record<Sev | "unrated", string> = {
  critical: "var(--ar-err)", high: "var(--ar-high)", medium: "var(--ar-medium)", low: "var(--ar-low)",
  info: "var(--ar-info)", unrated: "var(--ar-text3)",
};
export const SEV_RGB: Record<Exclude<Sev, "info">, string> = {
  critical: "var(--ar-critical-rgb)", high: "var(--ar-high-rgb)", medium: "var(--ar-medium-rgb)", low: "var(--ar-low-rgb)",
};
export const SEV_TEXT: Record<Sev, string> = {
  critical: "Reachable without a login and gives an attacker control of data or sessions.",
  high: "Reachable by an ordinary user, or exposes another user's data or the server.",
  medium: "Real weakness with a narrower path or a lower-value target.",
  low: "Hygiene: worth fixing, unlikely to be the way in.",
  info: "Informational: worth knowing, not a weakness on its own.",
};

export function isSev(s: string | null | undefined): s is Sev {
  return s === "critical" || s === "high" || s === "medium" || s === "low" || s === "info";
}

export function Chip({ tone = "neutral", children, style, title, dot }: {
  tone?: ChipTone; children: ReactNode; style?: CSSProperties; title?: string; dot?: { tone: DotTone; pulse?: boolean };
}) {
  return (
    <span className="ar-chip" data-tone={tone === "neutral" ? undefined : tone} style={style} title={title}>
      {dot && <Dot tone={dot.tone} pulse={dot.pulse} />}
      {children}
    </span>
  );
}

export function SevChip({ sev, style }: { sev: string | null | undefined; style?: CSSProperties }) {
  const s = isSev(sev) ? sev : null;
  return (
    <span className="ar-chip" data-sev="" data-tone={s ?? "unrated"} style={style}>
      {s ?? "unrated"}
    </span>
  );
}

export function SevDot({ sev, size = 8 }: { sev: string | null | undefined; size?: number }) {
  return <span aria-hidden="true" style={{ display: "block", width: size, height: size, borderRadius: size / 2, background: SEV_FG[isSev(sev) ? sev : "unrated"], flexShrink: 0 }} />;
}

export type ButtonVariant = "primary" | "secondary" | "raised" | "outline" | "light" | "danger" | "danger-outline" | "ghost" | "quiet" | "disabled";

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  h?: 26 | 28 | 30 | 32 | 34 | 36;
  on?: boolean;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", h = 36, on, style, type = "button", children, ...rest }, ref,
) {
  const font = h <= 30 ? { fontSize: h <= 28 ? 11.5 : 12 } : null;
  return (
    <button ref={ref} type={type} className="ar-btn" data-v={variant} data-on={on === undefined ? undefined : String(on)}
      style={{ height: h, ...font, ...style }} {...rest}>
      {children}
    </button>
  );
});

export function ButtonLink({ href, variant = "primary", h = 32, style, children, onClick }: {
  href: string; variant?: ButtonVariant; h?: 32 | 34 | 36; style?: CSSProperties; children: ReactNode; onClick?: (e: React.MouseEvent) => void;
}) {
  return (
    <a href={href} onClick={onClick} className="ar-btn" data-v={variant}
      style={{ height: h, textDecoration: "none", ...(variant === "primary" ? { color: "var(--ar-accent-ink)" } : {}), ...style }}>
      {children}
    </a>
  );
}

export function CloseButton({ onClick, label = "Close", style }: { onClick: () => void; label?: string; style?: CSSProperties }) {
  return <button type="button" className="ar-x" aria-label={label} onClick={onClick} style={style}>×</button>;
}

export type SegOption<T extends string> = { value: T; label: ReactNode; title?: string; disabled?: boolean; ariaLabel?: string };

export function Segmented<T extends string>({ label, options, value, onChange, size = "home", bg, style, labelHidden = true, className }: {
  label: string; options: SegOption<T>[]; value: T; onChange: (v: T) => void;
  size?: "home" | "filter" | "filter-sm"; bg?: "surface" | "raised"; style?: CSSProperties; labelHidden?: boolean; className?: string;
}) {
  return (
    <div role="group" aria-label={labelHidden ? label : undefined} className={className ? `ar-seg ${className}` : "ar-seg"} data-size={size}
      data-bg={bg === "raised" ? "raised" : undefined} style={style}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} title={o.title} aria-label={o.ariaLabel}
          disabled={o.disabled} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SearchField({ value, onChange, placeholder, label, style }: {
  value: string; onChange: (v: string) => void; placeholder: string; label?: string; style?: CSSProperties;
}) {
  return (
    <label className="ar-search" style={style}>
      <span aria-hidden="true" style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", width: 11, height: 11, border: "1.5px solid var(--ar-text3)", borderRadius: "50%" }} />
      <span aria-hidden="true" style={{ position: "absolute", left: 20, top: "calc(50% + 4px)", width: 5, height: 1.5, background: "var(--ar-text3)", transform: "rotate(45deg)" }} />
      <span className="ar-sr">{label ?? placeholder}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} spellCheck={false} />
    </label>
  );
}

export const TextField = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { h?: 32 | 34 | 36 }>(
  function TextField({ h = 36, style, className, ...rest }, ref) {
    return <input ref={ref} spellCheck={false} className={`ar-input ${className ?? ""}`} style={{ height: h, ...style }} {...rest} />;
  },
);

export function RadioDot({ on }: { on: boolean }) {
  return (
    <span aria-hidden="true" style={{
      display: "block", width: 14, height: 14, borderRadius: 7, flexShrink: 0,
      border: `1.5px solid ${on ? "var(--ar-accent)" : "var(--ar-line-strong)"}`,
      background: on ? "radial-gradient(circle,var(--ar-accent) 40%,transparent 44%)" : "transparent",
    }} />
  );
}

export function Badge({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span title={title} style={{ fontSize: 10, fontWeight: 600, color: "var(--ar-accent-ink)", background: "var(--ar-accent)", borderRadius: 3, padding: "1px 6px", whiteSpace: "nowrap" }}>
      {children}
    </span>
  );
}

export function ChoiceRow({ on, disabled = false, tabbable, onPick, title, badge, sub, value, note, dataKey }: {
  on: boolean; disabled?: boolean; tabbable: boolean; onPick: () => void;
  title: ReactNode; badge?: ReactNode; sub: ReactNode; value: ReactNode; note?: ReactNode; dataKey: string;
}) {
  return (
    <button type="button" role="radio" aria-checked={on} aria-disabled={disabled || undefined} tabIndex={tabbable ? 0 : -1}
      data-key={dataKey} onClick={() => { if (!disabled) onPick(); }} className={disabled ? undefined : "ar-radio-row"} style={{
        display: "grid", gridTemplateColumns: "auto minmax(0,1fr) auto", gap: "0 12px", alignItems: "center", width: "100%",
        padding: "9px 12px", textAlign: "left", borderBottom: "1px solid var(--ar-raised)", background: on ? "var(--ar-selected)" : undefined,
        opacity: disabled ? 0.6 : 1, cursor: disabled ? "default" : "pointer",
      }}>
      <RadioDot on={on} />
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <span style={{ fontFamily: MONO, fontSize: 12, color: "var(--ar-text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</span>
          {badge}
        </span>
        <span style={{ display: "block", fontSize: 11, color: "var(--ar-text3)", marginTop: 2 }}>{sub}</span>
      </span>
      <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>
        <span style={{ display: "block", fontSize: 14, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{value}</span>
        {note ? <span style={{ display: "block", fontSize: 11, color: "var(--ar-text3)" }}>{note}</span> : null}
      </span>
    </button>
  );
}

export function onChoiceKeys(e: React.KeyboardEvent<HTMLElement>, keys: { key: string; available: boolean }[], chosen: string | null, pick: (key: string) => void) {
  if (!["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"].includes(e.key)) return;
  const open = keys.filter((k) => k.available);
  if (!open.length) return;
  e.preventDefault();
  const focused = e.target instanceof HTMLElement ? e.target.closest("[data-key]")?.getAttribute("data-key") ?? null : null;
  const at = focused ?? chosen;
  const i = open.findIndex((k) => k.key === at);
  const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1;
  const next = open[i < 0 ? (step > 0 ? 0 : open.length - 1) : (i + step + open.length) % open.length];
  pick(next.key);
  (e.currentTarget.querySelector(`[data-key="${CSS.escape(next.key)}"]`) as HTMLElement | null)?.focus();
}

export function SelectBox({ checked, onToggle, label, style, className }: { checked: boolean; onToggle: () => void; label: string; style?: CSSProperties; className?: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} onClick={onToggle} className={className} style={{
      display: "grid", placeItems: "center", width: 16, height: 16, borderRadius: 4, flexShrink: 0, fontSize: 10, fontWeight: 700,
      lineHeight: 1, color: "var(--ar-accent-ink)", background: checked ? "var(--ar-accent)" : "transparent",
      border: `1px solid ${checked ? "var(--ar-accent)" : "var(--ar-line-strong)"}`, textAlign: "center", ...style,
    }}>{checked ? <Icon name="check" size={11} /> : null}</button>
  );
}

export function Switch({ on, onToggle, label, disabled }: { on: boolean; onToggle: () => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onToggle} style={{
      position: "relative", width: 32, height: 18, borderRadius: 9, background: on ? "var(--ar-accent)" : "var(--ar-line-strong)",
      transition: "background 150ms", flexShrink: 0,
    }}>
      <span aria-hidden="true" style={{
        position: "absolute", top: 2, left: on ? 16 : 2, width: 14, height: 14, borderRadius: 7,
        background: on ? "var(--ar-accent-ink)" : "var(--ar-text3)", transition: "left 150ms",
      }} />
    </button>
  );
}

export function Card({ children, style, as: Tag = "div", id, ...rest }: {
  children: ReactNode; style?: CSSProperties; as?: "div" | "section" | "article" | "aside"; id?: string;
} & React.HTMLAttributes<HTMLElement>) {
  return <Tag id={id} className="ar-card" style={style} {...rest}><PartBoundary>{children}</PartBoundary></Tag>;
}

export function CardRow({ children, cols, gap, style, className, ...rest }: {
  children: ReactNode; cols?: string; gap?: number | string; style?: CSSProperties; className?: string;
} & React.HTMLAttributes<HTMLDivElement>) {
  return <div className={className ? `ar-card-row ${className}` : "ar-card-row"} style={{ gridTemplateColumns: cols, gap, ...style }} {...rest}>{children}</div>;
}

export function CardHead({ title, sub, right, style }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; style?: CSSProperties }) {
  return (
    <div style={{ padding: "14px 18px", borderBottom: "1px solid var(--ar-line)", display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap", ...style }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 600 }}>{title}</div>
        {sub != null && <div style={{ fontSize: 11.5, color: "var(--ar-text3)", marginTop: 2 }}>{sub}</div>}
      </div>
      {right}
    </div>
  );
}

export function Callout({ children, style, edge = true }: { children: ReactNode; style?: CSSProperties; edge?: boolean }) {
  return (
    <div style={{
      display: "flex", gap: 11, alignItems: "flex-start", padding: "10px 14px", background: "var(--ar-raised)",
      border: "1px solid var(--ar-line)", borderLeft: edge ? "3px solid var(--ar-accent)" : "1px solid var(--ar-line)", borderRadius: 6, ...style,
    }}>
      <div style={{ fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-text2)" }}>{children}</div>
    </div>
  );
}

export function Bone({ size, lineHeight, h, width = "100%", radius, delay = 0, inline = false, style }: {
  size?: number; lineHeight?: number | string; h?: number; width?: number | string; radius?: number;
  delay?: number;
  inline?: boolean; style?: CSSProperties;
}) {
  const bar: CSSProperties = { animationDelay: `${delay * 120}ms`, borderRadius: radius ?? (h ? 6 : 3), width: inline ? "100%" : width };
  if (h !== undefined) {
    return <span aria-hidden="true" data-bone="" className="ar-bone" style={{ display: "block", height: h, ...bar, ...style }} />;
  }
  return (
    <span aria-hidden="true" data-bone="" style={{ display: inline ? "inline-block" : "block", width: inline ? width : undefined, fontSize: size, lineHeight, ...style }}>
      <span className="ar-bone" style={{ display: "inline-block", height: "0.8em", verticalAlign: "middle", maxWidth: "100%", ...bar }} />
      {"\u200b"}
    </span>
  );
}

export function Well({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ padding: "12px 14px", background: "var(--ar-raised)", border: "1px solid var(--ar-line)", borderRadius: 8, ...style }}>{children}</div>;
}

export function StepLine({ state, children }: { state: "done" | "next"; children: ReactNode }) {
  const done = state === "done";
  return (
    <div style={{ display: "grid", gridTemplateColumns: "auto minmax(0,1fr)", gap: 10, alignItems: "baseline", animation: done ? "ar-fade 240ms both" : undefined }}>
      <Dot tone={done ? "ok" : "run"} size={7} pulse={!done} style={{ marginTop: 4 }} />
      <span style={{ fontFamily: MONO, fontSize: 11.5, lineHeight: done ? 1.5 : undefined, color: done ? "var(--ar-text2)" : "var(--ar-text3)", overflowWrap: "anywhere" }}>{children}</span>
    </div>
  );
}

export function Tile({ value, label, style, title }: { value: ReactNode; label: ReactNode; style?: CSSProperties; title?: string }) {
  return (
    <div title={title} style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 1, padding: "8px 14px", borderRight: "1px solid var(--ar-line)", flex: "none", ...style }}>
      <div style={{ fontSize: 20, fontWeight: 600, lineHeight: 1.1, letterSpacing: "-.015em", fontVariantNumeric: "tabular-nums" }}>{value}</div>
      <div style={{ fontSize: 11, fontWeight: 500, color: "var(--ar-text3)" }}>{label}</div>
    </div>
  );
}

export function StatStrip({ cells, cols, style, size = 20, cellPad = "12px 0", rules = "both", labelGap = 4 }: {
  cells: { value: ReactNode; label: ReactNode; color?: string; style?: CSSProperties }[]; cols?: number; style?: CSSProperties;
  size?: number; cellPad?: string; rules?: "both" | "top"; labelGap?: number;
}) {
  const n = cols ?? cells.length;
  const [py, px] = cellPad.split(" ");
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(${n},minmax(0,1fr))`, borderTop: "1px solid var(--ar-line)", borderBottom: rules === "both" ? "1px solid var(--ar-line)" : undefined, ...style }}>
      {cells.map((c, i) => (
        <div key={i} style={{ padding: i ? `${py} ${px === "0" ? "0" : px} ${py} 14px` : cellPad, borderLeft: i ? "1px solid var(--ar-line)" : undefined, ...c.style }}>
          <div style={{ fontSize: size, fontWeight: 600, lineHeight: 1.1, letterSpacing: size >= 20 ? "-.015em" : undefined, fontVariantNumeric: "tabular-nums", color: c.value === UNKNOWN ? undefined : c.color }}>{c.value}</div>
          <div style={{ fontSize: 11, color: "var(--ar-text3)", marginTop: labelGap }}>{c.label}</div>
        </div>
      ))}
    </div>
  );
}

export function TableHead({ cols, template, gap = "0 14px", style }: {
  cols: { label: ReactNode; align?: "left" | "right" | "center" }[]; template: string; gap?: string; style?: CSSProperties;
}) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: template, gap, alignItems: "center", padding: "9px 16px", borderBottom: "1px solid var(--ar-line)", fontSize: 11, fontWeight: 500, color: "var(--ar-text2)", ...style }}>
      {cols.map((c, i) => <span key={i} style={{ textAlign: c.align ?? "left", minWidth: 0 }}>{c.label}</span>)}
    </div>
  );
}

export function TableRow({ template, gap = "0 14px", children, onClick, current, style, title }: {
  template: string; gap?: string; children: ReactNode; onClick?: () => void; current?: boolean; style?: CSSProperties; title?: string;
}) {
  const base: CSSProperties = {
    display: "grid", gridTemplateColumns: template, gap, alignItems: "center", width: "100%", padding: "9px 16px",
    borderBottom: "1px solid var(--ar-raised)", textAlign: "left", background: current ? "var(--ar-hover)" : undefined, ...style,
  };
  return onClick
    ? <button type="button" onClick={onClick} title={title} aria-current={current ? "true" : undefined} className="ar-hover-raised" style={base}>{children}</button>
    : <div title={title} style={base}>{children}</div>;
}

export function Sparkbars({ bars, h = 26, gap = 3, style }: {
  bars: { value: number; failed?: boolean; running?: boolean; title: string }[]; h?: number; gap?: number; style?: CSSProperties;
}) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap, height: h, minWidth: 0, maxWidth: "100%", overflow: "hidden", ...style }}>
      {bars.map((b, i) => {
        const last = i === bars.length - 1;
        return (
          <span key={i} title={b.title} style={{
            display: "block", width: 9, flex: "0 1 9px", minWidth: 3, height: `${Math.max(8, (b.value / max) * 100)}%`, borderRadius: 2,
            background: b.failed ? "transparent" : last ? (b.running ? "var(--ar-accent)" : "var(--ar-text2)") : "var(--ar-line-strong)",
            border: b.failed ? "1px dashed var(--ar-line-strong)" : "none", boxSizing: "border-box", transition: "height 300ms",
          }} />
        );
      })}
    </div>
  );
}

export function Bar({ value, h = 4, color = "var(--ar-accent)", style, transition = true }: {
  value: number; h?: number; color?: string; style?: CSSProperties; transition?: boolean;
}) {
  return (
    <span style={{ display: "block", height: h, background: "var(--ar-raised)", borderRadius: h / 2, overflow: "hidden", ...style }}>
      <span style={{ display: "block", height: "100%", width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color, borderRadius: h / 2, transition: transition ? "width 250ms linear" : undefined }} />
    </span>
  );
}

export function SegBar({ segs, h = 6, style, grow }: {
  segs: { n: number; color: string; title: string }[]; h?: number; style?: CSSProperties; grow?: (i: number) => CSSProperties;
}) {
  return (
    <div style={{ display: "flex", height: h, gap: 2, borderRadius: 3, overflow: "hidden", ...style }}>
      {segs.map((s, i) => (
        <span key={i} title={s.title} style={{ display: "block", flex: String(s.n), minWidth: s.n ? 3 : 0, background: s.color, ...grow?.(i) }} />
      ))}
    </div>
  );
}

const ICON_PATHS = {
  arrowLeft: "M13 8H3M7 4L3 8l4 4",
  arrowRight: "M3 8h10M9 4l4 4-4 4",
  check: "M3.5 8.5l3 3 6-7",
  star: "M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z",
  alert: "M7.1 2.6L1.5 12.2A1 1 0 0 0 2.4 13.7h11.2a1 1 0 0 0 .9-1.5L8.9 2.6a1 1 0 0 0-1.8 0zM8 6.2v3M8 11.4h.01",
  error: "M8 14.5A6.5 6.5 0 1 0 8 1.5a6.5 6.5 0 0 0 0 13zM5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4",
  clock: "M8 14.5A6.5 6.5 0 1 0 8 1.5a6.5 6.5 0 0 0 0 13zM8 4.5V8l2.4 1.6",
  info: "M8 14.5A6.5 6.5 0 1 0 8 1.5a6.5 6.5 0 0 0 0 13zM8 7.4v4M8 5h.01",
  checkCircle: "M8 14.5A6.5 6.5 0 1 0 8 1.5a6.5 6.5 0 0 0 0 13zM5.4 8.2l1.8 1.8 3.4-3.8",
  search: "M7 12.2A5.2 5.2 0 1 0 7 1.8a5.2 5.2 0 0 0 0 10.4zM10.8 10.8l3.4 3.4",
  upDown: "M5 10.5l3 3 3-3M5 5.5l3-3 3 3",
  chevronDown: "M4 6l4 4 4-4",
  chevronRight: "M6 4l4 4-4 4",
  bolt: "M8.7 1.5L2.5 9.2h5l-.7 5.3 6.2-7.7h-5z",
  code: "M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5",
  pencil: "M8 13.5h6M11 2.3a1.4 1.4 0 0 1 2 2L4.7 12.6 2 13.3l.7-2.7z",
  package: "M14 5.3a1.3 1.3 0 0 0-.7-1.1L8.7 1.6a1.3 1.3 0 0 0-1.4 0L2.7 4.2A1.3 1.3 0 0 0 2 5.3v5.4c0 .5.3.9.7 1.1l4.6 2.6c.4.3 1 .3 1.4 0l4.6-2.6c.4-.2.7-.6.7-1.1zM2.2 4.7L8 8l5.8-3.3M8 14.7V8",
  layers: "M8 1.3l6.7 3.4L8 8 1.3 4.7zM1.3 11.3L8 14.7l6.7-3.4M1.3 8L8 11.3 14.7 8",
  download: "M8 2v8M4.7 6.7L8 10l3.3-3.3M3.3 14h9.4",
  refresh: "M14 8a6 6 0 1 1-6-6c1.7 0 3.3.7 4.5 1.8L14 5.3M14 2v3.3h-3.3",
  eye: "M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  flag: "M3.5 14.5V2.5M3.5 2.5h8.5l-1.8 3 1.8 3H3.5",
  circleDashed: "M14.44 8.90A6.5 6.5 0 0 1 13.19 11.91M11.91 13.19A6.5 6.5 0 0 1 8.90 14.44M7.10 14.44A6.5 6.5 0 0 1 4.09 13.19M2.81 11.91A6.5 6.5 0 0 1 1.56 8.90M1.56 7.10A6.5 6.5 0 0 1 2.81 4.09M4.09 2.81A6.5 6.5 0 0 1 7.10 1.56M8.90 1.56A6.5 6.5 0 0 1 11.91 2.81M13.19 4.09A6.5 6.5 0 0 1 14.44 7.10",
  file: "M9 1.5H4.5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V5zM9 1.5V5h3.5M5.8 8.5h4.4M5.8 11h4.4",
  folder: "M1.8 4.2a1 1 0 0 1 1-1h3.4l1.5 1.6h5.5a1 1 0 0 1 1 1v6.9a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z",
  route: "M3.8 14.5a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4zM12.2 4.9a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4zM5.5 12.8h5.2a2.3 2.3 0 0 0 0-4.6H5.3a2.3 2.3 0 0 1 0-4.6h5.2",
  close: "M4 4l8 8M12 4l-8 8",
  filter: "M2 3h12L9.5 8.5V13l-3 1.5v-6z",
  spinner: "M8 1.5A6.5 6.5 0 1 1 1.5 8",
  expand: "M4 6l4 4 4-4M4 2.5h8",
  collapse: "M4 10l4-4 4 4M4 13.5h8",
  chevronLeft: "M10 4L6 8l4 4",
  copy: "M5.5 5.5h7v8h-7zM3.5 10.5v-8h7",
  eyeOff: "M2 2l12 12M6.6 3.7A6.6 6.6 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.8 2.3M4.2 4.9A10.6 10.6 0 0 0 1.5 8s2.4 4.5 6.5 4.5a6.4 6.4 0 0 0 3.1-.8M6.6 6.6a2 2 0 0 0 2.8 2.8",
  terminal: "M2 2.5h12v11H2zM4.5 6l2 2-2 2M8 10.5h3.5",
  lock: "M3.5 7h9v7h-9zM5.5 7V5a2.5 2.5 0 0 1 5 0v2",
  globe: "M8 14.5A6.5 6.5 0 1 0 8 1.5a6.5 6.5 0 0 0 0 13zM1.5 8h13M8 1.5c1.8 1.8 2.6 4 2.6 6.5S9.8 12.7 8 14.5C6.2 12.7 5.4 10.5 5.4 8S6.2 3.3 8 1.5",
  person: "M8 7.5a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2zM3 14c.6-2.8 2.6-4.3 5-4.3s4.4 1.5 5 4.3",
  hand: "M5 8.5V3.5a1 1 0 0 1 2 0v4M7 7V2.5a1 1 0 0 1 2 0V7M9 7V3.5a1 1 0 0 1 2 0V9c0 3-1.8 5.5-4.5 5.5S3 12.8 2.6 11L2 9a1 1 0 0 1 1.8-.8L5 10",
  chevronUp: "M4 10l4-4 4 4",
  doc: "M4 1.8h5l3 3v9.4H4zM9 1.8v3h3M6 8.4h4M6 10.8h4",
  stop: "M4.6 4.6h6.8v6.8H4.6z",
  openFull: "M9.6 2.6h3.8v3.8M13.4 2.6L9 7M6.4 13.4H2.6V9.6M2.6 13.4L7 9",
  columns: "M2.4 3h11.2v10H2.4zM8 3v10",
  rows: "M2.4 3h11.2v10H2.4zM2.4 8h11.2",
  unlock: "M4.5 7.5h7a1 1 0 0 1 1 1v4.5a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1zM5.5 7.5V5.5a2.5 2.5 0 0 1 4.9-.7",
  shield: "M8 1.8l5 1.9v3.9c0 3.1-2.1 5.5-5 6.6-2.9-1.1-5-3.5-5-6.6V3.7z",
  cloud: "M4.6 12.5h7a2.8 2.8 0 0 0 .4-5.6 4 4 0 0 0-7.7-.8 3.2 3.2 0 0 0 .3 6.4z",
  graph: "M4 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM12 8.9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM5 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM5.4 4.6l5.2 2.1M10.7 8.2l-4.4 3",
  minusCircle: "M8 14.5A6.5 6.5 0 1 0 8 1.5a6.5 6.5 0 0 0 0 13zM5 8h6",
  target: "M8 14.5A6.5 6.5 0 1 0 8 1.5a6.5 6.5 0 0 0 0 13zM8 10.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z",
  link: "M6.8 9.2a2.8 2.8 0 0 0 4 0l2.2-2.2a2.8 2.8 0 0 0-4-4l-.9.9M9.2 6.8a2.8 2.8 0 0 0-4 0L3 9a2.8 2.8 0 0 0 4 4l.9-.9",
  inbox: "M14.5 8.5h-4l-1.2 2H6.7l-1.2-2h-4M3.7 3.3L1.5 8.5v4a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-4l-2.2-5.2a1 1 0 0 0-.9-.6H4.6a1 1 0 0 0-.9.6z",
  wall: "M1.8 3.5h12.4v9H1.8zM1.8 6.5h12.4M1.8 9.5h12.4M5.5 3.5v3M10.5 3.5v3M3.5 6.5v3M8 6.5v3M12.5 6.5v3M5.5 9.5v3M10.5 9.5v3",
} as const;
type Shape = { t: "path"; d: string } | { t: "circle"; cx: number; cy: number; r: number; dash?: string; faint?: boolean }
  | { t: "rect"; x: number; y: number; w: number; h: number; rx?: number } | { t: "ellipse"; cx: number; cy: number; rx: number; ry: number };
const P = (d: string): Shape => ({ t: "path", d });
const C = (cx: number, cy: number, r: number, more: { dash?: string; faint?: boolean } = {}): Shape => ({ t: "circle", cx, cy, r, ...more });
const R = (x: number, y: number, w: number, h: number, rx?: number): Shape => ({ t: "rect", x, y, w, h, rx });

/** Line icons drawn on a 24-unit grid. */
const ICON_SHAPES = {
  build: [P("M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"), P("m3.3 7 8.7 5 8.7-5M12 22V12")],
  sandbox: [P("M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z")],
  database: [{ t: "ellipse", cx: 12, cy: 5, rx: 9, ry: 3 }, P("M3 5v14a9 3 0 0 0 18 0V5"), P("M3 12a9 3 0 0 0 18 0")],
  power: [P("M12 2v10"), P("M18.4 6.6a9 9 0 1 1-12.77.04")],
  map: [P("M14.1 5.9 9 3 3 5.7v15.3l6-2.7 6 3 6-2.7V3.3z"), P("M9 3v15M15 6v15")],
  probe: [C(12, 12, 9), P("M22 12h-4M6 12H2M12 6V2M12 22v-4")],
  agent: [R(4, 8, 16, 12, 2), P("M12 8V4H8"), P("M2 14h2M20 14h2M15 13v2M9 13v2")],
  done: [C(12, 12, 9), P("m8 12 3 3 5-6")],
  retry: [P("M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"), P("M3 3v5h5")],
  rescan: [P("M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"), P("M21 3v5h-5")],
  spinner: [C(12, 12, 9, { faint: true }), P("M21 12a9 9 0 0 0-9-9")],
  waiting: [C(12, 12, 9, { dash: "2.5 3.2" })],
  failed: [C(12, 12, 9), P("m15 9-6 6M9 9l6 6")],
  skipped: [C(12, 12, 9), P("M8 12h8")],
  refuted: [C(12, 12, 9), P("m8.5 15.5 7-7")],
  infoCircle: [C(12, 12, 9), P("M12 11v6M12 7.5h.01")],
  warning: [P("M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"), P("M12 9v4"), P("M12 17h.01")],
  queued: [C(12, 12, 9), P("M12 7v5l3 2")],
  server: [R(2, 3, 20, 8, 2), R(2, 13, 20, 8, 2), P("M6 7h.01M6 17h.01")],
  callback: [P("M4.9 19.1C1 15.2 1 8.8 4.9 4.9"), P("M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"), C(12, 12, 2), P("M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"), P("M19.1 4.9C23 8.8 23 15.1 19.1 19")],
  accounts: [P("M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"), C(9, 7, 4), P("m16 11 2 2 4-4")],
  repair: [P("M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z")],
  filter: [P("M22 3H2l8 9.46V19l4 2v-8.54L22 3z")],
  follow: [P("M2 12h3M19 12h3M12 2v3M12 19v3"), C(12, 12, 7), C(12, 12, 2.5)],
  pause: [R(6, 4, 4, 16, 1), R(14, 4, 4, 16, 1)],
  play: [P("M7 4v16l13-8z")],
  pin: [P("M12 17v5"), P("M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z")],
  code: [P("m16 18 6-6-6-6"), P("m8 6-6 6 6 6")],
  route: [C(6, 19, 3), P("M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"), C(18, 5, 3)],
  check24: [R(5, 5, 14, 14, 2), R(9, 9, 6, 6), P("M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3")],
  send: [P("M22 2 11 13"), P("M22 2 15 22l-4-9-9-4z")],
  inbox: [P("M22 12h-6l-2 3h-4l-2-3H2"), P("M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z")],
  exploited: [P("M13 2 3 14h9l-1 8 10-12h-9l1-8z")],
  unreached: [P("m19 5 3-3"), P("m2 22 3-3"), P("M6.3 20.3a2.4 2.4 0 0 0 3.4 0L12 18l-6-6-2.3 2.3a2.4 2.4 0 0 0 0 3.4Z"), P("M7.5 13.5 10 11"), P("M10.5 16.5 13 14"), P("m12 6 6 6 2.3-2.3a2.4 2.4 0 0 0 0-3.4l-2.6-2.6a2.4 2.4 0 0 0-3.4 0Z")],
  noProbe: [P("M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"), P("M14 2v6h6"), P("M8 13h8M8 17h6")],
  copy: [R(9, 9, 13, 13, 2), P("M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1")],
  stop: [R(5, 5, 14, 14, 2)],
  close24: [P("M18 6 6 18M6 6l12 12")],
  chevronRight24: [P("m9 6 6 6-6 6")],
  chevronDown24: [P("m6 9 6 6 6-6")],
  search24: [C(11, 11, 7), P("m20 20-3.5-3.5")],
  target24: [C(12, 12, 9), C(12, 12, 5), C(12, 12, 1)],
  plus24: [P("M12 5v14M5 12h14")],
  download24: [P("M12 3v12"), P("m7 10 5 5 5-5"), P("M5 21h14")],
  lock24: [R(4, 11, 16, 10, 2), P("M8 11V7a4 4 0 0 1 8 0v4")],
  link24: [P("M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"), P("M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1")],
  log24: [R(3, 4, 18, 16, 2), P("M3 12h18")],
  wall24: [R(3, 4, 18, 16, 1), P("M3 9h18M3 15h18M9 4v5M15 9v6M9 15v5")],
  bolt24: [P("M13 2 4 14h7l-1 8 9-12h-7Z")],
  dashed24: [C(12, 12, 9, { dash: "3 3" })],
  skipBack24: [P("M18 6 9 12l9 6Z"), P("M6 6v12")],
  skipForward24: [P("m6 6 9 6-9 6Z"), P("M18 6v12")],
} satisfies Record<string, Shape[]>;

export type IconName = keyof typeof ICON_PATHS | keyof typeof ICON_SHAPES;

function shape(s: Shape, i: number) {
  switch (s.t) {
    case "path": return <path key={i} d={s.d} />;
    case "circle": return <circle key={i} cx={s.cx} cy={s.cy} r={s.r} strokeDasharray={s.dash} opacity={s.faint ? 0.3 : undefined} />;
    case "rect": return <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx={s.rx} />;
    case "ellipse": return <ellipse key={i} cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} />;
  }
}

/** A line icon from the kit's set: decorative (the text beside it says what it means). */
export function Icon({ name, size = 12, color = "currentColor", fill = false, style, spin = false }: { name: IconName; size?: number; color?: string; fill?: boolean; style?: CSSProperties; spin?: boolean }) {
  const shapes = (ICON_SHAPES as Record<string, Shape[]>)[name];
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox={shapes ? "0 0 24 24" : "0 0 16 16"} fill={fill ? color : "none"} stroke={color} strokeWidth={shapes ? 2 : 1.6}
      strokeLinecap="round" strokeLinejoin="round" className={spin ? "ar-spin" : undefined}
      style={{ flexShrink: 0, display: "inline-block", verticalAlign: "-0.125em", ...style }} data-icon={name}>
      {shapes ? shapes.map(shape) : <path d={ICON_PATHS[name as keyof typeof ICON_PATHS]} />}
    </svg>
  );
}

export function Chevron({ dir = "right", size = 11, color = "currentColor", style }: { dir?: "right" | "left" | "down" | "up"; size?: number; color?: string; style?: CSSProperties }) {
  const d = { right: "M6 4l4 4-4 4", left: "M10 4L6 8l4 4", down: "M4 6l4 4 4-4", up: "M4 10l4-4 4 4" }[dir];
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0, display: "inline-block", ...style }}>
      <path d={d} />
    </svg>
  );
}

export function GridIcon() {
  const sq: CSSProperties = { border: "1.5px solid currentColor", borderRadius: 1 };
  return (
    <span aria-hidden="true" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2, width: 14, height: 14, flexShrink: 0 }}>
      <span style={sq} /><span style={sq} /><span style={sq} /><span style={sq} />
    </span>
  );
}
