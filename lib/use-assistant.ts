"use client";

import { request } from "./api/shell";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { pageFor } from "./assistant";
import { ASSISTANT_ATTRIBUTE } from "./site";
import { onForget } from "./tab-memory";
import { answerOf, type Answer } from "./answer-blocks";

/**
 * The assistant's conversation, shared by the drawer (components/assistant.tsx)
 * and the full page (/ask).
 *
 * One store per browser tab, outside React: every `useAssistant()` reads the
 * same turns, so a question asked in the drawer keeps streaming when the person
 * opens the full page, and the drawer shows what was asked on the page. The
 * store is copied to `sessionStorage` under `saros.ask.v1` after each change,
 * so a reload keeps the conversation for the session. It is one person's: lib/tab-memory.ts drops it when they leave.
 *
 * A question is sent to `POST /api/assistant` with the conversation's words
 * (role and content only: tools, answers and cards stay in the browser) and the
 * page's path and title. The service streams `data:` frames: `{tool}` for each
 * read it makes, `{delta}` for the words, `{answer}` for the blocks, `{error}`
 * and `{done}`.
 */

/** A record or page opened from an answer, drawn inside the conversation under that answer. */
export interface TurnCard {
  href: string;
  label?: string;
}

export interface Turn {
  role: "user" | "assistant";
  content: string;
  /** The reads and layout steps the service took for this answer, by name, in order. */
  tools?: string[];
  answer?: Answer;
  error?: string;
  cards?: TurnCard[];
}

/** What `GET /api/assistant` says: whether a model is offered, which, or why not; and the reads the service may make for this person. */
export interface Availability {
  /** False until the service has answered (or the request failed). */
  checked: boolean;
  /** True when the service says it can answer. False while checking. */
  available: boolean;
  model: string | null;
  /** Why the assistant cannot answer: the service's reason, or why it could not be reached. Null while checking and when it can answer. */
  reason: string | null;
  reads: { name: string; description: string }[];
}

export interface AssistantChat {
  turns: Turn[];
  busy: boolean;
  availability: Availability;
  /** The sentence to show when the assistant cannot answer here (from `availability`), or null. */
  cannot: string | null;
  /** Send a question. Ignored while an answer is coming, when it is blank, or when the assistant cannot answer. */
  ask: (text: string) => void;
  /** Ask the last question again, dropping the failed answer and its question. */
  retry: () => void;
  /** Start a new conversation (the service keeps the record of this one). */
  reset: () => void;
  /** Take up an earlier exchange from the history: its question and answer become the conversation, and the next question follows them. */
  resume: (exchange: PastExchange) => void;
  /**
   * Draw a card for `href` under the answer at `turnIndex`. Opening the same href again keeps the one card: it takes
   * the new label (a gate's run, a use case) and is brought into view (`focus`).
   */
  openCard: (turnIndex: number, href: string, label?: string) => void;
  closeCard: (turnIndex: number, href: string) => void;
  /** The card last opened again, for the thread to bring into view: its turn, its href and a count that changes each time. */
  focus: { turn: number; href: string; n: number } | null;
}

/** What each read or layout step is called in the working row. */
export const TOOL_LABEL: Record<string, string> = {
  describe_platform: "Reading what Saros is",
  overview: "Reading the overview",
  agents: "Reading the agents",
  runs: "Reading the runs",
  run_record: "Reading a run record",
  approvals: "Reading the approval queue",
  attention: "Reading the attention queue",
  knowledge: "Reading the knowledge base",
  search_knowledge: "Searching the knowledge passages",
  connectors: "Reading the connectors",
  use_cases: "Reading the use cases",
  findings: "Reading the findings",
  acceptance: "Reading the acceptance records",
  applications: "Reading the applications",
  models: "Reading the models offered",
  audit_trail: "Reading the audit trail",
  show_tiles: "Laying out figures",
  show_table: "Laying out a table",
  show_bars: "Laying out bars",
  show_chart: "Drawing a chart",
  show_steps: "Listing steps",
  show_links: "Adding links",
  show_choices: "Offering choices",
  suggest_followups: "Suggesting questions",
};

export function toolLabel(name: string): string {
  return TOOL_LABEL[name] ?? name.replace(/_/g, " ");
}

