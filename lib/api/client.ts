import createClient from "openapi-fetch";
import type { components, paths } from "./backend";
import { request, sharedFetch } from "./shell";

/* The conventions for new code (shared GETs, abort on navigation, ApiError with the service's sentence, no retries). */
export { ApiError, errorFor, getBlob, getJson, isAbort, navigationSignal, request, sendJson, sendText, servesNothing, startNavigation, type Download, type GetOptions } from "./shell";

/**
 * The backend, from the console.
 *
 * `lib/api/backend.d.ts` types the typed client below. It was generated
 * from an earlier version of the service's OpenAPI and is kept by hand:
 * the service's /openapi.json lists its paths but not its answer shapes,
 * so regenerating from it would drop every type the screens name. Every
 * answer is also read defensively by the mapping functions in lib/api/*.
 * Every call here is same-origin: proxy.ts forwards every /api request to
 * BACKEND_ORIGIN with its headers unchanged, IAP's signed assertion among
 * them, so the browser never learns where the service lives.
 */

export type Schemas = components["schemas"];
export type RunRow = Schemas["RunRow"];
export type RunState = Schemas["RunState"];
export type JournalEntry = Schemas["JournalEntry"];
export type Suspension = Schemas["Suspension"];
export type ErrorBody = Schemas["ErrorBody"];
export type BudgetRefusal = Schemas["BudgetRefusal"];

/**
 * `fetch` is resolved on every call, never captured when this module loads:
 * the console's guard (components/shell/app-shell.tsx) wraps `window.fetch`
 * once the page is up, so a 401 from any door sends the person to sign in and
 * a 403 says what was refused, the same for a call through this client as for
 * a plain fetch. A test stubs the global the same way. A GET joins an
 * identical GET already in flight (lib/api/shell.ts `sharedFetch`).
 */
export const api = createClient<paths>({ baseUrl: "", credentials: "include", fetch: (request: Request) => sharedFetch(request) });

/**
 * A request's URL as the console's path when it is on the console's own
 * origin (`/api/keys?x=1`), else as given. A plain `fetch("/api/...")` names
 * the path already; the generated client sends a `Request`, whose URL the
 * browser has made absolute. The fetch guard in components/shell/app-shell.tsx reads
 * both through this.
 */
export function consolePath(url: string, origin: string = typeof window === "undefined" ? "" : window.location.origin): string {
  if (url.startsWith("/")) return url;
  try {
    const u = new URL(url);
    return origin && u.origin === origin ? `${u.pathname}${u.search}` : url;
  } catch {
    return url;
  }
}

/**
 * Whether a 401 or 403 the console's own service answered raises the shell's floating notice. A 401 always does: the
 * shell's guard owns it (contracts/12 §7), and one that asks for a new sign-in is `guardedFetch`'s own case. A 403 on a
 * write does: the dialog or button that sent it may close or move on before it can say why. A 403 on a read does not:
 * the page that asked draws it inline where its content would be (contracts/12 §7, the four states of
 * components/shell/states.tsx), so a notice would say it twice, and a read the person never asked for (a permission list
 * behind a form) would raise an alert out of context (W3-shell-V2-06). Sign-in answers (`/api/auth/*`) never raise it.
 */
export function refusalNotice(method: string, path: string, status: number): boolean {
  const read = ["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
  return (status === 401 || (status === 403 && !read)) && path.startsWith("/api/") && !path.startsWith("/api/auth/");
}

/**
 * Role-based access, the last line (installed once by components/shell/app-shell.tsx): `fetch` wrapped so that a
 * console API answer of 401 or 403 that asks for a new sign-in (`reauth`) sends the person to it, for any method, and a
 * refused write raises the notice with the service's sentence (`refusalNotice`). A 401 that asks for nothing, and a 403
 * that says the person's access was ended (`ended`), may mean the session is gone (signed out in another tab): `check` asks
 * the service who is here, which decides. The answer itself is returned
 * unchanged to whoever asked.
 */
export function guardedFetch(
  orig: typeof fetch,
  on: { reauth: () => void; denied: (sentence: string) => void; check?: () => void },
  origin?: string,
): typeof fetch {
  return async (input, init) => {
    const res = await orig(input, init);
    const url = consolePath(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, origin);
    const method = init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET");
    if ((res.status === 403 || res.status === 401) && url.startsWith("/api/") && !url.startsWith("/api/auth/")) {
      try {
        const j = (await res.clone().json()) as { error?: string; reauth?: boolean; ended?: boolean };
        if (!j.reauth && (res.status === 401 || j.ended)) on.check?.();
        if (j.reauth) on.reauth();
        else if (refusalNotice(method, url, res.status)) on.denied(j.error ?? "not permitted");
      } catch {
        /* not JSON: the page that asked shows the status */
      }
    }
    return res;
  };
}

/** What a failed answer is read from: its status, the address it came from and its headers, when the response carries them. */
export interface Answered {
  status: number;
  statusText?: string;
  url?: string;
  headers?: Headers;
}

/** The address an answer came from, as the console's path without its query. */
function addressOf(response: Answered | undefined, path?: string): string {
  const p = path ?? (response?.url ? consolePath(response.url) : "");
  return p.split("?")[0];
}

/** The sentence every "not built" answer becomes, wherever it was asked. `notBuiltDoorOf` reads it back. */
export function notBuiltText(method: string | undefined, path: string): string {
  return `not built yet: the platform answers 501 to ${method ? `${method} ` : ""}${path}`;
}

const NOT_BUILT_SENTENCE = /not built yet: the platform answers 501 to (?:(GET|POST|PUT|PATCH|DELETE) )?(\/[^\s,;)]*[^\s,;).])/;

