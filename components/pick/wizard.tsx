"use client";

import type { ReactNode } from "react";
import { DrillModal, type DrillSize } from "../drill";
import { Button } from "../kit/primitives";

/**
 * A task as a wizard in a modal: one step at a time, the steps named across the top, and one footer with Cancel and Back
 * (secondary) and the step's one primary (Next, or the send on the last step). `extra` is a secondary action of the step
 * ("Review with defaults").
 */
export function WizardModal({
  title,
  steps,
  at,
  onClose,
  onBack,
  primary,
  extra,
  busy = false,
  busyLabel = "Sending…",
  problems = [],
  note,
  size = "lg",
  children,
}: {
  title: ReactNode;
  steps: readonly string[];
  at: number;
  onClose: () => void;
  onBack?: () => void;
  primary: { label: string; onClick: () => void; disabled?: boolean; title?: string };
  extra?: { label: string; onClick: () => void };
  busy?: boolean;
  busyLabel?: string;
  /** What stops the step, in plain words, shown above the footer. */
  problems?: string[];
  /** What pressing the button does, or why it did not: beside the buttons, so it is in view however long the step is. */
  note?: ReactNode;
  size?: DrillSize;
  children: ReactNode;
}) {
  return (
    <DrillModal
      title={title}
      subtitle={steps.length > 1 ? `Step ${at + 1} of ${steps.length}: ${steps[at]}` : undefined}
      size={size}
      onClose={() => !busy && onClose()}
      foot={
        <>
          {extra && (
            <Button variant="secondary" h={32} disabled={busy} onClick={extra.onClick} style={{ marginRight: "auto" }}>
              {extra.label}
            </Button>
          )}
          {note && <div style={{ flex: "1 1 300px", minWidth: 0, marginRight: "auto", fontSize: 12.5, lineHeight: 1.45, color: "var(--ar-text2)", overflowWrap: "anywhere" }}>{note}</div>}
          <Button variant="secondary" h={32} disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          {at > 0 && onBack && (
            <Button variant="secondary" h={32} disabled={busy} onClick={onBack}>
              Back
            </Button>
          )}
          <Button variant={primary.disabled ? "disabled" : "primary"} h={32} disabled={busy || primary.disabled} title={primary.title} onClick={primary.onClick} data-wizard-primary="">
            {busy ? busyLabel : primary.label}
          </Button>
        </>
      }
    >
      {steps.length > 1 && (
        <ol aria-label="Steps" style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", margin: 0, padding: "12px 22px 0", listStyle: "none" }}>
          {steps.map((s, i) => (
            <li
              key={s}
              aria-current={i === at ? "step" : undefined}
              style={{ fontSize: 11.5, fontWeight: i === at ? 600 : 400, color: i === at ? "var(--ar-text)" : i < at ? "var(--ar-text2)" : "var(--ar-text3)" }}
            >
              {i + 1}. {s}
            </li>
          ))}
        </ol>
      )}
      <div style={{ padding: "16px 22px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
        {children}
        {problems.length > 0 && (
          <ul role="alert" style={{ margin: 0, padding: "8px 12px 8px 28px", border: "1px solid var(--ar-err-line)", background: "var(--ar-err-bg)", borderRadius: 6, color: "var(--ar-err)", fontSize: 12.5, lineHeight: 1.5 }}>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </div>
    </DrillModal>
  );
}

/** A labelled part of a step: an upper-case label, the control, one short hint at most. */
export function Part({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
      <span style={{ fontSize: 11, fontWeight: 500, color: "var(--ar-text2)", letterSpacing: ".04em", textTransform: "uppercase" }}>{label}</span>
      {children}
      {hint && <span style={{ fontSize: 11.5, lineHeight: 1.5, color: "var(--ar-text3)" }}>{hint}</span>}
    </div>
  );
}

/** A review line: what, then the value. */
export function ReviewRows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl style={{ display: "grid", gridTemplateColumns: "minmax(110px, 170px) minmax(0,1fr)", gap: "8px 14px", margin: 0, fontSize: 13 }}>
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: "contents" }}>
          <dt style={{ color: "var(--ar-text3)" }}>{k}</dt>
          <dd style={{ margin: 0, minWidth: 0, overflowWrap: "anywhere" }}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Radio cards: two to four options, each with a sentence (the design system's radio cards). */
export function RadioCards<T extends string>({ label, options, value, onPick }: { label: string; options: { id: T; name: string; gloss: string; /** Why it cannot be picked now. */ off?: string }[]; value: T | ""; onPick: (id: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            data-card={o.id}
            disabled={Boolean(o.off)}
            title={o.off}
            onClick={() => onPick(o.id)}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 6,
              textAlign: "left",
              padding: "12px 14px",
              borderRadius: 8,
              border: `1px solid ${on ? "var(--ar-selected-line)" : "var(--ar-line)"}`,
              background: on ? "var(--ar-selected)" : "var(--ar-surface)",
              ...(o.off ? { opacity: 0.55, cursor: "not-allowed" } : {}),
            }}
          >
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span aria-hidden="true" style={{ width: 14, height: 14, borderRadius: 7, flexShrink: 0, border: `1.5px solid ${on ? "var(--ar-accent)" : "var(--ar-line-strong)"}`, background: on ? "radial-gradient(circle,var(--ar-accent) 40%,transparent 44%)" : "transparent" }} />
              <span style={{ fontSize: 13, fontWeight: 600, color: "var(--ar-text)" }}>{o.name}</span>
            </span>
            <span style={{ fontSize: 12, lineHeight: 1.5, color: "var(--ar-text2)" }}>{o.gloss}</span>
          </button>
        );
      })}
    </div>
  );
}

/** A one-line summary of a step's defaults, with Change. */
export function Summary({ label, value, onChange }: { label: string; value: ReactNode; onChange: () => void }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", border: "1px solid var(--ar-line)", borderRadius: 8 }}>
      <span style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
        <span style={{ fontSize: 11, fontWeight: 500, color: "var(--ar-text3)", letterSpacing: ".04em", textTransform: "uppercase" }}>{label}</span>
        <span style={{ fontSize: 13, color: "var(--ar-text)", overflowWrap: "anywhere" }}>{value}</span>
      </span>
      <Button variant="secondary" h={28} onClick={onChange}>
        Change
      </Button>
    </div>
  );
}