/* ── the history: the person's own earlier exchanges ── */

/**
 * `GET /api/assistant/history`: the signed-in person's own exchanges, newest first, as the service keeps them in
 * `assistant_exchanges` (contracts/16 section 6: a person's own only; W-pipeline-30 serves it). Until the service
 * serves it the read answers 404/501 and the history says it is not available.
 */
export const HISTORY_PATH = "/api/assistant/history";

/** One earlier exchange: what was asked, on which page, and what came back (or why nothing did). */
export interface PastExchange {
  id: string;
  at: string;
  page: string;
  question: string;
  answer: string;
  outcome: "answered" | "declined" | "failed";
  /** Why it was declined or failed; "" when it was answered. */
  reason: string;
}

/**
 * The history answer, read defensively: `{items: [...], count, own: true}` (api/pipeline.md, the service's
 * `GET /api/assistant/history`); a row without a question is left out, never invented.
 */
export function historyOf(body: unknown): PastExchange[] {
  const rows = body && typeof body === "object" && Array.isArray((body as { items?: unknown }).items) ? (body as { items: unknown[] }).items : null;
  if (!rows) throw new Error(`GET ${HISTORY_PATH} answered without a list of exchanges`);
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  return rows.flatMap((r): PastExchange[] => {
    const o = r && typeof r === "object" ? (r as Record<string, unknown>) : null;
    if (!o || !text(o.question).trim()) return [];
    const outcome = o.outcome === "declined" || o.outcome === "failed" ? o.outcome : "answered";
    return [{ id: String(o.id ?? ""), at: text(o.at), page: text(o.page), question: text(o.question), answer: text(o.answer), outcome, reason: text(o.reason) }];
  });
}

/**
 * The questions offered while a person types: their own earlier questions first (newest first), then the page's
 * suggested ones, each holding what was typed (case aside) and not already the same text; at most `limit`, none for
 * fewer than two characters.
 */
export function suggestionsFor(draft: string, earlier: string[], suggested: string[], limit = 3): string[] {
  const q = draft.trim().toLowerCase();
  if (q.length < 2) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of [...earlier, ...suggested]) {
    const key = s.trim().toLowerCase();
    if (!key || key === q || seen.has(key) || !key.includes(q)) continue;
    seen.add(key);
    out.push(s.trim());
    if (out.length === limit) break;
  }
  return out;
}

/** An earlier exchange as the two turns of a conversation: the question, and the answer or the reason there was none. */
export function turnsOf(x: PastExchange): Turn[] {
  const reply: Turn = x.outcome === "answered" ? { role: "assistant", content: x.answer } : { role: "assistant", content: "", error: x.reason || (x.outcome === "declined" ? "The assistant declined this question." : "This question was not answered.") };
  return [{ role: "user", content: x.question }, reply];
}

/* ── the store ── */

const STORE = "saros.ask.v1";

/**
 * A lapsed sign-in at the identity-aware proxy: it answers a GET with a 302 to Google's sign-in page and a POST with a
 * 401 it made itself. fetch() cannot follow the 302 to another site (Safari says "Load failed"); asked with
 * `redirect: "manual"`, it returns an opaque redirect instead, which is read here as signed out.
 */
export const SIGNED_OUT = "Your sign-in to this console has expired. Reload the page to sign in again; this conversation is kept.";
const signedOut = (r: Response) => r.type === "opaqueredirect" || (r.status === 401 && r.headers.get("x-goog-iap-generated-response") === "true");
const KEEP = 30;

interface State {
  turns: Turn[];
  busy: boolean;
  availability: Availability;
  focus: { turn: number; href: string; n: number } | null;
}

const CHECKING: Availability = { checked: false, available: false, model: null, reason: null, reads: [] };
const SERVER: State = { turns: [], busy: false, availability: CHECKING, focus: null };
const INTERRUPTED = "This answer was interrupted when the page reloaded.";

let state: State = SERVER;
let loaded = false;
let controller: AbortController | null = null;
let checking: Promise<void> | null = null;
let lastCheck = 0;
/** The page is being left (a reload, another site): a fetch that fails now failed because of it. */
let leaving = false;
const listeners = new Set<() => void>();

function save(turns: Turn[]): void {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(turns.slice(-KEEP)));
  } catch {
    /* kept for this page only */
  }
}

