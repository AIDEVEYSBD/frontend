"use client";

import { useOwnApp } from "@/lib/own-app";
import Link from "next/link";
import { nameOf, titleOf } from "@/lib/names";
import { Suspense, createContext, lazy, useCallback, useContext, type ReactNode } from "react";
import { OFFERS_PATH, workloadOffersOf, type WorkloadOffer } from "@/lib/workloads";
import { useResource, type Resource } from "./shell/resource";
import { RUN_STATE, Status, Tag, type Tone } from "./ui";
import { FINDING_STATUSES, SEVERITIES, WORKLOADS, type Acceptance, type Finding, type FindingStatus, type KnowledgeCitation, type Severity } from "@/lib/api/pending";
import { stamp } from "@/lib/when";
import { RUN_HIDDEN } from "@/lib/runs-hidden";

/**
 * The words and tones of findings, in one place.
 *
 * Findings, the results workspace on a run, the outcome dashboard and the
 * acceptance records all name a severity and a status. They read them here,
 * so "High" and "Confirmed" look and read the same on all four. A tone never
 * stands alone: every mark is a word, and the square or the bar segment only
 * repeats what the word says.
 *
 * Severity is a classification (a tag): critical and high in the error tone,
 * medium in the warning tone, low and info neutral. Critical is the filled
 * tag, so it is told from high without relying on the hue.
 * Status is a state (a word with a square mark).
 */

export const SEVERITY_META: Record<Severity, { label: string; tone: Tone; solid: boolean; bar: string }> = {
  critical: { label: "Critical", tone: "err", solid: true, bar: "bg-err" },
  high: { label: "High", tone: "err", solid: false, bar: "bg-err/55" },
  medium: { label: "Medium", tone: "warn", solid: false, bar: "bg-warn" },
  low: { label: "Low", tone: "neutral", solid: false, bar: "bg-ghost/60" },
  info: { label: "Info", tone: "neutral", solid: false, bar: "bg-line-strong" },
};

export const FINDING_STATUS_META: Record<FindingStatus, { label: string; tone: Tone; means: string }> = {
  open: { label: "Open", tone: "warn", means: "Reported by a run; nobody has decided on it" },
  confirmed: { label: "Confirmed", tone: "err", means: "A person agreed it is real; not yet fixed" },
  false_positive: { label: "False positive", tone: "neutral", means: "A person judged it not to be a real issue" },
  accepted: { label: "Risk accepted", tone: "neutral", means: "Real, and left as it is by decision" },
  remediated: { label: "Remediated", tone: "ok", means: "A person marked it fixed" },
};

export const ACCEPTANCE_STATUS_META: Record<Acceptance["status"], { label: string; tone: Tone }> = {
  not_started: { label: "Not started", tone: "neutral" },
  in_test: { label: "In test", tone: "run" },
  accepted: { label: "Accepted", tone: "ok" },
  accepted_with_issues: { label: "Accepted with issues", tone: "warn" },
  rejected: { label: "Rejected", tone: "err" },
};

const words = (raw: string): string => {
  const s = raw.replace(/_/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "Unknown";
};

/** A value the vocabulary does not know is shown as it came, in the neutral tone. */
export const severityMeta = (s: string) => SEVERITY_META[s as Severity] ?? { label: words(s), tone: "neutral" as Tone, solid: false, bar: "bg-line-strong" };
export const findingStatusMeta = (s: string) => FINDING_STATUS_META[s as FindingStatus] ?? { label: words(s), tone: "neutral" as Tone, means: "" };
export const acceptanceStatusMeta = (s: string) => ACCEPTANCE_STATUS_META[s as Acceptance["status"]] ?? { label: words(s), tone: "neutral" as Tone };
export const runStateMeta = (s: string) => RUN_STATE[s] ?? { label: words(s), tone: "neutral" as Tone };

/** Most severe first; an unknown severity sorts last. */
export const severityRank = (s: string): number => {
  const i = SEVERITIES.indexOf(s as Severity);
  return i < 0 ? SEVERITIES.length : i;
};

/** The order every list of findings takes: severity, then the most recent first. */
export function bySeverityThenRecent(a: Finding, b: Finding): number {
  const d = severityRank(a.severity) - severityRank(b.severity);
  if (d) return d;
  return (b.updated_at || b.created_at || "").localeCompare(a.updated_at || a.created_at || "");
}

export function countBySeverity(findings: readonly Finding[]): Record<Severity, number> {
  const out: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of findings) if (f.severity in out) out[f.severity] += 1;
  return out;
}

