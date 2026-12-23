"use client";

import { useState, type ReactNode } from "react";
import type { CheckState, OwedState, Who } from "@/lib/api/connect";
import { Button, Chip, Kicker, MONO, type ChipTone } from "../kit/primitives";
import { useToast } from "../kit/Toast";

/** Small pieces every Connect screen shares. */

export const PAD = "14px 18px";
export const SMALL = { fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-text2)", margin: 0 } as const;
export const HINT = { fontSize: 11.5, lineHeight: 1.5, color: "var(--ar-text3)", margin: 0 } as const;

/** Copy a value. The words change to Copied for a moment, and a screen reader hears it from the toast. */
export function Copy({ text, label, says = "Copy", onCopied, variant = "ghost" }: { text: string; label: string; /** The words on the button, where it stands alone. */ says?: string; onCopied?: () => void; variant?: "ghost" | "secondary" | "primary" }) {
  const [done, setDone] = useState(false);
  const toast = useToast();
  return (
    <Button
      variant={variant}
      h={variant === "ghost" ? 28 : 32}
      aria-label={`Copy ${label}`}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => {
            setDone(true);
            onCopied?.();
            toast.show(`${label} copied`);
            window.setTimeout(() => setDone(false), 1600);
          },
          () => toast.show("The browser did not allow the copy. Select the text and copy it.", "err"),
        );
      }}
    >
      {done ? "Copied" : says}
    </Button>
  );
}

/** A value in code type that wraps anywhere, so the longest one never pushes the page sideways. */
export function Code({ children }: { children: ReactNode }) {
  return <span style={{ fontFamily: MONO, fontSize: 12, lineHeight: 1.5, color: "var(--ar-text)", overflowWrap: "anywhere" }}>{children}</span>;
}

const OWED: Record<OwedState, { tone: ChipTone; word: string }> = {
  done: { tone: "ok", word: "done" },
  missing: { tone: "err", word: "missing" },
  waiting: { tone: "warn", word: "waiting" },
  "not known": { tone: "neutral", word: "not known" },
};
const CHECKED: Record<CheckState, { tone: ChipTone; word: string }> = {
  ok: { tone: "ok", word: "fine" },
  fail: { tone: "err", word: "wrong" },
  warn: { tone: "warn", word: "look at this" },
  "not known": { tone: "neutral", word: "not known" },
};

/** `word`: what is known, where the state alone would say less. */
export function OwedChip({ state, word }: { state: OwedState; word?: string }) {
  return <Chip tone={OWED[state].tone}>{word ?? OWED[state].word}</Chip>;
}
export function CheckChip({ state, waits = false, word }: { state: CheckState; waits?: boolean; word?: string }) {
  if (waits) return <Chip tone="warn">waiting</Chip>;
  return <Chip tone={CHECKED[state].tone}>{word ?? CHECKED[state].word}</Chip>;
}

/** Who does it: the role, and the people holding it now. */
export function whoText(who: Who | null | undefined): string {
  if (!who) return "";
  const people = who.people ?? [];
  if (!people.length) return who.role;
  const shown = people.slice(0, 3).join(", ");
  return `${who.role}: ${shown}${people.length > 3 ? ` and ${people.length - 3} more` : ""}`;
}

/** Who can approve, as a sentence. The service says so itself when nobody can. */
export function canApprove(who: Who | null | undefined): string {
  if (!who) return "";
  return who.role.startsWith("Nobody") ? `${who.role}.` : `Who can approve: ${whoText(who)}.`;
}

/** One line of a list: what, its state, and one action. It wraps on a phone. */
export function Line({ title, chip, children, right, first = false }: { title: ReactNode; chip?: ReactNode; children?: ReactNode; right?: ReactNode; first?: boolean }) {
  return (
    <li style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: "8px 14px", padding: "12px 18px", borderTop: first ? undefined : "1px solid var(--ar-raised)" }}>
      <div style={{ flex: "1 1 240px", minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
        <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>
          {title}
          {chip}
        </span>
        {children}
      </div>
      {right && <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>{right}</div>}
    </li>
  );
}

export function Lines({ children, label }: { children: ReactNode; label: string }) {
  return (
    <ul aria-label={label} style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {children}
    </ul>
  );
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={{ padding: PAD, borderTop: "1px solid var(--ar-raised)", minWidth: 0 }}>
      <Kicker as="h3" style={{ marginBottom: 10 }}>
        {title}
      </Kicker>
      {children}
    </section>
  );
}

/** What went wrong and what to do, inside a card or a dialog. */
export function Failed({ children }: { children: ReactNode }) {
  return (
    <p role="alert" style={{ ...SMALL, color: "var(--ar-err)" }}>
      {children}
    </p>
  );
}

export { exact, localTimes, stopsText } from "./words";
