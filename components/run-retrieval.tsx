"use client";

import { useState, type ReactNode } from "react";
import { Button, Mono, Status, Tag } from "./ui";
import { SafeLink } from "./safe-link";
import { DrillModal } from "./drill";
import { ClearanceHint, NOT_CLEARED } from "./clearance-hint";

/**
 * A retrieval call, as a reviewer reads one: which sources were consulted
 * (each one searched, with its hits and how it was searched; each left out,
 * with why), how the passages were ranked and anything the search noted, and
 * the passages that came back, each with its score and where it came from.
 * The shape is the retrieval tool's own result (agentfactory
 * tools/builtins/retrieval.py: `{query, searched_at_class, consulted,
 * results, ranking, rerank_model, notes, note?}`). `consulted[].searched` is
 * "by meaning and by wording", "by wording only" (the query could not be
 * embedded; `note` says what that misses) or "not searched" (the store was
 * left out; `error` says why). An entry written before the tool said these
 * carries none of them, and none is shown. A screening verdict is shown
 * beside a passage only when the entry carries one; nothing is inferred from
 * its absence.
 */

type Rec = Record<string, unknown>;
const obj = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export interface Consulted {
  source: string;
  kind: string;
  ok: boolean;
  hits: number | null;
  error: string;
  /** How it was searched, in the tool's words; "" when the entry does not say. */
  searched: string;
  /** What that way of searching misses, when the tool says. */
  note: string;
}

export interface Verdict {
  /** What the screener did or said: `allow`, `block`, `flag`, or its own word. */
  action: string;
  control: string;
  reasons: string[];
}

export interface Passage {
  id: string;
  title: string;
  excerpt: string;
  /** 0 to 1 within its source, weighted by the source's weight. */
  score: number | null;
  source: string;
  origin: string;
  verdict: Verdict | null;
}

export interface Retrieval {
  query: string;
  consulted: Consulted[];
  passages: Passage[];
  images: number;
  /** How the passages were ordered, in the search's words; "" when the entry does not say. */
  ranking: string;
  /** The chat model that re-ranked them; "" when none did or the entry does not say. */
  rerankModel: string;
  /** What the search noted: a query it could not embed, a re-ranking that failed or had no cleared model, a store left out. */
  notes: string[];
  /** The class of data the search was made at, when the entry says. */
  atClass: string;
  /** The tool's own note on the whole call (a run with no data class searched public sources only). */
  note: string;
}

function verdictOf(v: unknown): Verdict | null {
  if (typeof v === "string" && v) return { action: v, control: "", reasons: [] };
  const o = obj(v);
  const action = str(o.action) || str(o.verdict) || str(o.decision);
  if (!action) return null;
  return { action, control: str(o.control), reasons: Array.isArray(o.reasons) ? o.reasons.map(String) : str(o.reason) ? [str(o.reason)] : [] };
}

/**
 * The retrieval a tool result describes, or null when it describes none: the
 * tool is one of `retrieval.*` and the value carries the sources consulted
 * or a list of passages. A value may arrive as the JSON text of one.
 */