/**
 * The workload register, read once for a whole page. The shell's `useResource` does not share reads between hook
 * instances, so every component that read it on its own asked again (a findings drill link per count cell, each
 * acceptance record): a page reads it once (`useWorkloadOffers`) and puts that read in `WorkloadOffersProvider`, and
 * `useOffers` takes it from there.
 */
const OffersContext = createContext<Resource<WorkloadOffer[]> | null>(null);
export const WorkloadOffersProvider = OffersContext.Provider;

/** The register: the enclosing page's one read, else a read of its own (a component used outside such a page). */
export function useOffers(): Resource<WorkloadOffer[]> {
  const shared = useContext(OffersContext);
  const onOwnPage = useOwnApp() !== null;
  const own = useResource<WorkloadOffer[]>(shared || onOwnPage ? null : OFFERS_PATH, workloadOffersOf);
  return shared ?? own;
}

/** A workload's registered name from a register already read; an id the register does not list stays the id. */
export function useNameFrom(offers: readonly WorkloadOffer[] | null | undefined): (id: string) => string {
  return useCallback((id: string) => offers?.find((w) => w.id === id)?.name ?? id, [offers]);
}

/** A workload's name as the register lists it (`GET /api/workloads/offers`); its id while the register is not read or does not list it. */
export function useWorkloadName(): (id: string) => string {
  const own = useOwnApp();
  const name = useNameFrom(useOffers().data);
  return own ? (id) => (id === own.id ? own.name : id) : name;
}

/**
 * A workload's name for callers outside this team that cannot hold the register yet (the shell's dashboards), from the
 * seeded list in lib/api/pending.ts. They move to `useWorkloadName` by patch request, and the seeded list goes with
 * them; nothing in this team's pages calls this.
 */
export const workloadName = (id: string): string => titleOf(id) ?? WORKLOADS.find((w) => w.id === id)?.name ?? id;

/**
 * The console's one date format (lib/when.ts), in the reader's own zone and naming it: `17 Nov 2026, 14:42 IST`.
 */
export const shortWhen = (iso: string | null | undefined): string => stamp(iso);

export const count = (n: number): string => n.toLocaleString("en-GB");

export function SeverityTag({ severity }: { severity: string }) {
  const m = severityMeta(severity);
  // The filled tag keeps a border of its own colour, so it stands exactly as tall as the bordered ones beside it.
  if (m.solid) return <span className="inline-flex items-center rounded-sm border border-err bg-err px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-on-solid">{m.label}</span>;
  return <Tag tone={m.tone}>{m.label}</Tag>;
}

export function FindingStatusMark({ status }: { status: string }) {
  const m = findingStatusMeta(status);
  return <Status tone={m.tone}>{m.label}</Status>;
}

/*
 * The drill-downs below are loaded on first use, not imported: drill.tsx draws the chatbot's cards, which
 * read this file's words, and findings.tsx reads this file too, so a static import would make each load
 * the other in a circle. Until one has loaded (at once in practice: the page has it already), the link is
 * a plain link.
 */
const DrillLink = lazy(() => import("./drill").then((m) => ({ default: m.DrillLink })));
const FindingsDrill = lazy(() => import("./findings").then((m) => ({ default: m.FindingsDrill })));

const WINDOW_LINE: Record<string, string> = { "24h": "last 24 hours", "7d": "last 7 days", "30d": "last 30 days", "90d": "last 90 days" };

