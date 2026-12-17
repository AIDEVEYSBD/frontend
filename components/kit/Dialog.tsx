"use client";

import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useEscape, useFocusTrap, useScrollLock } from "./hooks";
import { Layer } from "./Layer";

type Weight = "dialog" | "info" | "done";

const W: Record<Weight, { z: number; scrim: string; scrimMs: number; radius: number; shadow: string; pop: string; blur?: boolean }> = {
  dialog: { z: 60, scrim: "var(--ar-scrim)", scrimMs: 150, radius: 10, shadow: "var(--ar-shadow-dialog)", pop: "ar-pop 180ms cubic-bezier(.4,0,.2,1) both" },
  info: { z: 45, scrim: "var(--ar-scrim-info)", scrimMs: 160, radius: 10, shadow: "var(--ar-shadow-info)", pop: "ar-pop 220ms cubic-bezier(.2,.9,.3,1.1) both" },
  done: { z: 50, scrim: "var(--ar-scrim-done)", scrimMs: 220, radius: 12, shadow: "var(--ar-shadow-done)", pop: "ar-pop 360ms cubic-bezier(.2,.9,.3,1.15) both", blur: true },
};

export function Dialog({ onClose, labelledBy, width, weight = "dialog", danger = false, scroll = false, fill, children, style, describedBy }: {
  onClose: () => void;
  labelledBy: string;
  width: number;
  /** A big working dialog: the given height at most, never taller than the screen. It is a flex
   * column that never scrolls itself; its children lay out a head, a body that fills the rest
   * (`flex: 1; min-height: 0`) and a foot. On a phone it becomes a full-screen sheet. */
  fill?: number;
  weight?: Weight;
  danger?: boolean;
  scroll?: boolean;
  children: ReactNode;
  style?: CSSProperties;
  describedBy?: string;
}) {
  const w = W[weight];
  const [panel, setPanel] = useState<HTMLDivElement | null>(null);
  useEscape(true, onClose);
  useFocusTrap(panel, true);
  useScrollLock(true);
  return (
    <Layer>
      <div onClick={onClose} aria-hidden="true" style={{
        position: "fixed", inset: 0, zIndex: w.z, background: w.scrim,
        backdropFilter: w.blur ? "blur(2px)" : undefined,
        animation: `ar-scrim-in ${w.scrimMs}ms ${weight === "dialog" ? "ease" : "cubic-bezier(.4,0,.2,1)"} both`,
      }} />
      {fill != null ? (
        <div ref={setPanel} role="dialog" aria-modal="true" aria-labelledby={labelledBy} aria-describedby={describedBy}
          tabIndex={-1} data-ar-focus-self="" className="ar-dlg-fill" style={{
            "--ar-dlg-w": `${width}px`, "--ar-dlg-h": `${fill}px`, zIndex: w.z + 1, background: "var(--ar-surface)",
            borderColor: danger ? "var(--ar-err-line)" : "var(--ar-line-strong)", boxShadow: w.shadow,
            ...style,
          } as CSSProperties}>
          {children}
        </div>
      ) : (
      <div ref={setPanel} role="dialog" aria-modal="true" aria-labelledby={labelledBy} aria-describedby={describedBy}
        tabIndex={-1} data-ar-focus-self="" style={{
          // A dialog whose content can grow (scroll) keeps its top edge fixed, so ticking an
          // option that reveals more fields does not re-centre and jump the dialog.
          position: "fixed", left: "50%", top: scroll ? "max(32px, 8vh)" : "50%",
          transform: scroll ? "translateX(-50%)" : "translate(-50%,-50%)", zIndex: w.z + 1,
          width: `min(${width}px, calc(100vw - 32px))`, background: "var(--ar-surface)",
          border: `1px solid ${danger ? "var(--ar-err-line)" : "var(--ar-line-strong)"}`, borderRadius: w.radius,
          boxShadow: w.shadow, animation: scroll ? w.pop.replace("ar-pop ", "ar-pop-top ") : w.pop,
          maxHeight: scroll ? "calc(100vh - max(32px, 8vh) - 16px)" : "calc(100vh - 32px)", overflowY: "auto", overflowX: "hidden",
          ...style,
        }}>
        {children}
      </div>
      )}
    </Layer>
  );
}

export function DialogFoot({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, padding: "18px 22px 20px", flexWrap: "wrap", ...style }}>{children}</div>;
}

export function DialogHead({ id, title, kicker, sub, size = 17, right, kickerTone }: {
  id: string; title: ReactNode; kicker?: ReactNode; sub?: ReactNode; size?: 16 | 17; right?: ReactNode; kickerTone?: "err";
}) {
  const head = (
    <div style={{ minWidth: 0 }}>
      {kicker != null && (
        <div style={{ fontSize: 11, fontWeight: 500, color: kickerTone === "err" ? "var(--ar-err)" : "var(--ar-text3)", letterSpacing: ".04em", textTransform: "uppercase" }}>{kicker}</div>
      )}
      <h2 id={id} style={{ margin: kicker != null ? "6px 0 0" : 0, fontSize: size, fontWeight: 600, lineHeight: size === 17 ? 1.3 : 1.5 }}>{title}</h2>
      {sub != null && <p style={{ margin: "6px 0 0", fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-text3)" }}>{sub}</p>}
    </div>
  );
  if (!right) return <div style={{ padding: "20px 22px 0" }}>{head}</div>;
  return <div style={{ padding: "20px 22px 0", display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>{head}{right}</div>;
}
