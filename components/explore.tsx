"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, getJson, isAbort } from "@/lib/api/http";
import { UnavailableBlock } from "./shell/states";
import { WithheldLine, isWithheld, withheldIn } from "./access/withheld";
import { PageHeader } from "./section";
import { Skeleton } from "./loaders";
import { Button, Mono, Status, TableScroll, type Tone } from "./ui";
import { WINDOWS, WindowPick, type Win } from "./window-pick";
import { Card, ErrorLine, actorName, controlName, count, runHref } from "./observability-shared";
import { DrillLink, useDrill } from "./drill";
import { ExploreFrame, FILTERS, Timeline, VIEWS, ViewSwitch, pageChips, useAddress, type Address, type Bucket, type FacetView, type RailSection, type ViewId } from "./explore-parts";

/**
 * Explore: one place to filter and read everything the platform recorded.
 *
 * The page reads `GET /api/explore` with its own address: the window (or a
 * dragged span, `from` and `to`), the filters (`kind`, `agent`, `run`,
 * `control`, `outcome`, `person`) and the search (`q`) are the address's
 * parameters under the names the platform takes, so a copied link opens the
 * same query. The platform answers one page of entries newest first, the
 * total, the timeline's bars over the whole filtered set and the count
 * beside each filter; nothing here counts a record. A view (`view`) is a
 * preset of kinds, used while the address names no kind.
 */

/* ═══════════════════ shapes (mirror GET /api/explore) ═══════════════════ */

interface Entry {
  id: string;
  source: "journal" | "audit";
  run: string | null;
  seq: number | null;
  at: string;
  kind: string;
  entry_kind: string;
  node: string;
  agent: string;
  control: string;
  outcome: string;
  actor: string;
  starter: string;
  title: string;
  /** Content: `{"withheld": "needs replay.read"}` when the reader lacks `replay.read` (contracts/16 section 8). */
  detail: string | { withheld: string };
  tool: string;
  model: string;
  cost_usd: number | null;
  unpriced: boolean;
  tainted: boolean;
  ms: number | null;
}

interface ExplorePage {
  entries: Entry[];
  total: number;
  next: string | null;
  limit: number;
  timeline: { unit: string; size_s: number; from: string; to: string; points: { at: string; count: number; flagged: number }[] };
  facets: Record<string, { value: string; count: number }[]>;
  filters: Record<string, unknown>;
  visible: string;
  not_included: { what: string; why: string }[];
  basis: string;
  /** The list was cut to what the reader may see (contracts/16 section 6); absent from a service that does not scope it. */
  scoped?: boolean;
  /** The reader sees only their own runs: others may hold entries this answer does not count. */
  runs_hidden?: boolean;
}

/* ═══════════════════ words ═══════════════════ */

const KIND_WORD: Record<string, string> = {
  tool_call: "Tool call",
  model_call: "Model call",
  refusal: "Refusal",
  gate: "Gate",
  security: "Security event",
  operator: "Operator act",
  activity: "Activity",
  access: "Sign-in",
};
const KIND_TONE: Record<string, Tone> = { refusal: "err", security: "warn", operator: "warn", gate: "warn", tool_call: "run", model_call: "run" };

const OUTCOME_WORD: Record<string, string> = {
  ran: "Ran",
  refused: "Refused",
  failed: "Failed",
  open: "Open",
  opened: "Opened",
  approved: "Approved",
  answered: "Answered",
  priced: "Priced",
  unpriced: "No price",
  flagged: "Flagged",
  done: "Done",
};
const OUTCOME_TONE: Record<string, "ok" | "warn" | "err"> = {
  ran: "ok",
  refused: "err",
  failed: "err",
  open: "warn",
  opened: "warn",
  approved: "ok",
  answered: "ok",
  priced: "ok",
  unpriced: "warn",
  flagged: "warn",
  done: "ok",
};