/** The method and address a "not built" message names, or null when the message is another failure. */
export function notBuiltDoorOf(message: unknown): { method: string; path: string } | null {
  if (typeof message !== "string") return null;
  const m = NOT_BUILT_SENTENCE.exec(message);
  return m ? { method: m[1] ?? "", path: m[2] } : null;
}

/**
 * A failed answer in one line that names its status and its address.
 *
 * A 501 is the platform's "not built" and reads as `notBuiltText`. A body
 * with an `error` is the backend's own sentence, followed by the status and
 * the address. Anything else (a page, a proxy's plain text, an empty body)
 * means the backend did not answer the request, and says so with the status.
 * openapi-fetch hands back `error` as the parsed body when the status is
 * 4xx/5xx; the proxy's own refusals (401 sign in, 403 cross-origin) carry
 * the same `{error}` shape.
 */
export function errorText(error: unknown, response?: Answered, method?: string, path?: string): string {
  const at = addressOf(response, path);
  const where = [method, at].filter(Boolean).join(" ");
  if (response?.status === 501) return notBuiltText(method, at || "this address");
  let said = "";
  if (error && typeof error === "object" && "error" in error) {
    const e = (error as { error?: unknown }).error;
    if (typeof e === "string" && e) said = e;
  }
  // Its sentence is whole: who asked, for what, and where to answer it.
  if (said && (error as { code?: unknown }).code === "raise_waits") return said;
  if (said) return response ? `${said} (${response.status}${where ? ` from ${where}` : ""})` : said;
  if (response) return answeredWithout(error, response, where);
  // No answer at all: a plain message a caller passed in.
  if (typeof error === "string" && error.trim() && !error.trimStart().startsWith("<")) return error.slice(0, 300);
  return "the request failed";
}

/**
 * A failure for a reader outside the platform's operators: the sentence without the status and address `errorText` ends it with. An
 * address can hold a secret (the link of `/answer/<token>` does), so it is never on such a page.
 */
export function withoutAddress(message: string): string {
  return message
    .replace(/ \(\d{3}(?: from [A-Z]+ [^)]*)?\)$/, "")
    .replace(/\/api\/answer\/[^\s:)]+/g, "this link");
}

/**
 * A failed answer with no sentence of the service's in it. With the service's request id it is the service's own
 * answer and says so with the status. Without one it did not come from the service (lib/api/shell.ts `errorFor`, the
 * same rule): a gateway's 502/503/504 says where to look; anything else was refused before it reached Saros.
 */
