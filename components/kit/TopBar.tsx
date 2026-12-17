"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { serverStateText } from "./format";
import { Chevron, Dot } from "./primitives";
import { BrandLockup } from "./BrandLockup";
import { PRODUCT } from "@/components/brand";

export type TopSection = { href: string; label: string; current: boolean };

export function TopBar({ sections, path, state, user, action, right, theme, homeHref, bell, me, org }: {
  sections?: TopSection[];
  path?: { label: string; href?: string }[];
  state?: { running: number | null; waiting?: number | null } | null;
  user?: ReactNode;
  action?: ReactNode;
  right?: ReactNode;
  theme?: ReactNode;
  homeHref: string;
  bell?: ReactNode;
  me?: ReactNode;
  org?: boolean;
}) {
  return (
    <header className="ar-topbar" data-sections={sections && sections.length >= 3 ? "many" : undefined} data-org={org || undefined} style={{ display: "flex", alignItems: "center", gap: 12, height: 56, margin: "0 -20px", padding: "0 24px", borderBottom: "1px solid var(--ar-line)" }}>
      <Link href={homeHref} aria-label={`${PRODUCT.name}: overview`} className="ar-topbar-brand" style={{ display: "flex", alignItems: "center", textDecoration: "none", color: "var(--ar-text)", borderRadius: 2, minWidth: 0 }}>
        <BrandLockup />
      </Link>
      {sections && (
        <nav aria-label="Sections" className="ar-topbar-nav" style={{ display: "flex", gap: 2, marginLeft: 18, paddingLeft: 16, borderLeft: "1px solid var(--ar-line)" }}>
          {sections.map((s) => (
            <Link key={s.href} href={s.href} className="ar-top-tab" aria-current={s.current ? "page" : undefined}>{s.label}</Link>
          ))}
        </nav>
      )}
      {path && (
        <nav aria-label="Path" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--ar-text3)", marginLeft: 10, paddingLeft: 14, borderLeft: "1px solid var(--ar-line)", minWidth: 0 }}>
          {path.map((p, i) => (
            <span key={p.label} style={{ display: "contents" }}>
              {i > 0 && <Chevron color="var(--ar-muted)" />}
              {p.href ? <Link href={p.href} className="ar-crumb-link">{p.label}</Link>
                : <span aria-current="page" style={{ color: "var(--ar-text)", whiteSpace: "nowrap" }}>{p.label}</span>}
            </span>
          ))}
        </nav>
      )}
      {right !== undefined ? (
        <div className="ar-topbar-end" style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 10 }}>{theme}{right}</div>
      ) : (state || user || action || theme) ? (
        <div className="ar-topbar-end" style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 14 }}>
          {theme}
          {state && <ServerState running={state.running} waiting={state.waiting} />}
          {state && (user || bell) && <span aria-hidden="true" className="ar-topbar-rule" style={{ width: 1, height: 18, background: "var(--ar-line)" }} />}
          {bell}
          {user}
          {me}
          {action}
        </div>
      ) : null}
    </header>
  );
}

export function ServerState({ running, waiting = 0, style }: { running: number | null; waiting?: number | null; style?: CSSProperties }) {
  const known = running != null;
  const text = serverStateText(running, waiting);
  return (
    <span className="ar-topbar-state" title={text || undefined} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--ar-text2)", whiteSpace: "nowrap", ...style }}>
      <Dot tone={!known ? "idle" : running > 0 ? "run" : "ok"} pulse={known && running > 0} />
      {text && <span className="ar-topbar-words">{text}</span>}
    </span>
  );
}

export function UserChipFace({ name }: { name: string }) {
  const initial = (name.trim()[0] ?? "?").toUpperCase();
  return (
    <>
      <span aria-hidden="true" style={{ display: "grid", placeItems: "center", width: 22, height: 22, borderRadius: 11, background: "var(--ar-hover)", color: "var(--ar-text)", fontSize: 11, fontWeight: 600, flexShrink: 0 }}>{initial}</span>
      <span className="ar-topbar-words">{name}</span>
    </>
  );
}

export function Page({ bar, children, label, gap, style }: {
  bar: ReactNode; children: ReactNode; label: string; gap?: number; style?: CSSProperties;
}) {
  return (
    <section data-screen-label={label} style={{ flex: 1, display: "flex", flexDirection: "column", gap, minWidth: 0, animation: "ar-fade 200ms cubic-bezier(.4,0,.2,1) both", ...style }}>
      {bar}
      {children}
    </section>
  );
}