/**
 * Change the store and tell its readers. The turns are written to sessionStorage with it, except for the frames of an
 * answer still streaming (`persist` false), which are written once when it ends, or when the page is left.
 */
function set(next: Partial<State>, persist = true): void {
  state = { ...state, ...next };
  if (persist && "turns" in next) save(state.turns);
  listeners.forEach((l) => l());
}

function patchLast(fn: (t: Turn) => Turn, persist = true): void {
  const turns = state.turns.slice();
  const i = turns.length - 1;
  if (i < 0 || turns[i].role !== "assistant") return;
  turns[i] = fn(turns[i]);
  set({ turns }, persist);
}

/** Leaving while an answer streams: what has arrived is kept, marked as interrupted, so it can be asked again. */
function onLeave(): void {
  leaving = true;
  if (!state.busy) return;
  const turns = state.turns.slice();
  const last = turns[turns.length - 1];
  if (last && last.role === "assistant" && !last.error) turns[turns.length - 1] = { ...last, error: INTERRUPTED };
  save(turns);
}

// The person left this tab: the conversation goes with them, and an answer still on its way is not waited for.
onForget(() => {
  controller?.abort();
  controller = null;
  set({ turns: [], busy: false, focus: null }, false);
});

if (typeof window !== "undefined") {
  // A reload cancels the reply's fetch before "pagehide" in some browsers: "beforeunload" comes first. Should the page
  // stay after all (another handler kept it), the flag drops again a moment later.
  window.addEventListener("beforeunload", () => {
    leaving = true;
    setTimeout(() => {
      leaving = false;
    }, 3000);
  });
  window.addEventListener("pagehide", onLeave);
  window.addEventListener("pageshow", () => {
    leaving = false;
  });
}

/** The saved conversation, read once per tab. A last answer left blank (the tab reloaded while it streamed) says so, so it can be asked again. */
function load(): void {
  if (loaded) return;
  loaded = true;
  let turns: Turn[] = [];
  try {
    const saved = sessionStorage.getItem(STORE);
    const parsed: unknown = saved ? JSON.parse(saved) : [];
    if (Array.isArray(parsed)) {
      // What an earlier release stored is read field by field, so nothing it left can break the thread.
      turns = parsed
        .filter((t): t is Turn => Boolean(t) && typeof t === "object" && (t.role === "user" || t.role === "assistant") && typeof t.content === "string")
        .map((t) => {
          const out: Turn = { role: t.role, content: t.content };
          if (Array.isArray(t.tools)) out.tools = t.tools.filter((x): x is string => typeof x === "string");
          if (typeof t.error === "string") out.error = t.error;
          if (Array.isArray(t.cards)) out.cards = t.cards.filter((c): c is TurnCard => Boolean(c) && typeof c.href === "string" && (c.label === undefined || typeof c.label === "string"));
          const a = t.answer ? answerOf(t.answer) : null;
          // answerOf reads the wire's names; what the console itself kept with the answer is carried over as it was.
          if (a) {
            const kept = t.answer as Partial<Answer>;
            out.answer = {
              ...a,
              refused: Array.isArray(kept.refused) ? kept.refused.filter((r) => Boolean(r) && typeof r.block === "string" && typeof r.reason === "string") : a.refused,
              replyFormat: typeof kept.replyFormat === "string" ? kept.replyFormat : a.replyFormat,
            };
          }
          return out;
        });
    }
  } catch {
    /* a fresh conversation */
  }
  const last = turns[turns.length - 1];
  if (last && last.role === "assistant" && !last.content && !last.answer && !last.error) {
    turns = [...turns.slice(0, -1), { ...last, error: INTERRUPTED }];
  }
  state = { ...state, turns };
}

/** The availability as `GET /api/assistant` answers it, or null for an answer without one. */
function availabilityOf(d: (Partial<Availability> & { error?: string }) | null): Availability | null {
  if (!d || typeof d.available !== "boolean") return null;
  return {
    checked: true,
    available: d.available,
    model: d.model ?? null,
    reason: d.available ? null : d.reason || "The assistant cannot answer on this deployment.",
    reads: Array.isArray(d.reads) ? d.reads : [],
  };
}

