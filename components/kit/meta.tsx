"use client";

import Link from "next/link";
import { Children, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { absoluteTime, pluralWord, relativeTime, splitName } from "./metaText";
import "./meta.css";

export { absoluteTime, distinctTails, plural, pluralWord, relativeTime, splitName, tailOf } from "./metaText";

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const STROKE = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
export type MetaIconName =
  | "clock" | "commit" | "file" | "model" | "people" | "person" | "repo" | "runs" | "link" | "calendar" | "branch"
  | "money" | "shield" | "folder" | "globe" | "alert" | "code";
const PATHS: Record<MetaIconName, ReactNode> = {
  clock: <><circle cx="8" cy="8" r="6" /><path d="M8 4.8V8l2.2 1.4" /></>,
  commit: <><circle cx="8" cy="8" r="2.6" /><path d="M1.5 8h3.9M10.6 8h3.9" /></>,
  file: <><path d="M4 1.8h5l3 3v9.4H4z" /><path d="M9 1.8v3h3" /></>,
  model: <><rect x="4" y="4" width="8" height="8" rx="1.5" /><path d="M6.5 1.8v2.2M9.5 1.8v2.2M6.5 12v2.2M9.5 12v2.2M1.8 6.5h2.2M1.8 9.5h2.2M12 6.5h2.2M12 9.5h2.2" /></>,
  people: <><circle cx="6" cy="5.5" r="2.3" /><path d="M1.8 13.5c.5-2.4 2.2-3.7 4.2-3.7s3.7 1.3 4.2 3.7" /><path d="M10.5 3.4a2.2 2.2 0 010 4.3M12 9.9c1.2.5 2 1.7 2.2 3.6" /></>,
  person: <><circle cx="8" cy="5.3" r="2.6" /><path d="M3 14c.6-2.8 2.6-4.3 5-4.3s4.4 1.5 5 4.3" /></>,
  repo: <><path d="M3.5 2.5h8.5v9H5a1.5 1.5 0 00-1.5 1.5z" /><path d="M3.5 13a1.5 1.5 0 001.5 1.5h7v-3" /></>,
  runs: <><path d="M2.5 8a5.5 5.5 0 109.7-3.5" /><path d="M12.6 1.8v2.9H9.7" /></>,
  link: <><path d="M6.8 9.2a2.6 2.6 0 003.7 0l2.2-2.2a2.6 2.6 0 00-3.7-3.7l-.8.8" /><path d="M9.2 6.8a2.6 2.6 0 00-3.7 0L3.3 9a2.6 2.6 0 003.7 3.7l.8-.8" /></>,
  calendar: <><rect x="2.2" y="3" width="11.6" height="11" rx="1.5" /><path d="M2.2 6.5h11.6M5.5 1.6v2.6M10.5 1.6v2.6" /></>,
  branch: <><circle cx="4.5" cy="3.5" r="1.6" /><circle cx="4.5" cy="12.5" r="1.6" /><circle cx="11.5" cy="5" r="1.6" /><path d="M4.5 5.1v5.8M11.5 6.6c0 2.6-3.5 2.4-6.4 4.6" /></>,
  money: <><circle cx="8" cy="8" r="6" /><path d="M10 5.8c-.4-.6-1.1-.9-2-.9-1.2 0-2 .6-2 1.5 0 2 4 1 4 3.1 0 .9-.9 1.6-2.1 1.6-.9 0-1.7-.4-2.1-1M8 3.6v1.3M8 11.1v1.3" /></>,
  shield: <><path d="M8 1.8l5 1.9v4.1c0 3.1-2.1 5.4-5 6.4-2.9-1-5-3.3-5-6.4V3.7z" /></>,
  folder: <><path d="M1.8 4.2a1 1 0 011-1h3.4l1.5 1.6h5.5a1 1 0 011 1v6.9a1 1 0 01-1 1H2.8a1 1 0 01-1-1z" /></>,
  globe: <><circle cx="8" cy="8" r="6" /><path d="M2 8h12M8 2c1.7 1.7 2.5 3.7 2.5 6S9.7 12.3 8 14C6.3 12.3 5.5 10.3 5.5 8S6.3 3.7 8 2z" /></>,
  alert: <><path d="M8 2l6.2 11H1.8z" /><path d="M8 6.5v3M8 11.4v.1" /></>,
  code: <><path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" /></>,
};

export function MetaIcon({ name, size = 12 }: { name: MetaIconName; size?: number }) {
  return <svg className="am-icon" aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" {...STROKE}>{PATHS[name]}</svg>;
}

export function MetaRow({ children, label, inline = false, size, nowrap = false, className, style }: {
  children: ReactNode; label?: string; inline?: boolean; size?: number; nowrap?: boolean; className?: string; style?: CSSProperties;
}) {
  const items = Children.toArray(children).filter((c) => c !== "");
  const Outer = inline ? "span" : "ul";
  const Item = inline ? "span" : "li";
  return (
    <Outer role="list" aria-label={label} className={`am-row${className ? ` ${className}` : ""}`} data-nowrap={nowrap || undefined}
      style={size ? { fontSize: size, ...style } : style}>
      {items.map((c, i) => <Item role={inline ? "listitem" : undefined} key={i}>{c}</Item>)}
    </Outer>
  );
}

export function MetaItem({ icon, children, label, strong = false, className, style }: {
  icon?: MetaIconName | ReactNode; children: ReactNode; label?: string; strong?: boolean; className?: string; style?: CSSProperties;
}) {
  return (
    <span className={`am-item${className ? ` ${className}` : ""}`} data-strong={strong || undefined} title={label} style={style}>
      {typeof icon === "string" ? <MetaIcon name={icon as MetaIconName} /> : icon}
      <span className="am-text">{label && <span className="am-sr">{label}: </span>}{children}</span>
    </span>
  );
}

export type KeyValueItem = { label: string; value: ReactNode; title?: string };

export function KeyValue({ items, layout = "across", className, style }: {
  items: KeyValueItem[]; layout?: "across" | "rows"; className?: string; style?: CSSProperties;
}) {
  return (
    <dl className={`am-kv${className ? ` ${className}` : ""}`} data-layout={layout} style={style}>
      {items.map((f) => (
        <div key={f.label} title={f.title}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export type StatTile = {
  value: ReactNode; label: string; href?: string; title?: string;
  delta?: { text: string; tone?: "better" | "worse" | "neutral" };
};

export function StatTiles({ items, label, min = 132, className, style }: {
  items: StatTile[]; label: string; min?: number; className?: string; style?: CSSProperties;
}) {
  return (
    <ul aria-label={label} role="list" className={`am-tiles${className ? ` ${className}` : ""}`} style={{ ["--am-tile-min" as string]: `${min}px`, ...style }}>
      {items.map((k) => {
        const cell = (
          <>
            <span className="am-tile-v">{k.value}</span>
            <span className="am-tile-l">
              {k.label}
              {k.delta && <span className="am-delta" data-tone={k.delta.tone ?? "neutral"}>{k.delta.text}</span>}
            </span>
          </>
        );
        return (
          <li key={k.label}>
            {k.href ? <Link href={k.href} title={k.title} className="am-tile" data-link="1">{cell}</Link> : <div title={k.title} className="am-tile">{cell}</div>}
          </li>
        );
      })}
    </ul>
  );
}

export function CountWord({ n, one, many, href, tone, className }: {
  n: number; one: string; many?: string; href?: string; tone?: "ok" | "err" | "warn"; className?: string;
}) {
  const body = <><b data-tone={tone}>{n.toLocaleString("en-US")}</b> {pluralWord(n, one, many)}</>;
  return href
    ? <Link href={href} className={`am-count am-count-link${className ? ` ${className}` : ""}`}>{body}</Link>
    : <span className={`am-count${className ? ` ${className}` : ""}`}>{body}</span>;
}

export function CountBadge({ n, label, tone = "neutral", className }: {
  n: number; label?: string; tone?: "neutral" | "accent" | "err"; className?: string;
}) {
  const text = n > 999 ? "999+" : n.toLocaleString("en-US");
  return (
    <span className={`am-badge${className ? ` ${className}` : ""}`} data-tone={tone} title={label}>
      {label ? <><span aria-hidden="true">{text}</span><span className="am-sr">{label}</span></> : text}
    </span>
  );
}

export function Tag({ children, title, mono = false, icon, className, style }: {
  children: ReactNode; title?: string; mono?: boolean; icon?: ReactNode; className?: string; style?: CSSProperties;
}) {
  return (
    <span className={`am-tag${className ? ` ${className}` : ""}`} data-mono={mono || undefined} title={title} style={style}>
      {icon}{children}
    </span>
  );
}

export function TagList({ tags, max = 3, label, className }: { tags: string[]; max?: number; label?: string; className?: string }) {
  const shown = tags.length > max ? tags.slice(0, max - 1) : tags;
  const rest = tags.slice(shown.length);
  return (
    <span role="list" aria-label={label} className={`am-tags${className ? ` ${className}` : ""}`}>
      {shown.map((t) => <span role="listitem" key={t}><Tag>{t}</Tag></span>)}
      {rest.length > 0 && (
        <span role="listitem"><Tag title={rest.join(", ")}><span aria-hidden="true">+{rest.length}</span><span className="am-sr">and {rest.join(", ")}</span></Tag></span>
      )}
    </span>
  );
}

const PHONE = "(max-width: 640px)";
// The control a cut name belongs to: its focus shows the name's tooltip. A scrolling region is
// focusable too (for the keys) but holds many names, so it is never one name's host.
const FOCUSABLE = "a[href], button, input, select, textarea, summary, [tabindex]:not([role=\"region\"])";

// At most one cut-name tooltip on screen: showing one hides the one before, whatever showed it.
let hideShownTip: (() => void) | null = null;

export function MiddleName({ name, tail, as: El = "span", wrapOnPhones = true, className, style }: {
  name: string; tail?: string; as?: "span" | "div" | "h1" | "h2" | "h3" | "strong"; wrapOnPhones?: boolean; className?: string; style?: CSSProperties;
}) {
  const parts = splitName(name, tail);
  const ref = useRef<HTMLElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; host: Element } | null>(null);

  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const head = el.querySelector<HTMLElement>(".am-mid-h");
    const tailEl = el.querySelector<HTMLElement>(".am-mid-t");
    const host = el.parentElement?.closest(FOCUSABLE) ?? null;
    let lastKey = "";
    const measure = (force = false) => {
      const phone = wrapOnPhones && window.matchMedia(PHONE).matches;
      const key = `${el.parentElement?.clientWidth ?? 0}|${phone}`;
      if (key === lastKey && !force) return;
      lastKey = key;
      let cut = false;
      if (phone) {
        el.dataset.mode = "wrap";
        if (el.scrollHeight > el.clientHeight + 1) { el.dataset.mode = "cut"; cut = true; }
      } else {
        el.dataset.mode = "cut";
      }
      if (el.dataset.mode === "cut") {
        const ti = tailEl?.firstElementChild;
        if (ti) el.style.setProperty("--am-tail", `${Math.ceil(ti.getBoundingClientRect().width) + 1}px`);
        cut =Boolean((head && head.scrollWidth > head.clientWidth + 0.5) || (tailEl && tailEl.scrollWidth > tailEl.clientWidth + 0.5));
      }
      el.dataset.cut = cut ? "1" : "0";
      if (cut && !host) el.tabIndex = 0;
      else if (!host) el.removeAttribute("tabindex");
    };
    measure(true);
    const ro = new ResizeObserver(() => measure());
    if (el.parentElement) ro.observe(el.parentElement);
    document.fonts?.ready.then(() => measure(true)).catch(() => {});
    const show = () => {
      if (el.dataset.cut !== "1") return;
      if (hideShownTip && hideShownTip !== hide) hideShownTip();
      hideShownTip = hide;
      const r = el.getBoundingClientRect();
      setTip({ x: Math.max(8, Math.min(r.left, window.innerWidth - 8 - Math.min(480, window.innerWidth - 16))), y: r.bottom + 6, host: el.closest("[data-layer-host]") ?? el.closest(".ar") ?? document.body });
    };
    function hide() { setTip(null); if (hideShownTip === hide) hideShownTip = null; }
    const focusHost: Element = host ?? el;
    el.addEventListener("mouseenter", show);
    el.addEventListener("mouseleave", hide);
    focusHost.addEventListener("focusin", show);
    focusHost.addEventListener("focusout", hide);
    window.addEventListener("scroll", hide, true);
    return () => {
      ro.disconnect();
      el.removeEventListener("mouseenter", show);
      el.removeEventListener("mouseleave", hide);
      focusHost.removeEventListener("focusin", show);
      focusHost.removeEventListener("focusout", hide);
      window.removeEventListener("scroll", hide, true);
      if (hideShownTip === hide) hideShownTip = null;
    };
  }, [name, tail, wrapOnPhones]);

  return (
    <El ref={ref as never} className={`am-mid${className ? ` ${className}` : ""}`} data-mode="cut" suppressHydrationWarning
      style={{ ["--am-tail" as string]: `${(parts.tail.length * 0.6).toFixed(1)}em`, ...style }}>
      <span className="am-sr">{name}</span>
      {parts.head && <span className="am-mid-h" aria-hidden="true">{parts.head}</span>}
      <span className="am-mid-t" aria-hidden="true"><span className="am-mid-ti">{parts.tail}</span></span>
      {tip && createPortal(<span role="tooltip" aria-hidden="true" className="am-tip" style={{ left: tip.x, top: tip.y }}>{name}</span>, tip.host)}
    </El>
  );
}

export function RelTime({ iso, now, children, fallback = null, className }: {
  iso: string | null | undefined; now?: number; children?: ReactNode; fallback?: ReactNode; className?: string;
}) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return <>{fallback}</>;
  return (
    <time dateTime={iso} title={absoluteTime(iso)} className={className} suppressHydrationWarning>
      {children ?? relativeTime(iso, now)}
    </time>
  );
}
