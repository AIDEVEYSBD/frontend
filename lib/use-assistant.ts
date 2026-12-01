"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { pageFor } from "./assistant";
import { answerOf, type Answer } from "./answer-blocks";

/**
 * The assistant's conversation, shared by the drawer (components/assistant.tsx)
 * and the full page (/ask).
 *
 * One store per browser tab, outside React: every `useAssistant()` reads the
 * same turns, so a question asked in the drawer keeps streaming when the person
 * opens the full page, and the drawer shows what was asked on the page. The
 * turns are copied to `sessionStorage` under `af.ask.v1` after each change, so
 * a reload keeps the conversation for the session.
 *
 * A question is sent to `POST /api/assistant` with the conversation's words
 * (role and content only: steps, answers and cards stay in the browser), the
 * page's path and title, and the live facts that page has loaded (`facts`,
 * registered by the page through `usePageFacts`). The service streams `data:`
 * frames: `{tool}` for each read or layout step, `{delta}` for the words,
 * `{answer}` for the blocks, `{error}` and `{done}`.
 */

/* ── page facts: a small store pages write to and every question reads ── */

let facts: Record<string, unknown> = {};
let factsPath = "";

export function setPageFacts(path: string, next: Record<string, unknown>): void {
  facts = next;
  factsPath = path;
}

/** The facts registered for `path`, or none when the page that registered them is not the one asking. */
export function factsFor(path: string): Record<string, unknown> {
  return factsPath === path ? facts : {};
}