const FACET_LABEL: Record<string, string> = { kind: "Kind", outcome: "Outcome", agent: "Agent", control: "Control", person: "Person", run: "Run" };

/** A filter value in words: kinds, outcomes, controls and attached agents by name; the raw value stays the filter's. */
function facetWord(id: string, value: string): string {
  if (id === "kind") return KIND_WORD[value] ?? value;
  if (id === "outcome") return OUTCOME_WORD[value] ?? value;
  if (id === "control") return controlName(value);
  if (id === "person") return actorName(value);
  return value;
}

/** An audit record's detail that is only the address it was asked at (`POST /api/...`): shown apart, small, not as prose. */
const ADDRESS_ONLY = /^(GET|POST|PUT|PATCH|DELETE) \/\S+$/;

const PAGE = 50;
const DEFAULT_WINDOW: Win = "7d";

const fmtMoney = (c: number) => (c === 0 ? "$0.00" : c < 0.01 ? `$${c.toFixed(4)}` : `$${c.toFixed(2)}`);
const fmtMs = (ms: number) => (ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });

/* ═══════════════════ the query ═══════════════════ */

/** The kinds read: the address's own, else the view's preset (none for everything). */
function kindsOf(address: Pick<Address, "all">, view: ViewId): string[] {
  const asked = address.all("kind");
  return asked.length ? asked : VIEWS.find((v) => v.id === view)!.kinds;
}

/** The address as the platform's query: the same parameter names, several values joined by commas. */
export function queryOf(address: Pick<Address, "all" | "one" | "span">, view: ViewId, win: Win): URLSearchParams {
  const q = new URLSearchParams();
  if (address.span) {
    q.set("from", new Date(address.span.from).toISOString());
    q.set("to", new Date(address.span.to).toISOString());
  } else q.set("window", win);
  for (const id of FILTERS) {
    const values = id === "kind" ? kindsOf(address, view) : address.all(id);
    if (values.length) q.set(id, values.join(","));
  }
  const words = address.one("q").trim();
  if (words) q.set("q", words);
  q.set("limit", String(PAGE));
  return q;
}

/** One page of `GET /api/explore`, through the shell's client (shared, cancelled with the page). */
export async function readPage(query: URLSearchParams, before: string | null): Promise<ExplorePage> {
  const q = new URLSearchParams(query);
  if (before) q.set("before", before);
  return getJson<ExplorePage>(`/api/explore?${q.toString()}`, {
    read: (b) => {
      if (!b || typeof b !== "object" || !Array.isArray((b as ExplorePage).entries)) throw new Error("GET /api/explore answered without its entries list");
      return b as ExplorePage;
    },
  });
}

/** A failure as the page holds it: the shell's ApiError, or a reader's own error turned into one. */
function failureOf(e: unknown): ApiError {
  return e instanceof ApiError ? e : new ApiError({ status: 0, method: "GET", path: "/api/explore", text: (e as Error)?.message || String(e), unavailable: false });
}

/** The page's title: Activity, or Security events on that view (api/console-ia.md section 1, row 4). */
export function exploreTitle(view: ViewId): string {
  return view === "security" ? "Security events" : "Activity";
}

/** "There are none": the reader's own cut says "None you can see" (contracts/16 section 6), else nothing matched. */
export function emptyLine(page: Pick<ExplorePage, "scoped" | "runs_hidden">): string {
  return page.scoped || page.runs_hidden ? "None you can see." : "Nothing recorded matches these filters.";
}

/** Wide enough for "Read again" with its spinner (measured in Chromium: 103 px in the console font, 101 px in Arial), so a read never resizes it. */
export const READ_AGAIN_WIDTH = "min-w-[112px]";

