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

/** What "not reported" means, on hover. */
const NOT_REPORTED = "The app did not say who started this run. It can send the person's sign-in when it opens a run.";

const KIND: Record<string, string> = { schedule: "Scheduled", event: "Started by an event", key: "API key", service: "Service", peer: "Peer agent", eval: "Evaluation" };

/** Why a sign-in proof an app sent was not taken, by the service's own reason (attached/starter.py), in plain words. */
const NOT_PROVEN: Record<string, string> = {
  "the sign-in proof belongs to another app": "The sign-in it sent belongs to another app",
  "the sign-in proof is not one Saros issued": "The sign-in it sent did not come from Saros",
  "the sign-in proof has expired, or Saros did not issue it": "The sign-in it sent has expired, or did not come from Saros",
  "the sign-in proof was revoked or has expired": "The sign-in it sent has ended",
  "the sign-in proof could not be checked": "The sign-in it sent could not be checked",
  "sign-in through Saros is not set up": "Sign-in through Saros is not set up",
  "the person has signed out": "The person had signed out",
  "the person is no longer in Saros": "The person is no longer in Saros",
  "the person can no longer sign in": "The person can no longer sign in",
};

/** Why the starter is not proven; "" when no proof failed. A reason with no words of its own is shown as the service says it. */
export function notProvenWords(v: StartedByValue): string {
  if (!v.note || v.basis === "verified" || v.basis === "platform") return "";
  const reason = v.note.replace(/^from run [^;]+(; )?/, "");
  return NOT_PROVEN[reason] ?? (v.basis === "not_reported" && reason ? reason[0].toUpperCase() + reason.slice(1) : "");
}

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
  const why = notProvenWords(value);
  // On its own, "Not reported" would not say what; with a failed proof, somebody was named and it did not hold.
  const said = value.basis !== "not_reported" ? mark : why ? (label ? "Not proven" : "Starter not proven") : label ? mark : "Starter not reported";
  return (
    <span className={`inline-flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-dim ${className}`} data-started-by={value.basis} title={[value.email, value.note].filter(Boolean).join(" · ") || (value.basis === "not_reported" ? NOT_REPORTED : undefined)}>
      {label && <span className="shrink-0 text-faint">Started by</span>}
      {who && <span className="truncate">{who}</span>}
      <Tag tone={tone}>{said}</Tag>
      {why && <span className="min-w-0 whitespace-normal">{why}.</span>}
    </span>
  );
}