/** "Seen in 4 runs", and that it came back after being marked fixed. Nothing from a service that does not say. */
export function SeenIn({ finding }: { finding: Pick<Finding, "seen"> }) {
  const s = finding.seen;
  if (!s) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-dim" data-seen={s.runs}>
      <span className="tnum">{s.runs ? `Seen in ${count(s.runs)} run${s.runs === 1 ? "" : "s"}` : "Filed outside a run"}</span>
      {s.again && <Tag tone="warn">Back after being fixed</Tag>}
    </span>
  );
}

/** What an href to the Findings page narrows to, in words: `SAST · High · Open · agent x · run y`. */
export function findingsFilterLine(href: string, name: (id: string) => string = workloadName): string {
  const q = new URLSearchParams(href.split("?")[1] ?? "");
  const parts: string[] = [];
  const w = q.get("workload");
  if (w) parts.push(name(w));
  const s = q.get("severity");
  if (s) parts.push(severityMeta(s).label);
  const st = q.get("status");
  if (st) parts.push(findingStatusMeta(st).label);
  const a = q.get("agent");
  if (a) parts.push(nameOf(a));
  const r = q.get("run");
  if (r) parts.push(`run ${r}`);
  const said = q.get("verdict");
  if (said) parts.push(said === "-" ? "no verdict from the app" : `the app said ${said}`);
  const win = q.get("window");
  if (win && win !== "all") parts.push(WINDOW_LINE[win] ?? win);
  if (q.get("tests") === "true") parts.push("test apps included");
  const scope = q.get("scope");
  if (scope === "mine") parts.push("runs you started");
  if (scope === "team") parts.push("your team's runs");
  return parts.join(" · ") || "Every finding you may see";
}

/** The filter line of a findings drill, named from the register; drawn only when the drill opens, so a closed link reads nothing. */
function FindingsFilterLine({ href }: { href: string }) {
  return <>{findingsFilterLine(href, useWorkloadName())}</>;
}

/** The findings an href to the Findings page names, as a link that opens them in a modal; Go to page is the href. */
export function FindingsDrillLink({ href, title, className, children }: { href: string; title: ReactNode; className?: string; children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <Link href={href} className={className}>
          {children}
        </Link>
      }
    >
      <DrillLink
        href={href}
        className={className}
        title={title}
        subtitle={<FindingsFilterLine href={href} />}
        modal={() => (
          <Suspense fallback={<p className="px-4 py-6 text-[12px] text-faint">Reading the findings…</p>}>
            <FindingsDrill href={href} />
          </Suspense>
        )}
      >
        {children}
      </DrillLink>
    </Suspense>
  );
}

const RUN_LINK = "focusable rounded-sm font-mono text-[10.5px] text-dim underline decoration-line-strong underline-offset-2 hover:text-fg hover:decoration-fg";

/**
 * A run's id, optionally at one journal entry. A plain click opens the run's card in a modal over the page
 * (its Open page goes to the run, at the entry); a middle or Cmd click opens the run page in a new tab. A
 * clickable row the link sits in never hears the click.
 */
export function RunLink({ run, entry, children, hidden }: { run: string | null | undefined; entry?: string; children?: ReactNode; /** The record has a run and the reader cannot see it (`runs_hidden`). */ hidden?: boolean }) {
  const own = useOwnApp();
  if (!run) return <span className="text-[10.5px] text-faint">{hidden ? RUN_HIDDEN : NO_RUN}</span>;
  if (own)
    return (
      <button type="button" className={`${RUN_LINK} cursor-pointer text-left`} onClick={() => own.openRun(run)}>
        {children ?? run}
      </button>
    );
  const href = `/runs?id=${encodeURIComponent(run)}${entry ? `&entry=${encodeURIComponent(entry)}` : ""}`;
  return (
    <span className="contents" onClick={(e) => e.stopPropagation()}>
      <Suspense
        fallback={
          <Link href={href} className={RUN_LINK}>
            {children ?? run}
          </Link>
        }
      >
        <DrillLink href={href} className={RUN_LINK}>
          {children ?? run}
        </DrillLink>
      </Suspense>
    </span>
  );
}