/** The pages read so far for one query: the first page again on "Read again" and whenever the query changes, the next one on "Show more". */
function usePages(query: string, tick: number) {
  const [state, setState] = useState<{ of: string; first: ExplorePage | null; rows: Entry[]; next: string | null; error: ApiError | null; loading: boolean }>({
    of: "",
    first: null,
    rows: [],
    next: null,
    error: null,
    loading: true,
  });
  const asked = useRef("");
  useEffect(() => {
    const mark = `${query}#${tick}`;
    asked.current = mark;
    setState((s) => ({ ...s, loading: true, error: null }));
    readPage(new URLSearchParams(query), null).then(
      (page) => asked.current === mark && setState({ of: query, first: page, rows: page.entries, next: page.next, error: null, loading: false }),
      (e) => !isAbort(e) && asked.current === mark && setState((s) => ({ ...s, of: query, first: s.of === query ? s.first : null, rows: s.of === query ? s.rows : [], error: failureOf(e), loading: false })),
    );
  }, [query, tick]);
  const more = useCallback(async () => {
    if (!state.next) return;
    const mark = asked.current;
    setState((s) => ({ ...s, loading: true }));
    try {
      const page = await readPage(new URLSearchParams(query), state.next);
      if (asked.current === mark) setState((s) => ({ ...s, rows: [...s.rows, ...page.entries], next: page.next, loading: false, error: null }));
    } catch (e) {
      if (!isAbort(e) && asked.current === mark) setState((s) => ({ ...s, loading: false, error: failureOf(e) }));
    }
  }, [query, state.next]);
  return { ...state, more };
}

/* ═══════════════════ the page ═══════════════════ */