function answeredWithout(error: unknown, response: Answered, where: string): string {
  const status = `${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
  const fromSaros = Boolean(response.headers?.get?.("x-request-id")) || Boolean(error && typeof error === "object" && !Array.isArray(error) && Object.keys(error).length > 0);
  if (fromSaros) return `the backend did not answer${where ? ` ${where}` : ""} (${status})`;
  if (response.status === 502 || response.status === 503 || response.status === 504) {
    return `nothing answered${where ? ` ${where}` : ""}: a gateway answered ${status} with no reason (the service at BACKEND_ORIGIN, or a proxy in front of the console, is down)`;
  }
  return `refused before reaching Saros (status ${status})${where ? ` on ${where}` : ""}`;
}

/* ═══════════════════ The run event stream ═══════════════════ */

/** The `end` frame: the run's settled state once the stream closes. */
export interface RunEnd {
  state: string;
  /** Why the run failed, or "" (also when the reader may not see it: then `withheld` is set). */
  error: string;
  /**
   * True when the service withheld the frame's `error` or `result` from this reader (contracts/16 §8); absent otherwise.
   * A flag, not the service's note, so a view that clears withheld content leaves no trace of it (access-ui's endView).
   */
  withheld?: true;
  result: Record<string, unknown>;
  suspension: Suspension | null;
}

export type RunEvent = { type: "entry"; entry: JournalEntry } | { type: "end"; end: RunEnd };

/**
 * The service's note when a content field was replaced by its withheld marker (`{"withheld": "<why>"}`, contracts/16
 * §8: a reader without `replay.read`), else null. Every decoder reads content fields through it, so a marker is never
 * turned into the text "[object Object]".
 */
export function withheldOf(v: unknown): string | null {
  const why = v && typeof v === "object" && !Array.isArray(v) ? (v as { withheld?: unknown }).withheld : undefined;
  return typeof why === "string" ? why : null;
}

/**
 * The end frame's `error` as text: a string as sent; "" for none or for a withheld marker (the frame's `withheld` flag
 * says so); any other shape (an object, a number) as its JSON, so an error the service sent in a shape this console does
 * not expect is still said, never dropped.
 */
function endErrorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error === null || error === undefined || withheldOf(error) !== null) return "";
  return JSON.stringify(error);
}

/**
 * One frame of `GET /api/runs/{id}/events` as a typed event, or null for a
 * frame that is not one (a stray message, malformed JSON). The backend
 * marks each entry with `type: "entry"` as the CLI's JSONL does; the field
 * is dropped here because the event name already says it.
 */
export function decodeRunEvent(event: string, data: string): RunEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;
  if (event === "entry") {
    if (typeof obj.kind !== "string" || typeof obj.id !== "string") return null;
    const { type: _type, ...entry } = obj;
    void _type;
    return { type: "entry", entry: { ...entry, t: Number(entry.t ?? 0) } as JournalEntry };
  }
  if (event === "end") {
    return {
      type: "end",
      end: {
        state: String(obj.state ?? "unknown"),
        // A withheld error (`{"withheld": "needs replay.read"}`) is not text: it reads "" and `withheld` says so.
        error: endErrorText(obj.error),
        ...(withheldOf(obj.error) !== null || withheldOf(obj.result) !== null ? { withheld: true as const } : {}),
        result: obj.result && typeof obj.result === "object" ? (obj.result as Record<string, unknown>) : {},
        suspension: obj.suspension && typeof obj.suspension === "object" ? (obj.suspension as Suspension) : null,
      },
    };
  }
  return null;
}

export interface RunEventHandlers {
  onEntry: (entry: JournalEntry) => void;
  onEnd: (end: RunEnd) => void;
  /** The stream could not be opened or was lost for good; the run itself may still be going. The message names the status. */
  onError?: (message: string) => void;
  /** The connection dropped and the browser is trying again (true), or it is back (false). */
  onReconnecting?: (reconnecting: boolean) => void;
  /** A frame arrived that could not be read; the running count of such frames. */
  onDropped?: (count: number) => void;
}

/**
 * Follow a run: replay from the start, then live, until `end`.
 *
 * An EventSource reconnects on its own when a proxy drops the connection,
 * and the backend answers every (re)connection with the whole journal so
 * far, so entries are deduplicated by id here. The caller is told while the
 * browser is reconnecting, told how many frames could not be read, and told
 * when the stream is lost for good, with the status the address answered.
 * The stream is closed on `end`: the backend closes its side then, and an
 * EventSource left open would reconnect and replay forever.
 *
 * Returns the function that closes the stream; call it on unmount.
 */
export function subscribeRunEvents(runId: string, handlers: RunEventHandlers): () => void {
  const url = `/api/runs/${encodeURIComponent(runId)}/events`;
  const es = new EventSource(url, { withCredentials: true });
  const seen = new Set<string>();
  let closed = false;
  let dropped = 0;
  let reconnecting = false;
  const close = () => {
    if (closed) return;
    closed = true;
    es.close();
  };
  const drop = () => {
    dropped += 1;
    handlers.onDropped?.(dropped);
  };
  es.onopen = () => {
    if (!reconnecting) return;
    reconnecting = false;
    handlers.onReconnecting?.(false);
  };
  es.addEventListener("entry", (ev) => {
    const decoded = decodeRunEvent("entry", (ev as MessageEvent<string>).data);
    if (!decoded || decoded.type !== "entry") return drop();
    if (seen.has(decoded.entry.id)) return;
    seen.add(decoded.entry.id);
    handlers.onEntry(decoded.entry);
  });
  es.addEventListener("end", (ev) => {
    const decoded = decodeRunEvent("end", (ev as MessageEvent<string>).data);
    close();
    if (decoded && decoded.type === "end") handlers.onEnd(decoded.end);
    else {
      drop();
      handlers.onError?.(`the live stream for run ${runId} ended with a closing frame that could not be read`);
    }
  });
  // A frame under no event name the console knows is counted, never silently passed over.
  es.onmessage = () => drop();
  es.onerror = () => {
    if (closed) return;
    // CONNECTING: the browser is retrying on its own. Say so until it is back.
    if (es.readyState !== EventSource.CLOSED) {
      if (!reconnecting) {
        reconnecting = true;
        handlers.onReconnecting?.(true);
      }
      return;
    }
    // CLOSED: the address refused (401, 404, 5xx, not an event stream) and nothing more will come. Ask it once more for its status.
    closed = true;
    if (reconnecting) handlers.onReconnecting?.(false);
    const ctl = new AbortController();
    request(url, { credentials: "include", cache: "no-store", signal: ctl.signal })
      .then((r) => {
        ctl.abort();
        handlers.onError?.(r.ok ? `the live stream for run ${runId} closed and the browser stopped retrying (GET ${url} answers ${r.status})` : `the live stream for run ${runId} was lost: GET ${url} answered ${r.status}`);
      })
      .catch(() => handlers.onError?.(`the live stream for run ${runId} was lost: GET ${url} did not answer`));
  };
  return close;
}