export function retrievalOf(tool: string, value: unknown): Retrieval | null {
  if (!tool.startsWith("retrieval.")) return null;
  let v = value;
  if (typeof v === "string" && v.trim().startsWith("{")) {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  const o = obj(v);
  if (!Array.isArray(o.consulted) && !Array.isArray(o.results)) return null;
  // Verdicts the entry may carry beside the passages, keyed by passage id.
  const beside = new Map<string, Verdict>();
  for (const key of ["screening", "verdicts"]) {
    if (!Array.isArray(o[key])) continue;
    for (const x of o[key] as unknown[]) {
      const verdict = verdictOf(x);
      const id = str(obj(x).id);
      if (verdict && id) beside.set(id, verdict);
    }
  }
  return {
    query: str(o.query),
    consulted: (Array.isArray(o.consulted) ? o.consulted : []).map((c) => {
      const x = obj(c);
      return { source: str(x.source), kind: str(x.kind), ok: x.ok === true, hits: num(x.hits), error: str(x.error), searched: str(x.searched), note: str(x.note) };
    }),
    passages: (Array.isArray(o.results) ? o.results : []).map((r) => {
      const x = obj(r);
      const id = str(x.id);
      return {
        id,
        title: str(x.title),
        excerpt: str(x.excerpt),
        score: num(x.score),
        source: str(x.source),
        origin: str(x.origin),
        verdict: verdictOf(x.screening) ?? verdictOf(x.verdict) ?? beside.get(id) ?? null,
      };
    }),
    images: Array.isArray(o.images) ? o.images.length : 0,
    ranking: str(o.ranking),
    rerankModel: str(o.rerank_model),
    notes: Array.isArray(o.notes) ? o.notes.filter((n): n is string => typeof n === "string" && n.trim() !== "") : [],
    atClass: str(o.searched_at_class),
    note: str(o.note),
  };
}

/** A store left out of the search (`searched` "not searched") is not a failure of the search, and is not read as one. */
const leftOut = (c: Consulted) => !c.ok && c.searched === "not searched";

/** One line over a retrieval, for a collapsed row: `9 passages · news ok (9)`. */
export function retrievalLine(r: Retrieval): string {
  const sources = r.consulted.map((c) =>
    c.ok ? `${c.source} ok${c.hits !== null ? ` (${c.hits})` : ""}${c.searched === "by wording only" ? ", by wording only" : ""}` : `${c.source} ${leftOut(c) ? "not searched" : "failed"}${c.hits !== null ? ` (${c.hits})` : ""}`,
  );
  return [`${r.passages.length} passage${r.passages.length === 1 ? "" : "s"}`, ...sources].join(" · ");
}

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
// A web address is offered as a link through lib/safe-link.ts (https only); any other origin (an upload, a corpus) is text.
const isWeb = (s: string) => /^https?:\/\//i.test(s);
const verdictTone = (a: string) => (/block|refus|deny|reject|withh/i.test(a) ? "err" : /flag|warn|redact/i.test(a) ? "warn" : "ok");

/** One passage over the page: its whole excerpt, score, source, origin and any screening verdict. */
function PassageModal({ p, onClose }: { p: Passage; onClose: () => void }) {
  return (
    <DrillModal
      title={p.title || p.id || "Untitled passage"}
      subtitle={[p.score === null ? "score not recorded" : `score ${p.score.toFixed(2)}`, p.source].filter(Boolean).join(" · ")}
      size="lg"
      onClose={onClose}
    >
      <div className="flex flex-col gap-3 p-4">
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-[12px]">
          <dt className="text-faint">Passage</dt>
          <dd className="font-mono text-[11px] break-words text-fg">{p.id || "—"}</dd>
          <dt className="text-faint">Source</dt>
          <dd className="text-fg">{p.source || "—"}</dd>
          <dt className="text-faint">Origin</dt>
          <dd className="min-w-0 break-words">
            {!p.origin ? (
              <span className="text-fg">—</span>
            ) : isWeb(p.origin) ? (
              <SafeLink href={p.origin} className="focusable rounded-sm font-mono text-[11px] text-dim hover:underline">
                {p.origin}
              </SafeLink>
            ) : (
              <span className="font-mono text-[11px] text-dim">{p.origin}</span>
            )}
          </dd>
          <dt className="text-faint">Screening</dt>
          <dd className="text-fg">
            {p.verdict ? (
              <span className="flex flex-wrap items-center gap-2">
                <Tag tone={verdictTone(p.verdict.action)}>{p.verdict.action}</Tag>
                {p.verdict.control && <Mono className="text-[11px] text-dim">{p.verdict.control}</Mono>}
                {p.verdict.reasons.length > 0 && <span className="text-[11.5px] text-dim">{p.verdict.reasons.join("; ")}</span>}
              </span>
            ) : (
              <span className="text-faint">No verdict recorded</span>
            )}
          </dd>
        </dl>
        {p.excerpt ? (
          <p className="max-w-[80ch] text-[13px] leading-[1.6] whitespace-pre-wrap text-mist">{p.excerpt}</p>
        ) : (
          <p className="text-[12px] text-faint">The entry holds no excerpt for this passage.</p>
        )}
      </div>
    </DrillModal>
  );
}

/** Sources and passages, without a frame: the body of the card, and of a retrieval row anywhere else. A passage opens over the page. */
export function RetrievalBody({ r, initial = 3 }: { r: Retrieval; initial?: number }) {
  const [all, setAll] = useState(false);
  const [opened, setOpened] = useState<Passage | null>(null);
  const shown = all ? r.passages : r.passages.slice(0, initial);
  const screened = r.passages.some((p) => p.verdict);
  // The ranking and the notes are not drawn; a NOT_CLEARED one still shows where to clear a model.
  const uncleared = [r.ranking, ...r.notes].some((t) => NOT_CLEARED.test(t));
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-col gap-1">
        <span className="text-[10.5px] font-medium text-faint">Sources consulted</span>
        {r.consulted.length === 0 ? (
          <span className="text-[11.5px] text-faint">Not recorded.</span>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {r.consulted.map((c, i) => (
              <li key={`${c.source}-${i}`} className="flex flex-wrap items-baseline gap-x-2 text-[11.5px]">
                <Status tone={c.ok ? (c.searched === "by wording only" ? "warn" : "ok") : leftOut(c) ? "warn" : "err"}>{c.ok ? "ok" : leftOut(c) ? "not searched" : "failed"}</Status>
                <span className="font-mono text-[11px] text-fg">{c.source || "unnamed source"}</span>
                {c.kind && <span className="text-[10.5px] text-faint">{c.kind}</span>}
                {/* Hits are shown whenever the entry counts them, beside an error too: a store can fail part-way and still have answered. */}
                {(c.ok || c.hits !== null) && <span className="tnum text-dim">{c.hits === null ? "hits not recorded" : `${c.hits} hit${c.hits === 1 ? "" : "s"}`}</span>}
                {c.ok && c.searched && <span className={c.searched === "by wording only" ? "text-warn" : "text-faint"}>searched {c.searched}</span>}
                {!c.ok && <span className={`min-w-0 break-words ${leftOut(c) ? "text-warn" : "text-err"}`}>{c.error || "no reason recorded"}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {(r.rerankModel || r.atClass || uncleared) && (
        <div className="flex flex-col gap-0.5 text-[11px] leading-[1.5]">
          {r.rerankModel && <span className="text-faint">Re-ranked by {r.rerankModel}</span>}
          {r.atClass && <span className="text-faint">Searched at {r.atClass}</span>}
          {uncleared && <ClearanceHint />}
        </div>
      )}
      <div className="flex flex-col gap-1">
        <span className="text-[10.5px] font-medium text-faint">
          Passages returned <span className="tnum">({r.passages.length})</span>
          {r.images > 0 && <span className="font-normal"> · {r.images} image{r.images === 1 ? "" : "s"} beside them</span>}
        </span>
        {r.passages.length === 0 ? (
          <span className="text-[11.5px] text-faint">No passage came back.</span>
        ) : (
          <ol className="flex flex-col divide-y divide-line/70 overflow-hidden rounded-md border border-line bg-surface">
            {shown.map((p, i) => (
              <li key={`${p.id}-${i}`} className="flex gap-2.5 px-2.5 py-1.5">
                <span className="tnum w-9 shrink-0 pt-px text-right font-mono text-[11px] text-fg" title="Score: 0 to 1 within its source, weighted by the source">
                  {p.score === null ? "—" : p.score.toFixed(2)}
                </span>
                <span className="flex min-w-0 grow flex-col gap-0.5">
                  <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                    <button type="button" onClick={() => setOpened(p)} className="focusable min-w-0 cursor-pointer truncate rounded-sm text-left text-[12px] font-medium text-fg hover:underline" title="Open the passage">
                      {p.title || p.id || "untitled"}
                    </button>
                    {p.source && <Tag>{p.source}</Tag>}
                    {p.verdict && (
                      <span title={[p.verdict.control, ...p.verdict.reasons].filter(Boolean).join(" · ") || undefined} className="inline-flex">
                        <Tag tone={verdictTone(p.verdict.action)}>screened: {p.verdict.action}</Tag>
                      </span>
                    )}
                  </span>
                  {p.origin &&
                    (isWeb(p.origin) ? (
                      <SafeLink href={p.origin} className="focusable min-w-0 truncate rounded-sm font-mono text-[10px] text-dim hover:underline">
                        {p.origin}
                      </SafeLink>
                    ) : (
                      <span className="min-w-0 truncate font-mono text-[10px] text-dim">{p.origin}</span>
                    ))}
                  {p.excerpt && (
                    <button type="button" onClick={() => setOpened(p)} className="focusable line-clamp-2 cursor-pointer rounded-sm text-left text-[11.5px] leading-[1.5] text-mist hover:text-fg" tabIndex={-1}>
                      {flat(p.excerpt)}
                    </button>
                  )}
                  {p.verdict && p.verdict.reasons.length > 0 && <span className="text-[10.5px] text-faint">{p.verdict.reasons.join("; ")}</span>}
                </span>
              </li>
            ))}
          </ol>
        )}
        {r.passages.length > initial && (
          <Button size="sm" variant="quiet" className="self-start" onClick={() => setAll(!all)}>
            {all ? "show fewer" : `show all ${r.passages.length}`}
          </Button>
        )}
        {!screened && r.passages.length > 0 && <span className="text-[10px] text-faint">No screening verdict recorded.</span>}
      </div>
      {opened && <PassageModal p={opened} onClose={() => setOpened(null)} />}
    </div>
  );
}

/** The card a retrieval call takes in the activity list, in place of the generic tool card. */
export function RetrievalCard({
  tool,
  r,
  tainted,
  raw,
  actions,
}: {
  tool: string;
  r: Retrieval;
  /** The result was marked untrusted: content authored outside the system. */
  tainted: boolean;
  /** The exact request and response, behind a click. */
  raw: ReactNode;
  actions?: ReactNode;
}) {
  /** The exact request and response open over the page. */
  const [showRaw, setShowRaw] = useState(false);
  const failed = r.consulted.filter((c) => !c.ok && !leftOut(c)).length;
  const skipped = r.consulted.filter(leftOut).length;
  const wordsOnly = r.consulted.some((c) => c.ok && c.searched === "by wording only");
  return (
    <div className="min-w-0 grow rounded-md border border-line bg-raise">
      <div className="flex flex-col gap-0.5 border-b border-line px-3 py-2">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Mono className="text-[11.5px] text-mist">{tool}</Mono>
          <span className="text-[10.5px] font-medium text-c2">retrieval</span>
          {tainted && <Tag tone="warn">untrusted content</Tag>}
          <span className="grow" />
          {failed > 0 && <Status tone="err">{failed} source{failed === 1 ? "" : "s"} failed</Status>}
          {skipped > 0 && <Status tone="warn">{skipped} not searched</Status>}
          {wordsOnly && <Status tone="warn">by wording only</Status>}
          <Mono className="text-[10.5px] text-ok">returned</Mono>
        </span>
        {r.query && (
          <span className="text-[12px] leading-[1.5] text-fg">
            <span className="text-faint">asked: </span>
            {r.query}
          </span>
        )}
      </div>
      <div className="flex flex-col gap-2 px-3 py-2.5">
        <RetrievalBody r={r} />
        <span className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="quiet" onClick={() => setShowRaw(true)}>
            view request and response
          </Button>
          {actions}
        </span>
        {showRaw && (
          <DrillModal title={tool} subtitle="The request and the response, as journalled" size="lg" onClose={() => setShowRaw(false)}>
            <div className="flex flex-col gap-3 p-4">{raw}</div>
          </DrillModal>
        )}
      </div>
    </div>
  );
}
