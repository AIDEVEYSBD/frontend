"use client";

import type { CSSProperties } from "react";

export function radioCard(on: boolean): CSSProperties {
  return {
    display: "block", width: "100%", textAlign: "left", padding: "12px 14px", background: on ? "var(--ar-warn-bg)" : "var(--ar-raised)",
    border: `1px solid ${on ? "var(--ar-warn-line)" : "var(--ar-line)"}`, borderRadius: 8,
  };
}

export function radioDot(on: boolean): CSSProperties {
  return {
    display: "block", width: 14, height: 14, borderRadius: 7, border: `1.5px solid ${on ? "var(--ar-accent)" : "var(--ar-line-strong)"}`,
    background: on ? "radial-gradient(circle,var(--ar-accent) 0 3px,transparent 3.5px)" : "transparent", flexShrink: 0,
  };
}

export function RadioCard({ on, label, gloss, onPick, disabled }: { on: boolean; label: string; gloss: string; onPick: () => void; disabled?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={on} aria-disabled={disabled || undefined} onClick={() => { if (!disabled) onPick(); }} className="og-h-line" style={radioCard(on)}>
      <span style={{ display: "flex", alignItems: "center", gap: 8 }}><span aria-hidden="true" style={radioDot(on)} /><span style={{ fontSize: 13, fontWeight: 600, color: "var(--ar-text)" }}>{label}</span></span>
      <span style={{ display: "block", fontSize: 11.5, lineHeight: 1.5, color: "var(--ar-text2)", marginTop: 6 }}>{gloss}</span>
    </button>
  );
}

export function primary(on: boolean): CSSProperties {
  return {
    height: 32, padding: "0 14px", fontSize: 12.5, fontWeight: 600, borderRadius: 7, background: on ? "var(--ar-accent)" : "var(--ar-hover)",
    color: on ? "var(--ar-accent-ink)" : "var(--ar-text3)", cursor: on ? "pointer" : "default", whiteSpace: "nowrap",
  };
}

export const SECONDARY: CSSProperties = { height: 32, padding: "0 12px", fontSize: 12.5, fontWeight: 500, borderRadius: 7, color: "var(--ar-text)", border: "1px solid var(--ar-line-strong)", background: "var(--ar-raised)", whiteSpace: "nowrap" };
export const LABEL: CSSProperties = { fontSize: 11, fontWeight: 500, color: "var(--ar-text2)", letterSpacing: ".04em", textTransform: "uppercase" };
export const HINT: CSSProperties = { fontSize: 11.5, lineHeight: 1.5, color: "var(--ar-text3)" };
export const FIELD: CSSProperties = { height: 34, padding: "0 12px", background: "var(--ar-raised)", border: "1px solid var(--ar-line-strong)", borderRadius: 6, color: "var(--ar-text)", fontSize: 13, outline: "none", width: "100%" };