/**
 * Findings by severity as one stacked bar with its legend. The legend carries
 * the word and the figure for every severity, so the bar adds proportion and
 * nothing else. `href` makes each legend entry open the findings behind it in
 * a modal, with Go to page to the Findings page filtered to them.
 */
export function SeverityBar({ counts, href }: { counts: Partial<Record<Severity, number>>; href?: (s: Severity) => string }) {
  const n = (s: Severity) => Math.max(0, Number(counts[s]) || 0);
  const total = SEVERITIES.reduce((a, s) => a + n(s), 0);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-2.5 w-full gap-px overflow-hidden rounded-[2px] bg-raise" role="img" aria-label={SEVERITIES.map((s) => `${SEVERITY_META[s].label} ${n(s)}`).join(", ")}>
        {SEVERITIES.filter((s) => n(s) > 0).map((s) => (
          <span key={s} className={`h-full ${SEVERITY_META[s].bar}`} style={{ width: `${(n(s) / total) * 100}%` }} title={`${SEVERITY_META[s].label}: ${count(n(s))}`} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {SEVERITIES.map((s) => {
          const inner = (
            <>
              <span className={`size-2 shrink-0 rounded-[2px] ${SEVERITY_META[s].bar}`} />
              <span className="text-[11px] text-dim">{SEVERITY_META[s].label}</span>
              <span className="tnum text-[11.5px] font-semibold text-fg">{count(n(s))}</span>
            </>
          );
          return href ? (
            <FindingsDrillLink key={s} href={href(s)} title={`${SEVERITY_META[s].label} findings`} className="focusable flex items-center gap-1.5 rounded-sm hover:underline max-sm:min-h-8">
              {inner}
            </FindingsDrillLink>
          ) : (
            <span key={s} className="flex items-center gap-1.5">
              {inner}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/* ── run-less, evidence-less and unverified findings (CONTRACTS 2.18 amended, contracts/16 11.2, G-approvals-21) ── */

/** What a finding or deliverable filed through the run-less outcome door shows where its run would be. */
export const NO_RUN = "filed without a run";

/** What stands where its run would, when it names none: filed without one, or one the reader cannot see. */
export const noRunWords = (r: { runs_hidden?: unknown }): string => (r.runs_hidden === true ? RUN_HIDDEN : NO_RUN);

/** The run a finding or deliverable came from, or null when it was filed without one (`run` or `run_id` null or empty). */
export function findingRun(r: { run?: unknown; run_id?: unknown }): string | null {
  for (const v of [r.run, r.run_id]) if (typeof v === "string" && v.trim()) return v;
  return null;
}

/** True only when the service says the finding cites no evidence; a service that predates the field marks nothing. */
export const noEvidence = (f: { evidence_cited?: unknown }): boolean => f.evidence_cited === false;

/** The list offers "No evidence cited" as a filter once the service's findings carry the field (`?evidence=none`). */
export const servesEvidenceFilter = (rows: readonly { evidence_cited?: unknown }[]): boolean => rows.some((f) => typeof f.evidence_cited === "boolean");

export function EvidenceMark({ finding }: { finding: { evidence_cited?: unknown } }) {
  return noEvidence(finding) ? <Tag tone="warn">No evidence cited</Tag> : null;
}

export const VERIFICATION_META: Record<NonNullable<Finding["verification"]>, { label: string; tone: Tone }> = {
  verified: { label: "Verified", tone: "ok" },
  inferred: { label: "Inferred", tone: "warn" },
  unverified: { label: "Unverified", tone: "err" },
};

/** The checks the service names as not run, as one short line; null when it names none. */
export function missingChecksLine(f: { missing_checks?: unknown }): string | null {
  const list = Array.isArray(f.missing_checks) ? f.missing_checks.filter((c): c is string => typeof c === "string" && Boolean(c.trim())) : [];
  return list.length ? `Missing checks: ${list.join(", ")}` : null;
}

/** The verification state as a tag, its missing checks in the title. Nothing when the service does not say. */
export function VerificationMark({ finding }: { finding: Pick<Finding, "verification" | "missing_checks"> }) {
  const m = finding.verification ? VERIFICATION_META[finding.verification] : undefined;
  if (!m) return null;
  const missing = missingChecksLine(finding);
  return (
    <span title={missing ?? undefined} className="contents">
      <Tag tone={m.tone}>{m.label}</Tag>
    </span>
  );
}

/**
 * Whether the knowledge a finding cites holds, as three distinct states: valid, not valid, and "cites no knowledge" (null),
 * which is never shown as valid. Nothing when the service does not send the field.
 */
export function citationState(f: { citation_valid?: unknown }): "valid" | "invalid" | "none" | null {
  if (f.citation_valid === true) return "valid";
  if (f.citation_valid === false) return "invalid";
  if (f.citation_valid === null) return "none";
  return null;
}

export const CITATION_META: Record<"valid" | "invalid" | "none", { label: string; tone: Tone }> = {
  valid: { label: "Citations hold", tone: "ok" },
  invalid: { label: "Citation not valid", tone: "err" },
  none: { label: "Cites no knowledge", tone: "neutral" },
};

export function CitationMark({ finding }: { finding: { citation_valid?: unknown } }) {
  const s = citationState(finding);
  if (!s) return null;
  return (
    <span data-citation={s} className="contents">
      <Tag tone={CITATION_META[s].tone}>{CITATION_META[s].label}</Tag>
    </span>
  );
}

/** One citation as a line: what it names, and why it does not hold when it does not. */
export function citationLine(c: KnowledgeCitation): string {
  const named =
    typeof c.store === "string" && typeof c.source === "string"
      ? `${c.store} / ${c.source}${typeof c.version === "number" ? ` v${c.version}` : ""}`
      : typeof c.cited === "string" || typeof c.cited === "number"
        ? String(c.cited)
        : "A malformed citation";
  if (c.valid === true) return `${named}: holds`;
  const inUse = typeof c.in_use === "number" && c.version !== c.in_use ? ` (v${c.in_use} in use)` : "";
  return `${named}: not valid${c.reason ? `, ${c.reason}` : ""}${inUse}`;
}

/** The citations a finding carries, each with its verdict; nothing when it carries none. */
export function CitationList({ finding }: { finding: { citations?: unknown } }) {
  const list = Array.isArray(finding.citations) ? (finding.citations as KnowledgeCitation[]).filter((c) => c && typeof c === "object") : [];
  if (!list.length) return null;
  return (
    <ul className="flex flex-col gap-0.5" data-citations>
      {list.map((c, n) => (
        <li key={n} className={`text-[11.5px] [overflow-wrap:anywhere] ${c.valid === true ? "text-dim" : "text-err"}`} data-citation-valid={String(c.valid === true)}>
          {citationLine(c)}
        </li>
      ))}
    </ul>
  );
}

/** Confirming an unverified finding needs a note that names the check (G-approvals-21); the service has the last word. */
export const confirmNeedsCheck = (f: Pick<Finding, "verification"> | null, to: FindingStatus | ""): boolean => to === "confirmed" && f?.verification === "unverified";

/** An empty list's title: what the person may not see is not "none" (contracts/16 section 6). */
export function emptyListTitle(scoped: unknown, filtered: boolean, noun: string): string {
  if (filtered) return `No ${noun} matches these filters`;
  return scoped === true ? "None you can see" : `No ${noun}s yet`;
}

/** A record read answered 404: gone, or out of the person's scope; never a broken page. */
export const NOT_FOUND_LINE = "Not found, or not yours to see.";
export const isNotFound = (a: { state: string; status?: number | null } | null | undefined): boolean => a?.state === "error" && a.status === 404;

export { FINDING_STATUSES, SEVERITIES };