/** Register the live facts a page has loaded; cleared when the page unmounts. */
export function usePageFacts(next: Record<string, unknown> | null): void {
  const pathname = usePathname() || "/";
  const key = JSON.stringify(next);
  useEffect(() => {
    if (next) setPageFacts(pathname, next);
    return () => {
      if (factsPath === pathname) setPageFacts(pathname, {});
    };
    // The key stands for `next`: a page re-renders with a new object holding the same facts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, pathname]);
}

/* ── the conversation ── */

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

/** What `GET /api/assistant` says: whether a model is offered, which, or why not; and the reads it may make. */
export interface Availability {
  /** False until the service has answered (or the request failed). */
  checked: boolean;
  available: boolean;
  model: string | null;
  /** Why the assistant cannot answer. Null while checking and when it can answer. */
  reason: string | null;
  reads: { name: string; description: string }[];
}

export interface AssistantChat {
  turns: Turn[];
  busy: boolean;
  availability: Availability;
  /** The sentence to show when the assistant cannot answer here, or null. */
  cannot: string | null;
  /** Send a question. Ignored while an answer is coming, when it is blank, or when the assistant cannot answer. */
  ask: (text: string) => void;
  /** Ask the last question again, dropping the failed answer and its question. */
  retry: () => void;
  /** Start a new conversation. */
  reset: () => void;
  /** Draw a card for `href` under the answer at `turnIndex`; opening the same href again brings that card into view. */
  openCard: (turnIndex: number, href: string, label?: string) => void;
  closeCard: (turnIndex: number, href: string) => void;
  /** The card last opened again, for the thread to bring into view. */
  focus: { turn: number; href: string; n: number } | null;
}

/** What each read or layout step is called in the working row. */
export const TOOL_LABEL: Record<string, string> = {
  platform_status: "Reading the control pane",
  control_firings: "Reading control firings",
  controls: "Reading the control register",
  list_controls: "Reading the control register",
  knowledge_status: "Reading the knowledge base",
  search_knowledge: "Searching the knowledge passages",
  configuration: "Reading the configuration",
  pending_gates: "Reading the approval queue",
  approvals: "Reading the approval queue",
  run_record: "Reading a run record",
  list_runs: "Reading the runs",
  runs: "Reading the runs",
  list_workflows: "Reading the workflows",
  workflows: "Reading the workflows",
  finops: "Reading spend",
  spend: "Reading spend",
  evals: "Reading the eval suites",
  iam: "Reading identities",
  describe_platform: "Reading what Agent Factory is",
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
  const known = TOOL_LABEL[name];
  if (known) return known;
  const words = name.replace(/[_.]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Working";
}

/* ── the store ── */

const STORE = "af.ask.v1";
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

/** Change the store and tell its readers. Frames of an answer still streaming (`persist` false) are written once it ends. */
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

if (typeof window !== "undefined") {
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

/** The saved conversation, read once per tab and field by field, so nothing an earlier release stored can break the thread. */
function load(): void {
  if (loaded) return;
  loaded = true;
  let turns: Turn[] = [];
  try {
    const saved = sessionStorage.getItem(STORE);
    const parsed: unknown = saved ? JSON.parse(saved) : [];
    if (Array.isArray(parsed)) {
      turns = parsed
        .filter((t): t is Turn => Boolean(t) && typeof t === "object" && (t.role === "user" || t.role === "assistant") && typeof t.content === "string")
        .map((t) => {
          const out: Turn = { role: t.role, content: t.content };
          if (Array.isArray(t.tools)) out.tools = t.tools.filter((x): x is string => typeof x === "string");
          if (typeof t.error === "string") out.error = t.error;
          if (Array.isArray(t.cards)) out.cards = t.cards.filter((c): c is TurnCard => Boolean(c) && typeof c.href === "string" && (c.label === undefined || typeof c.label === "string"));
          const a = t.answer ? answerOf(t.answer) : null;
          if (a) {
            const kept = t.answer as Partial<Answer>;
            out.answer = { ...a, refused: Array.isArray(kept.refused) ? kept.refused.filter((r) => Boolean(r) && typeof r.block === "string" && typeof r.reason === "string") : a.refused };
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

function check(): void {
  if (checking || (state.availability.checked && state.availability.available)) return;
  lastCheck = Date.now();
  checking = fetch("/api/assistant", { cache: "no-store" })
    .then(async (r) => {
      const d = (await r.json().catch(() => null)) as (Partial<Availability> & { error?: string }) | null;
      if (!r.ok || !d) throw new Error(d?.error ? String(d.error) : `the server answered ${r.status}`);
      // A service that answers GET without saying otherwise can answer.
      const available = d.available !== false;
      set(
        {
          availability: {
            checked: true,
            available,
            model: d.model ?? null,
            reason: available ? null : d.reason || "The assistant cannot answer on this deployment.",
            reads: Array.isArray(d.reads) ? d.reads : [],
          },
        },
        false,
      );
    })
    .catch((e: Error) =>
      set({ availability: { ...CHECKING, checked: true, reason: `The assistant could not be reached: ${e.message || "the request did not reach the server"}` } }, false),
    )
    .finally(() => {
      checking = null;
    });
}

function subscribe(listener: () => void): () => void {
  if (!loaded) {
    load();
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
async function send(base: Turn[], text: string, page: { path: string; title: string; facts: Record<string, unknown> }): Promise<void> {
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
    const res = await fetch("/api/assistant", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: history.map((t) => ({ role: t.role, content: t.content })), page }),
      signal: ac.signal,
    });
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
        let ev: { delta?: string; tool?: string; error?: string; done?: boolean; answer?: unknown };
        try {
          ev = JSON.parse(line.slice(5));
        } catch {
          continue;
        }
        frames++;
        if (ev.tool) patchLast((t) => ({ ...t, tools: [...(t.tools ?? []), ev.tool!] }), false);
        // Once the answer is in, its text is the words: a delta after it would repeat them.
        if (ev.delta) patchLast((t) => (t.answer && t.answer.text ? t : { ...t, content: t.content + ev.delta }), false);
        if (ev.answer) {
          const a = answerOf(ev.answer);
          // The answer's text replaces the words streamed as deltas: they are the same words, and the answer is final.
          if (a) patchLast((t) => ({ ...t, answer: a, content: a.text || t.content }), false);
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
      const message = leaving
        ? INTERRUPTED
        : err instanceof TypeError
          ? `The connection to the service was lost ${frames ? "while the answer was being made" : "before the service replied"}${secs >= 1 ? `, ${secs} s after asking` : ""}.`
          : err.message || "The request did not reach the server.";
      patchLast((t) => ({ ...t, error: message }));
    }
  } finally {
    if (live()) {
      controller = null;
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

  // Asked once; asked again when the window or the network comes back while the assistant cannot answer. At most every 20 s.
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
      void send(state.turns, text, { path: pathname, title, facts: factsFor(pathname) });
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
    void send(turns.slice(0, idx), turns[idx].content, { path: pathname, title, facts: factsFor(pathname) });
  }, [pathname, title]);

  const reset = useCallback(() => {
    controller?.abort();
    controller = null;
    set({ turns: [], busy: false, focus: null });
  }, []);

  const openCard = useCallback((turnIndex: number, href: string, label?: string) => {
    if (typeof href !== "string" || !href) return;
    const t = state.turns[turnIndex];
    const there = t?.cards?.find((c) => c.href === href);
    if (!there) {
      withCards(turnIndex, (cards) => [...cards, label ? { href, label } : { href }]);
      return;
    }
    if (label && label !== there.label) withCards(turnIndex, (cards) => cards.map((c) => (c.href === href ? { href, label } : c)));
    set({ focus: { turn: turnIndex, href, n: (state.focus?.n ?? 0) + 1 } }, false);
  }, []);

  const closeCard = useCallback((turnIndex: number, href: string) => {
    withCards(turnIndex, (cards) => cards.filter((c) => c.href !== href));
  }, []);

  return useMemo(
    () => ({ turns: s.turns, busy: s.busy, availability: s.availability, cannot, ask, retry, reset, openCard, closeCard, focus: s.focus }),
    [s, cannot, ask, retry, reset, openCard, closeCard],
  );
}