/**
 * The availability the page was rendered with, taken once: the first check of a page load reads it instead of asking
 * (contracts/11 P8). Later checks (the window comes back while the assistant cannot answer) ask the service.
 */
function renderedAvailability(): Availability | null {
  if (typeof document === "undefined") return null;
  const root = document.documentElement;
  const raw = root?.getAttribute(ASSISTANT_ATTRIBUTE);
  if (!raw) return null;
  root.removeAttribute(ASSISTANT_ATTRIBUTE);
  try {
    return availabilityOf(JSON.parse(raw) as Partial<Availability>);
  } catch {
    return null;
  }
}

function check(): void {
  if (checking || (state.availability.checked && state.availability.available)) return;
  lastCheck = Date.now();
  const rendered = renderedAvailability();
  if (rendered) {
    set({ availability: rendered }, false);
    return;
  }
  checking = request("/api/assistant", { cache: "no-store", redirect: "manual" })
    .then(async (r) => {
      if (signedOut(r)) throw new Error(SIGNED_OUT);
      const d = (await r.json().catch(() => null)) as (Partial<Availability> & { error?: string; phase?: number }) | null;
      if (!r.ok || !d) throw new Error(d?.error ? `${d.error}${d.error === "not built" && d.phase ? ` (phase ${d.phase})` : ""}` : `the server answered ${r.status}`);
      set({ availability: availabilityOf({ ...d, available: d.available === true })! }, false);
    })
    .catch((e: Error) =>
      set(
        {
          availability: {
            ...CHECKING,
            checked: true,
            reason: e.message === SIGNED_OUT ? SIGNED_OUT : `The assistant could not be reached: ${e.message || "the request did not reach the server"}`,
          },
        },
        false,
      ),
    )
    .finally(() => {
      checking = null;
    });
}

function subscribe(listener: () => void): () => void {
  if (!loaded) {
    load();
    // Tell the subscriber the store changed from the server's empty snapshot.
    queueMicrotask(() => listeners.forEach((l) => l()));
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => state;
const serverSnapshot = () => SERVER;

function cannotOf(a: Availability): string | null {
  return a.checked && !a.available ? a.reason || "The assistant cannot answer on this deployment." : null;
}

/** Send `text` after the turns in `base`, and read the answer's frames into the last turn. */
async function send(base: Turn[], text: string, page: { path: string; title: string }): Promise<void> {
  const q = text.trim();
  if (!q) return;
  const history: Turn[] = [...base, { role: "user", content: q }];
  controller?.abort();
  const ac = new AbortController();
  controller = ac;
  set({ turns: [...history, { role: "assistant", content: "", tools: [] }], busy: true });
  const live = () => controller === ac;
  const asked = Date.now();
  let frames = 0;
  try {
    const res = await request("/api/assistant", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: history.map((t) => ({ role: t.role, content: t.content })), page }),
      signal: ac.signal,
      redirect: "manual",
    });
    if (signedOut(res)) throw new Error(SIGNED_OUT);
    if (!res.ok || !res.body) {
      let msg = `The server answered ${res.status}.`;
      try {
        const j = (await res.json()) as { error?: unknown };
        if (j?.error) msg = String(j.error);
      } catch {
        /* keep the status */
      }
      throw new Error(msg);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!live()) return;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const line = chunk.split("\n").find((l) => l.startsWith("data:"));
        if (!line) continue;
        // `heartbeat` (seconds since asked) only keeps the connection open while the service works.
        let ev: { delta?: string; tool?: string; error?: string; done?: boolean; answer?: unknown; heartbeat?: number };
        try {
          ev = JSON.parse(line.slice(5));
        } catch {
          continue;
        }
        frames++;
        if (ev.tool) patchLast((t) => ({ ...t, tools: [...(t.tools ?? []), ev.tool!] }), false);
        if (ev.delta) patchLast((t) => ({ ...t, content: t.content + ev.delta }), false);
        if (ev.answer) {
          const a = answerOf(ev.answer);
          // Null for a text reply (nothing that looks like blocks): the words already arrived as deltas.
          if (a) patchLast((t) => ({ ...t, answer: a }), false);
        }
        if (ev.error) patchLast((t) => ({ ...t, error: ev.error }));
      }
    }
    if (live()) {
      const last = state.turns[state.turns.length - 1];
      if (last && last.role === "assistant" && !last.content && !last.answer && !last.error) {
        patchLast((t) => ({ ...t, error: "The service ended the reply without an answer." }));
      }
    }
  } catch (e) {
    const err = e as Error;
    if (err.name !== "AbortError" && live()) {
      const secs = Math.round((Date.now() - asked) / 1000);
      // A TypeError from fetch or the reader is the connection itself failing ("Load failed", "network error").
      const message = leaving
        ? INTERRUPTED
        : err instanceof TypeError
          ? `The connection to the service was lost ${frames ? "while the answer was being made" : "before the service replied"}${secs >= 1 ? `, ${secs} s after asking` : ""}. The browser said: ${err.message.replace(/\.$/, "")}.`
          : err.message || "The request did not reach the server.";
      patchLast((t) => ({ ...t, error: message }));
    }
  } finally {
    if (live()) {
      controller = null;
      // The answer's frames were kept in memory as they came; written once, now that it has ended.
      set({ busy: false, turns: state.turns });
    }
  }
}