function Explore() {
  const address = useAddress();
  const view: ViewId = VIEWS.find((v) => v.id === address.one("view"))?.id ?? "all";
  const win: Win = WINDOWS.find((w) => w.id === address.one("window"))?.id ?? DEFAULT_WINDOW;
  const [tick, setTick] = useState(0);
  const query = useMemo(() => queryOf(address, view, win).toString(), [address, view, win]);
  const { first, rows, next, error, loading, more } = usePages(query, tick);
  const kinds = kindsOf(address, view);
  const drill = useDrill();
  const openEntry = useCallback((e: Entry) => drill.open(<EntryDetail e={e} />, entryModal(e)), [drill]);

  /* A kind picked while the view's preset is in force starts from the preset. */
  const toggle = useCallback(
    (id: string, value: string) => {
      if (id === "kind" && !address.all("kind").length) {
        const preset = VIEWS.find((v) => v.id === view)!.kinds;
        address.set("kind", preset.includes(value) ? preset.filter((k) => k !== value) : [...preset, value]);
      } else address.toggle(id, value);
    },
    [address, view],
  );

  const facets: FacetView[] = useMemo(() => {
    if (!first) return [];
    return (["kind", "outcome", "agent", "control", "person", "run"] as const)
      .map((id) => {
        const chosen = id === "kind" ? kinds : address.all(id);
        const listed = first.facets[id] ?? [];
        // A value picked from a link that nothing carries now still shows, at zero, so it can be removed.
        const values = [...listed, ...chosen.filter((v) => !listed.some((l) => l.value === v)).map((value) => ({ value, count: 0 }))];
        return {
          id,
          label: FACET_LABEL[id],
          values: values.map((v) => ({
            value: v.value,
            label: facetWord(id, v.value),
            count: v.count,
            on: chosen.includes(v.value),
            tone: id === "outcome" ? OUTCOME_TONE[v.value] : undefined,
          })),
        };
      })
      .filter((f) => f.values.length > 0);
  }, [first, kinds, address]);
  const sections: RailSection[] = [{ facets }];
  const chips = [
    ...FILTERS.flatMap((id) => address.all(id).map((v) => ({ key: `${id}\u0000${v}`, label: `${FACET_LABEL[id]}: ${facetWord(id, v)}` }))),
    ...pageChips(address),
  ];

  const buckets: Bucket[] = useMemo(
    () => (first ? first.timeline.points.map((p) => ({ from: Date.parse(p.at), to: Date.parse(p.at) + first.timeline.size_s * 1000, total: p.count, flagged: p.flagged })) : []),
    [first],
  );
  const nouns: [string, string] = view === "tools" && !address.all("kind").length ? ["call", "calls"] : ["entry", "entries"];

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <PageHeader
        title={exploreTitle(view)}
        action={
          // Read again keeps one width while it reads (its spinner would widen it by 17 px), so the window pick beside it never
          // moves under a click made during a read (W3-access-ui-30: the pick shifted on each read and a click met "not stable").
          <span className="flex flex-wrap items-center gap-2" data-explore-actions>
            <span className="text-[11px] text-faint">{address.span ? "Window: the span dragged on the timeline" : "Window"}</span>
            <WindowPick value={win} onChange={address.window} inherited={Boolean(address.span)} />
            <Button size="sm" variant="solid" tone="neutral" loading={loading} className={READ_AGAIN_WIDTH} onClick={() => setTick((t) => t + 1)}>
              Read again
            </Button>
          </span>
        }
      >
        Filter and read everything the platform recorded.
      </PageHeader>

      <ViewSwitch value={view} onChange={address.go} />

      {error?.unavailable ? <UnavailableBlock error={error} what="Activity" /> : error && <ErrorLine what={first ? "Activity stopped answering" : "Activity could not be read"} message={error.text} />}

      {!first && !error && (
        <Card title="Entries" meta="reading…">
          <div className="p-4">
            <Skeleton lines={4} />
          </div>
        </Card>
      )}

      {first && (
        <ExploreFrame
          timeline={
            buckets.length > 0 ? (
              <Timeline buckets={buckets} step={first.timeline.size_s * 1000} span={address.span} onSpan={address.setSpan} nouns={nouns} flagNoun="refused or failed" title="When" />
            ) : null
          }
          sections={sections}
          address={{ ...address, toggle }}
          chips={chips}
          placeholder="Search entries"
          shown={`${count(first.total)} ${first.total === 1 ? "entry" : "entries"}`}
        >
          <Card
            title="Entries"
            meta={[
              `${count(first.total)} ${first.total === 1 ? "entry" : "entries"}, newest first`,
              first.visible === "every run" ? "" : `only ${first.visible}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          >
            {rows.length === 0 ? (
              <p className="px-4 py-6 text-[12px] text-faint">{first.total === 0 ? emptyLine(first) : "Reading…"}</p>
            ) : (
              <TableScroll stack stickyFirst className="af-list af-list-tall">
                <table className="w-full min-w-[740px] border-collapse text-[11.5px]">
                  <thead>
                    <tr className="border-b border-line text-left text-[10.5px] text-faint">
                      {["When", "Kind", "Outcome", "Agent · run", "Step", "What", "Control", "Who"].map((c, i) => (
                        <th key={c} className={`py-2 font-medium ${i === 0 ? "px-4" : "px-2"}`}>
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((e) => (
                      <EntryRow key={e.id} e={e} onOpen={openEntry} />
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            )}
            <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-2.5">
              <span className="text-[11px] text-faint">
                {count(rows.length)} of {count(first.total)} shown
              </span>
              <span className="grow" />
              {next && (
                <Button size="sm" variant="solid" tone="neutral" loading={loading} onClick={more}>
                  Show {Math.min(PAGE, first.total - rows.length)} more
                </Button>
              )}
            </div>
          </Card>
        </ExploreFrame>
      )}
      {drill.element}
    </div>
  );
}

/** The modal's header for an entry: its title, its kind, time and agent, and the run it belongs to as the page. */
function entryModal(e: Entry) {
  return {
    title: e.title || KIND_WORD[e.kind] || e.kind,
    subtitle: [KIND_WORD[e.kind] ?? e.kind, when(e.at), e.agent].filter(Boolean).join(" · "),
    href: e.run ? runHref(e.run, e.id) : undefined,
    size: "lg" as const,
  };
}

/** A click on a control inside a row (a link, a button) is the control's; a drag that selected text is not a click. */
function rowClick(ev: React.MouseEvent): boolean {
  if (ev.target instanceof Element && ev.target.closest("a, button, input, select, textarea, label")) return false;
  return !window.getSelection()?.toString();
}

/** One entry in full, from the row the page holds: every field the platform answered, "—" where it answered none. */
export function EntryDetail({ e }: { e: Entry }) {
  const cost = e.cost_usd !== null ? fmtMoney(e.cost_usd) : e.unpriced ? <span className="text-warn">no price set</span> : "unknown";
  const withheld = withheldIn(e);
  const detail = isWithheld(e.detail) ? "" : e.detail;
  const facts: [string, React.ReactNode][] = [
    ["When", new Date(e.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium" })],
    ["Kind", <span key="k" className="inline-flex items-center gap-2"><Status tone={KIND_TONE[e.kind] ?? "neutral"}>{KIND_WORD[e.kind] ?? e.kind}</Status>{e.entry_kind && e.entry_kind !== e.kind && <Mono className="text-[10.5px] text-faint">{e.entry_kind}</Mono>}</span>],
    ["Outcome", e.outcome ? <Status key="o" tone={OUTCOME_TONE[e.outcome] ?? "neutral"}>{OUTCOME_WORD[e.outcome] ?? e.outcome}</Status> : "—"],
    ["Recorded in", e.source === "audit" ? "the audit trail" : "the run's journal"],
    ["Agent", e.agent || "—"],
    [
      "Run",
      e.run ? (
        <DrillLink key="r" href={`/runs?id=${encodeURIComponent(e.run)}`} className="font-mono text-[11px] underline decoration-line-strong underline-offset-2">
          {e.run}
        </DrillLink>
      ) : (
        "—"
      ),
    ],
    ["Step", e.node ? <Mono key="s" className="text-[11px]">{e.node}</Mono> : "—"],
    ["Tool", e.tool ? <Mono key="t" className="text-[11px]">{e.tool}</Mono> : "—"],
    ["Model", e.model ? <Mono key="m" className="text-[11px]">{e.model}</Mono> : "—"],
    ["Control", e.control ? <span key="c" className="inline-flex flex-wrap items-baseline gap-2">{controlName(e.control)}<Mono className="text-[10.5px] text-faint">{e.control}</Mono></span> : "—"],
    ["Who", e.actor && e.starter && e.actor !== e.starter ? `${actorName(e.actor)}, on a run ${actorName(e.starter)} started` : actorName(e.actor || e.starter || "") || "—"],
    ["Duration", e.ms !== null ? fmtMs(e.ms) : "—"],
    ["Cost", cost],
    ["Entry", <Mono key="id" className="text-[11px] break-all">{e.id}{e.seq !== null ? ` · #${e.seq}` : ""}</Mono>],
  ];
  return (
    <div className="flex flex-col gap-4 p-4">
      {/* The title is the modal's; the detail, clamped to two lines in the row, is read here in full. */}
      {withheld && <WithheldLine />}
      {(detail || e.tainted) && (
        <div className="flex flex-col gap-1">
          {detail && <p className="text-[12px] leading-[1.55] break-words whitespace-pre-wrap text-mist">{detail}</p>}
          {e.tainted && <p className="text-[11.5px] text-warn">Derived from untrusted content.</p>}
        </div>
      )}
      <dl className="grid grid-cols-[minmax(96px,auto)_1fr] gap-x-4 gap-y-1.5 text-[12px] sm:grid-cols-[minmax(96px,auto)_1fr_minmax(96px,auto)_1fr]">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-faint">{k}</dt>
            <dd className="min-w-0 break-words text-fg">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function EntryRow({ e, onOpen }: { e: Entry; onOpen: (e: Entry) => void }) {
  const withheld = withheldIn(e);
  const detail = isWithheld(e.detail) ? "" : e.detail;
  const address = ADDRESS_ONLY.test(detail) ? detail : "";
  const what = detail && !address ? `${e.title} — ${detail}` : e.title;
  const figures = [e.ms !== null ? fmtMs(e.ms) : "", e.cost_usd !== null ? fmtMoney(e.cost_usd) : e.unpriced ? "no price set" : ""].filter(Boolean).join(" · ");
  const who = e.actor || e.starter;
  return (
    <tr
      tabIndex={0}
      aria-label={`${KIND_WORD[e.kind] ?? e.kind}: ${e.title}`}
      onClick={(ev) => rowClick(ev) && onOpen(e)}
      onKeyDown={(ev) => ev.key === "Enter" && ev.target === ev.currentTarget && onOpen(e)}
      className="focusable cursor-pointer border-b border-line align-top last:border-0 hover:bg-raise/40"
    >
      {/* Date and time may sit on two lines where the table is tight; each stays whole. */}
      <td className="px-4 py-2">
        <span className="tnum text-[11px] whitespace-nowrap text-dim">{when(e.at)}</span>
      </td>
      <td className="px-2 py-2 whitespace-nowrap">
        <Status tone={KIND_TONE[e.kind] ?? "neutral"}>{KIND_WORD[e.kind] ?? e.kind}</Status>
      </td>
      <td className="px-2 py-2 whitespace-nowrap">{e.outcome ? <Status tone={OUTCOME_TONE[e.outcome] ?? "neutral"}>{OUTCOME_WORD[e.outcome] ?? e.outcome}</Status> : <span className="text-faint">—</span>}</td>
      <td className="max-w-[220px] px-2 py-2 max-sm:max-w-none">
        {e.run ? (
          <DrillLink href={runHref(e.run, e.id)} title={entryModal(e).title} subtitle={entryModal(e).subtitle} size="lg" modal={() => <EntryDetail e={e} />} className="focusable flex min-w-0 flex-col rounded-sm hover:underline">
            <span className="text-fg max-sm:break-words sm:truncate" title={e.agent || undefined}>{e.agent || "a draft"}</span>
            <span className="font-mono text-[10px] text-faint max-sm:break-words sm:truncate" title={e.id}>{e.id}</span>
          </DrillLink>
        ) : (
          <span className="text-faint" title="Recorded in the audit trail, outside any run">—</span>
        )}
      </td>
      <td className="px-2 py-2">{e.node ? <Mono className="text-[10.5px] text-dim">{e.node}</Mono> : <span className="text-faint">—</span>}</td>
      <td className="max-w-[28ch] px-2 py-2 max-sm:max-w-none xl:max-w-[420px]">
        <span className="line-clamp-2 text-mist" title={address ? `${what} — ${address}` : what}>
          {what}
        </span>
        {address && <Mono className="block truncate text-[10px] text-faint">{address}</Mono>}
        {withheld && <WithheldLine compact />}
        {figures && <span className="text-[10.5px] text-faint">{figures}</span>}
        {e.tainted && <span className="ml-1 text-[10.5px] text-warn">derived from untrusted content</span>}
      </td>
      <td className="max-w-[200px] px-2 py-2 max-sm:max-w-none">{e.control ? <span className="line-clamp-2 text-dim" title={e.control}>{controlName(e.control)}</span> : <span className="text-faint">—</span>}</td>
      <td className="max-w-[180px] px-2 py-2 max-sm:max-w-none">
        {who ? (
          <span className="block text-dim max-sm:break-words sm:truncate" title={e.actor && e.starter && e.actor !== e.starter ? `${e.actor}, on a run ${e.starter} started` : who}>
            {actorName(who)}
          </span>
        ) : (
          <span className="text-faint">—</span>
        )}
      </td>
    </tr>
  );
}

export type { Entry, ExplorePage };

export function ExploreView() {
  return (
    <Suspense>
      <Explore />
    </Suspense>
  );
}
