"use client";

import { useId, type KeyboardEvent, type ReactNode } from "react";
import { Button } from "../kit/primitives";
import { RadioCards } from "../pick/wizard";
import { MODE_LABEL } from "@/lib/api/security-ui";
import { ANSWER_SAYS, type AddDraft } from "./flow";

/** One line of the review: what it is, what is filled in, and Change, which opens just that part under the line. */
export function ReviewLine({ id, label, value, need, warn = "", open, onToggle, children }: { id: string; label: string; value: ReactNode; need: string; /** Worth knowing, though Send does not wait for it. */ warn?: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  const body = useId();
  const keys = (e: KeyboardEvent) => {
    // Escape closes the part, not the whole wizard. A list or a dialog opened from inside it takes its own Escape first.
    if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('body > [role="listbox"], body > [role="menu"]')) return;
    if (!(e.currentTarget as HTMLElement).contains(e.target as Node)) return;
    e.preventDefault();
    onToggle();
  };
  return (
    <section data-part={id} data-need={need ? "" : undefined} onKeyDown={open ? keys : undefined} style={{ borderTop: "1px solid var(--ar-line)" }}>
      {/* On a phone the value takes a line of its own under its label and Change. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3.5 px-3.5 py-2.5 sm:grid-cols-[150px_minmax(0,1fr)_auto]">
        <span className="order-1" style={{ fontSize: 12.5, lineHeight: "28px", color: "var(--ar-text3)" }}>{label}</span>
        <span className="order-3 col-span-2 sm:order-2 sm:col-span-1" style={{ minWidth: 0, fontSize: 13, lineHeight: 1.5, padding: "4px 0", color: "var(--ar-text)", overflowWrap: "anywhere" }}>
          {value}
          {need && <span style={{ display: "block", color: "var(--ar-warn)", fontSize: 12.5 }}>{need}</span>}
          {warn && <span data-warn="" style={{ display: "block", color: "var(--ar-warn)", fontSize: 12.5 }}>{warn}</span>}
        </span>
        <span className="order-2 sm:order-3">
          <Button h={28} aria-expanded={open} aria-controls={open ? body : undefined} aria-label={open ? `Done with ${label}` : `Change ${label}`} onClick={onToggle}>
            {open ? "Done" : "Change"}
          </Button>
        </span>
      </div>
      {open && (
        <div id={body} role="group" aria-label={label} style={{ padding: "4px 14px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
          {children}
        </div>
      )}
    </section>
  );
}

/** "Is this a security testing tool?": nothing picked beforehand; answered already for a use case marked as one. */
export function SecurityQuestion({ value, marked, onPick }: { value: AddDraft["security"]; /** The listed use case that answers it. */ marked: string; onPick: (v: "yes" | "no") => void }) {
  const title = "Is this a security testing tool?";
  const line = (v: "yes" | "no") => `${MODE_LABEL[v === "yes" ? "monitor" : "enforce"]}: ${ANSWER_SAYS[v]}`;
  return (
    <section data-part="security" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <h3 style={{ margin: 0, fontSize: 13.5, fontWeight: 600, color: "var(--ar-text)" }}>{title}</h3>
      <RadioCards<"yes" | "no">
        label={title}
        value={value}
        onPick={onPick}
        options={[
          { id: "yes", name: "Yes", gloss: line("yes") },
          { id: "no", name: "No", gloss: line("no"), ...(marked ? { off: `${marked} is a security testing use case.` } : {}) },
        ]}
      />
      {marked && <span style={{ fontSize: 12.5, color: "var(--ar-text2)" }}>{marked} is a security testing use case, so the answer is Yes.</span>}
    </section>
  );
}
