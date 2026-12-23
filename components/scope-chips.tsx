"use client";

import { Tag, type Tone } from "./ui";

/**
 * The scope values an app reported for a run, and what the check of them against the person's access found. They are the app's
 * word: the check only marks the run, and each app enforces scope itself. Shared by the runs list and the run page.
 */
export interface RunScope {
  type: string;
  value: string;
  label: string;
  known: boolean;
}

export function runScopesOf(v: unknown): RunScope[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((x) => {
    const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    return typeof o.type === "string" && typeof o.value === "string" ? [{ type: o.type, value: o.value, label: typeof o.label === "string" ? o.label : "", known: o.known === true }] : [];
  });
}

export interface ScopeCheck {
  result: string;
  why: string;
}

export function scopeCheckOf(v: unknown): ScopeCheck | null {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return typeof o.result === "string" && o.result ? { result: o.result, why: typeof o.why === "string" ? o.why : "" } : null;
}

/** Each result's words. An unscoped grant is never shown as a plain OK, and an unknown result never as one either. */
export const SCOPE_CHECKS: Record<string, { text: string; tone: Tone }> = {
  outside: { text: "Outside this person's access", tone: "err" },
  everywhere: { text: "Everywhere grant", tone: "warn" },
  covered: { text: "Within this person's access", tone: "ok" },
  not_checked: { text: "Not checked", tone: "neutral" },
};

export function ScopeCheckMark({ value }: { value: ScopeCheck | null }) {
  if (!value) return null;
  const said = SCOPE_CHECKS[value.result] ?? { text: "Not checked", tone: "neutral" as Tone };
  return (
    <span title={value.why || undefined} data-scope-check={value.result} className="inline-flex">
      <Tag tone={said.tone}>{said.text}</Tag>
    </span>
  );
}

const SHOWN = 4;

/** The values as chips, then the check. `empty` says "Not reported" where a run reported none; a list leaves it out. */
export function ScopeChips({ scopes, check, empty = false }: { scopes: RunScope[]; check: ScopeCheck | null; empty?: boolean }) {
  if (!scopes.length) return empty ? <span className="text-[11px] text-faint">Scope not reported</span> : null;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1" data-scopes={scopes.length} title="Reported by the app">
      {scopes.slice(0, SHOWN).map((s) => (
        <span key={`${s.type}:${s.value}`} title={s.known ? `${s.type}: ${s.label || s.value}, reported by the app` : `${s.type}: ${s.value}, reported by the app. Saros knows no such value.`} className="inline-flex">
          <Tag>
            {s.value}
            {s.known ? "" : " · unknown"}
          </Tag>
        </span>
      ))}
      {scopes.length > SHOWN && <span className="text-[10.5px] text-faint">and {scopes.length - SHOWN} more</span>}
      <ScopeCheckMark value={check} />
    </span>
  );
}
