"use client";

import { Tag, type Tone } from "./ui";

/**
 * Who started a run, and whose word that is, as the service answers it on every run row and record (`started_by`). A name an app
 * states is never shown as a fact: it says "Reported by app". Shared: any screen that names a run's starter draws this.
 */
export interface StartedByValue {
  kind: string | null;
  name: string;
  email: string;
  /** verified, reported, platform or not_reported. */
  basis: string;
  note: string;
}

export function startedByOf(v: unknown): StartedByValue | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === "string" ? (o[k] as string) : "");
  return { kind: s("kind") || null, name: s("name"), email: s("email"), basis: s("basis") || "not_reported", note: s("note") };
}

const KIND: Record<string, string> = { schedule: "Scheduled", event: "Started by an event", key: "API key", service: "Service", peer: "Peer agent", eval: "Evaluation" };

/** The name to show, and the mark that says whose word it is. */
export function startedByWords(v: StartedByValue): { who: string; mark: string; tone: Tone } {
  if (v.basis === "not_reported" || !v.kind) return { who: "", mark: "Not reported", tone: "neutral" };
  const named = v.name || v.email;
  if (v.kind === "person") return { who: named || "A person", mark: v.basis === "verified" ? "Verified" : "Reported by app", tone: v.basis === "verified" ? "ok" : "warn" };
  const what = KIND[v.kind] ?? v.kind;
  if (v.basis === "reported") return { who: named, mark: `${what}, reported by app`, tone: "warn" };
  return { who: named, mark: what, tone: "neutral" };
}

export function StartedBy({ value, label = false, className = "" }: { value: StartedByValue | null; /** Say "Started by" before it. */ label?: boolean; className?: string }) {
  if (!value) return null;
  const { who, mark, tone } = startedByWords(value);
  return (
    <span className={`inline-flex min-w-0 items-center gap-1.5 text-[11px] text-dim ${className}`} data-started-by={value.basis} title={[value.email, value.note].filter(Boolean).join(" · ") || undefined}>
      {label && <span className="shrink-0 text-faint">Started by</span>}
      {who && <span className="truncate">{who}</span>}
      {/* On its own, "Not reported" would not say what. */}
      <Tag tone={tone}>{!label && value.basis === "not_reported" ? "Starter not reported" : mark}</Tag>
    </span>
  );
}