function withCards(turnIndex: number, fn: (cards: TurnCard[]) => TurnCard[]): void {
  const t = state.turns[turnIndex];
  if (!t) return;
  const turns = state.turns.slice();
  turns[turnIndex] = { ...t, cards: fn(t.cards ?? []) };
  set({ turns });
}

/** The conversation and what can be done with it; every caller in the tab shares one. */
export function useAssistant(): AssistantChat {
  const s = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const pathname = usePathname() || "/";
  const title = pageFor(pathname).info.title;

  // Asked once; asked again when the window comes back or the network does, while the assistant cannot answer (a
  // passing failure would otherwise leave it shut for the life of the tab). At most every 20 s.
  useEffect(() => {
    check();
    const again = () => {
      if (!state.availability.available && Date.now() - lastCheck > 20_000) check();
    };
    window.addEventListener("focus", again);
    window.addEventListener("online", again);
    return () => {
      window.removeEventListener("focus", again);
      window.removeEventListener("online", again);
    };
  }, []);

  const cannot = cannotOf(s.availability);

  const ask = useCallback(
    (text: string) => {
      if (state.busy || cannotOf(state.availability) || !text.trim()) return;
      void send(state.turns, text, { path: pathname, title });
    },
    [pathname, title],
  );

  const retry = useCallback(() => {
    if (state.busy || cannotOf(state.availability)) return;
    const turns = state.turns;
    let idx = -1;
    for (let i = turns.length - 1; i >= 0; i--) {
      if (turns[i].role === "user") {
        idx = i;
        break;
      }
    }
    if (idx < 0) return;
    void send(turns.slice(0, idx), turns[idx].content, { path: pathname, title });
  }, [pathname, title]);

  const reset = useCallback(() => {
    controller?.abort();
    controller = null;
    set({ turns: [], busy: false, focus: null });
  }, []);

  const resume = useCallback((exchange: PastExchange) => {
    controller?.abort();
    controller = null;
    set({ turns: turnsOf(exchange), busy: false, focus: null });
  }, []);

  const openCard = useCallback((turnIndex: number, href: string, label?: string) => {
    if (typeof href !== "string" || !href) return;
    const t = state.turns[turnIndex];
    const there = t?.cards?.find((c) => c.href === href);
    if (!there) {
      withCards(turnIndex, (cards) => [...cards, label ? { href, label } : { href }]);
      return;
    }
    // Already open: it shows what was clicked now (a gate's run, a use case) and comes into view.
    if (label && label !== there.label) withCards(turnIndex, (cards) => cards.map((c) => (c.href === href ? { href, label } : c)));
    set({ focus: { turn: turnIndex, href, n: (state.focus?.n ?? 0) + 1 } }, false);
  }, []);

  const closeCard = useCallback((turnIndex: number, href: string) => {
    withCards(turnIndex, (cards) => cards.filter((c) => c.href !== href));
  }, []);

  return useMemo(
    () => ({ turns: s.turns, busy: s.busy, availability: s.availability, cannot, ask, retry, reset, resume, openCard, closeCard, focus: s.focus }),
    [s, cannot, ask, retry, reset, resume, openCard, closeCard],
  );
}
