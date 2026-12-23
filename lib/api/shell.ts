/**
 * The console's one way to ask the service, for code written from the rebuild on.
 *
 *   getJson<T>(path, { read?, signal?, scope? })   a GET; identical GETs in flight share one request
 *   sendJson<T>(method, path, body?, { signal? })  a write; never shared, never retried
 *   sendText<T>(method, path, text, contentType)   a write whose body is not JSON (a CSV import)
 *   getBlob(path, { signal?, scope? })              a download: Blob, type and the Content-Disposition file name
 *   request(path, init?)                            fetch's own shape, for the layers that read the Response themselves
 *   ApiError                                        every failure, with the service's own sentence
 *
 * Conventions (abb-tools/rebuild/api/console-ia.md section 4):
 * - Same origin, `cache: "no-store"`, credentials included: proxy.ts forwards every /api request to the service
 *   with IAP's signed assertion, so the browser never learns where the service lives.
 * - De-duplication: a GET to an address that is already in flight joins that request instead of sending another.
 *   Each caller reads its own copy of the answer. Each caller may abort on its own; the request itself is cancelled
 *   only when every caller has gone. The typed client (`api`, lib/api/client.ts) shares GETs the same way.
 * - Abort on navigation: a GET is bound to the page that asked (scope "page", the default). The shell calls
 *   `startNavigation()` when the path changes, which aborts what the previous page still had in flight. A read that
 *   outlives pages (the session, the approvals badge) passes scope "app".
 * - No silent retries here. A failure is thrown once, as an ApiError, and the page shows it with the action of
 *   contracts/12-console.md section 7. The one exception lives in useResource (components/shell/resource.ts): a busy
 *   answer (429/503 with Retry-After) is retried once, visibly ("Busy, retrying in N s"), then left to Try again.
 * - An abort is never an error a person sees: it rejects with a DOMException named "AbortError", which
 *   `isAbort` recognises, and the data hooks (components/shell/resource.ts) drop it.
 */

import { installIdle } from "../idle";

installIdle();

/** The sentence the service answers for an address it does not have (agentfactory/api/app.py, its 404 handler). */
const NO_ADDRESS = /^this service has no address /;

/** The sentence the service answers for a method an address does not take (agentfactory/api/app.py, its 405 handler). */
const DOES_NOT_TAKE = / does not take (GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/;

/** The router's own body from a service without those handlers: FastAPI's bare `{"detail": "Not Found"}` or `"Method Not Allowed"`. */
function routerDetail(body: unknown, status: number): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const keys = Object.keys(body);
  const detail = (body as { detail?: unknown }).detail;
  return keys.length === 1 && ((status === 404 && detail === "Not Found") || (status === 405 && detail === "Method Not Allowed"));
}

/**
 * Whether an answer of Saros's says the address (or this method on it) is not served: 501; 404 "this service has no
 * address"; 405 "<path> does not take <METHOD>"; or the router's bare 404/405 body. Every other 404 is a real "not
 * found" (the service named what is missing), and every other 405 an error. One rule for every console page
 * (console-ia.md section 4).
 */
export function servesNothing(status: number, said: string, body: unknown): boolean {
  if (status === 501) return true;
  if (status === 404) return NO_ADDRESS.test(said) || routerDetail(body, 404);
  if (status === 405) return DOES_NOT_TAKE.test(said) || routerDetail(body, 405);
  return false;
}

/** A failed answer from the service, or no answer at all (status 0). */
export class ApiError extends Error {
  readonly status: number;
  readonly method: string;
  readonly path: string;
  /** What a person reads: the service's own `error` sentence, or a plain sentence naming the status and address. */
  readonly text: string;
  /** The address is not served by this service yet (`servesNothing`): 501, 404 "no address", 405 "does not take", or the router's bare body. */
  readonly unavailable: boolean;
  /** The parsed body, when there was one. */
  readonly body: unknown;
  /** The service's machine-readable code (`code` in the body), when it gave one. */
  readonly code?: string;
  /** The permission a 403 names (`needs` in the body), when it named one. */
  readonly needs?: string;
  /** Seconds the service asked the caller to wait (`Retry-After`, on 429 and 503). Shown while the one visible retry waits. */
  readonly retryAfterS?: number;
  /** The service's request id (`x-request-id`), for matching the answer to the service's log. */
  readonly requestId?: string;
  /**
   * The answer did not come from Saros: it carries none of Saros's error shape (no `error` sentence, no request id),
   * so something in between (the identity proxy, a load balancer, the console's own proxy) refused it.
   */
  readonly intermediary: boolean;

  constructor(init: {
    status: number;
    method: string;
    path: string;
    text: string;
    unavailable: boolean;
    body?: unknown;
    code?: string;
    needs?: string;
    retryAfterS?: number;
    requestId?: string;
    intermediary?: boolean;
  }) {
    super(init.text);
    this.name = "ApiError";
    this.status = init.status;
    this.method = init.method;
    this.path = init.path;
    this.text = init.text;
    this.unavailable = init.unavailable;
    this.body = init.body;
    this.code = init.code;
    this.needs = init.needs;
    this.retryAfterS = init.retryAfterS;
    this.requestId = init.requestId;
    this.intermediary = init.intermediary ?? false;
  }
}

/**
 * Any failure as an ApiError: an ApiError as it is; anything else (a reader that threw on a malformed answer, a bug in
 * a sender) as status 0 with one sentence, the same for a read and for an action. The method and address, when the
 * caller knows them, are kept on the error, not in the sentence.
 */
export function asApiError(e: unknown, method = "", path = ""): ApiError {
  if (e instanceof ApiError) return e;
  const why = (e as Error)?.message || String(e ?? "") || "no reason given";
  return new ApiError({ status: 0, method, path, text: `The answer could not be read (${why}).`, unavailable: false });
}

/** Whether a rejection is an abort (navigation, unmount, a newer request), which is never shown. */
export function isAbort(e: unknown): boolean {
  return e instanceof DOMException ? e.name === "AbortError" : Boolean(e && typeof e === "object" && (e as { name?: string }).name === "AbortError");
}

function abortError(): DOMException {
  return new DOMException("The request was cancelled", "AbortError");
}

/** A string field of a JSON body, trimmed, when it is there and not blank. */
function field(body: unknown, name: string): string | undefined {
  if (body && typeof body === "object" && name in body) {
    const v = (body as Record<string, unknown>)[name];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

/** `Retry-After` as whole seconds; an HTTP date or anything unreadable is left out rather than guessed. */
function retryAfter(headers: Headers | undefined): number | undefined {
  const v = headers?.get("retry-after")?.trim();
  return v && /^\d+$/.test(v) ? Number(v) : undefined;
}

/**
 * The ApiError for an answer that was not 2xx. The text is the service's own `error` sentence; without one, a plain
 * sentence naming the status and the address. 501, and 404 with the service's "no address" sentence, mean the
 * address is not served yet (`unavailable`): every other 404 is a real "not found" and keeps the service's sentence.
 *
 * An answer with none of Saros's error shape was refused before it reached Saros (CONTRACTS.md section 6.1): it says
 * so, and is never read as Saros's own error or as "not available on this service yet". Saros's shape is an
 * `x-request-id` header or a JSON object body (an `error` sentence, a `request_id`, or another field: the session's
 * 401 answers `reason` only); the identity proxy and load balancers answer HTML or plain text.
 */
/** The service names a permission by its code; `iam` is read as what people call it. */
export const plainPermission = (said: string): string => said.replace(/\bthe ['"]?iam['"]? permission\b/g, "access admin rights");

export function errorFor(method: string, path: string, status: number, statusText: string, body: unknown, headers?: Headers): ApiError {
  const at = `${method} ${path.split("?")[0]}`;
  const said = plainPermission(field(body, "error") ?? field(body, "reason") ?? "");
  const needs = field(body, "needs");
  const code = field(body, "code");
  const requestId = headers?.get("x-request-id") ?? field(body, "request_id");
  const jsonObject = Boolean(body && typeof body === "object" && !Array.isArray(body) && Object.keys(body).length > 0);
  const intermediary = !requestId && !jsonObject;
  const unavailable = !intermediary && servesNothing(status, said, body);
  let text: string;
  if (intermediary) text = `Refused before reaching Saros (status ${status}${statusText ? ` ${statusText}` : ""}) on ${at}.`;
  else if (unavailable) text = `Not available on this service yet: ${at} answers ${status}.`;
  else if (said) text = said;
  else if (status === 403 && needs) text = needs === "iam" ? "You need access admin rights for this." : `You need the "${needs}" permission for this.`;
  else if (typeof body === "string" && body.trim() && !body.trimStart().startsWith("<")) text = `${body.trim().slice(0, 300)} (${status} from ${at})`;
  else text = `The service did not answer ${at} (${status}${statusText ? ` ${statusText}` : ""}).`;
  return new ApiError({ status, method, path, text, unavailable, body, code, needs, retryAfterS: retryAfter(headers), requestId, intermediary });
}

/* ═══════════════════ navigation scope ═══════════════════ */

let navigation = new AbortController();
let navigationPath: string | null = null;

/**
 * A new page: abort what the previous one still had in flight. Called by the shell with the new path; a second
 * call with the same path does nothing, so it is safe to call from a render or an effect that runs twice.
 */
export function startNavigation(pathname: string): void {
  if (pathname === navigationPath) return;
  const first = navigationPath === null;
  navigationPath = pathname;
  if (first) return;
  navigation.abort();
  navigation = new AbortController();
}

/** The signal of the page now open. */
export function navigationSignal(): AbortSignal {
  return navigation.signal;
}

/* ═══════════════════ shared GETs ═══════════════════ */

interface Shared {
  response: Promise<Response>;
  controller: AbortController;
  callers: number;
  settled: boolean;
}

const inFlight = new Map<string, Shared>();

/** How many GETs are in flight now (for tests and diagnostics). */
export function inFlightCount(): number {
  return inFlight.size;
}

async function readBody(r: Response): Promise<unknown> {
  const text = await r.text();
  if (!text) return null;
  const type = r.headers.get("content-type") ?? "";
  if (type.includes("json")) {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }
  return text;
}

/**
 * Resolve or reject `p` for this caller, or reject with an abort as soon as one of `signals` fires. The listeners
 * are removed once `p` settles, so a long-lived signal (the page's navigation) does not collect one per request.
 */
function untilAborted<T>(p: Promise<T>, signals: AbortSignal[], onAbort: () => void): Promise<T> {
  if (signals.some((s) => s.aborted)) {
    onAbort();
    return Promise.reject(abortError());
  }
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      done();
      onAbort();
      reject(abortError());
    };
    const done = () => signals.forEach((s) => s.removeEventListener("abort", abort));
    signals.forEach((s) => s.addEventListener("abort", abort, { once: true }));
    p.then(
      (v) => {
        done();
        resolve(v);
      },
      (e) => {
        done();
        reject(e);
      },
    );
  });
}

/**
 * One GET per key in flight, shared by every caller. Each caller gets its own copy of the response (`clone`), so
 * each reads the body itself; the shared original is never read. A caller whose signal fires leaves with an abort;
 * the request is cancelled when the last caller has left before the answer came.
 */
async function sharedGet(key: string, start: (signal: AbortSignal) => Promise<Response>, signals: AbortSignal[]): Promise<Response> {
  if (signals.some((x) => x.aborted)) throw abortError();
  let entry = inFlight.get(key);
  if (!entry) {
    const controller = new AbortController();
    const made: Shared = { controller, callers: 0, settled: false, response: Promise.resolve(new Response()) };
    made.response = start(controller.signal).finally(() => {
      made.settled = true;
      if (inFlight.get(key) === made) inFlight.delete(key);
    });
    // A request every caller has left must not leave an unhandled rejection behind it.
    made.response.catch(() => {});
    inFlight.set(key, made);
    entry = made;
  }
  const shared = entry;
  shared.callers += 1;
  let left = false;
  const leave = () => {
    if (left) return;
    left = true;
    shared.callers -= 1;
    if (shared.callers <= 0 && !shared.settled) {
      if (inFlight.get(key) === shared) inFlight.delete(key);
      shared.controller.abort();
    }
  };
  try {
    const r = await untilAborted(shared.response, signals, leave);
    return r.clone();
  } finally {
    if (!left) {
      left = true;
      shared.callers -= 1;
    }
  }
}

/**
 * The fetch the typed client (`api` in lib/api/client.ts) uses: a GET joins an identical GET in flight, anything
 * else goes as it is. Bound only to the request's own signal, never to the page's navigation: older components that
 * outlive a page (the assistant's cards) read through it and must not see an abort they did not ask for.
 */
export function sharedFetch(request: Request): Promise<Response> {
  if (request.method !== "GET") return globalThis.fetch(request);
  const signals = request.signal ? [request.signal] : [];
  return sharedGet(keyOf(request.url), (signal) => globalThis.fetch(new Request(request, { signal })), signals);
}

/**
 * A raw call through the shell, for the data layers that read the Response themselves (lib/api/l2..l9 and the older
 * hooks): the one place besides getJson, sendJson, sendText, getBlob and openStream that calls fetch. Same arguments as
 * fetch with a path. A plain GET (no headers, no redirect rule of its own) joins an identical GET in flight, as
 * getJson's do; anything else goes as it is. Like `sharedFetch`, it is bound only to the caller's own signal, never to
 * the page's navigation: those callers do not expect an abort they did not ask for.
 */
export function request(path: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET" || init.headers !== undefined || init.redirect !== undefined || init.body != null) return globalThis.fetch(path, init);
  const signals = init.signal ? [init.signal] : [];
  return sharedGet(keyOf(path), (signal) => globalThis.fetch(path, { ...init, signal }), signals);
}

/**
 * The key two GETs share by: the address made absolute against the page, so `/api/x` asked by `getJson` and
 * `http://host/api/x` asked by the typed client are one request.
 */
function keyOf(url: string): string {
  const origin = typeof location === "undefined" ? "http://console.invalid" : location.origin;
  try {
    return `GET ${new URL(url, origin).href}`;
  } catch {
    return `GET ${url}`;
  }
}

export interface GetOptions<T> {
  /** Turns the parsed body into what the caller wants; a throw here is the caller's own, not shared. */
  read?: (body: unknown) => T;
  /** The caller's own signal (unmount, a newer request). */
  signal?: AbortSignal;
  /** "page" (default): aborted when the person moves to another page. "app": lives until its own signal fires. */
  scope?: "page" | "app";
}

/**
 * GET a JSON answer. Shares an identical request already in flight; throws ApiError for any answer that is not
 * 2xx and for no answer at all; rejects with an abort when the caller's signal or the page's navigation fires.
 */
export async function getJson<T = unknown>(path: string, opts: GetOptions<T> = {}): Promise<T> {
  const signals = [opts.signal, opts.scope === "app" ? undefined : navigationSignal()].filter((x): x is AbortSignal => Boolean(x));
  let r: Response;
  let body: unknown;
  try {
    r = await sharedGet(keyOf(path), (signal) => globalThis.fetch(path, { method: "GET", credentials: "include", cache: "no-store", signal }), signals);
    body = await readBody(r);
  } catch (e) {
    if (isAbort(e)) throw e;
    throw new ApiError({ status: 0, method: "GET", path, text: `The service did not answer GET ${path.split("?")[0]} (${(e as Error)?.message || "no connection"}).`, unavailable: false });
  }
  if (r.status < 200 || r.status >= 300) throw errorFor("GET", path, r.status, r.statusText, body, r.headers);
  return opts.read ? opts.read(body) : (body as T);
}

/** One request, read once: the parsed body, or an ApiError naming the method and address. A rejection with no answer is status 0. */
async function once(method: string, path: string, init: RequestInit): Promise<{ r: Response; body: unknown }> {
  let r: Response;
  try {
    r = await globalThis.fetch(path, { credentials: "include", cache: "no-store", ...init, method });
  } catch (e) {
    if (isAbort(e)) throw e;
    throw new ApiError({ status: 0, method, path, text: `The service did not answer ${method} ${path.split("?")[0]} (${(e as Error)?.message || "no connection"}).`, unavailable: false });
  }
  if (r.status >= 200 && r.status < 300) return { r, body: undefined };
  let body: unknown;
  try {
    body = await readBody(r);
  } catch (e) {
    if (isAbort(e)) throw e;
    body = null;
  }
  throw errorFor(method, path, r.status, r.statusText, body, r.headers);
}

/**
 * A write whose body is not JSON (a CSV import, a document): the content type and body go as given. Never shared,
 * never retried; the answer is read as JSON when it is JSON, else as text. Failures are ApiErrors, as for sendJson.
 */
export async function sendText<T = unknown>(method: "POST" | "PUT" | "PATCH", path: string, body: string | Blob, contentType: string, opts: { signal?: AbortSignal; read?: (body: unknown) => T } = {}): Promise<T> {
  const { r } = await once(method, path, { signal: opts.signal, headers: { "content-type": contentType }, body });
  let answer: unknown;
  try {
    answer = await readBody(r);
  } catch (e) {
    if (isAbort(e)) throw e;
    throw new ApiError({ status: 0, method, path, text: `The answer from ${method} ${path.split("?")[0]} could not be read (${(e as Error)?.message || "unknown"}).`, unavailable: false });
  }
  return opts.read ? opts.read(answer) : (answer as T);
}

/** A download: the bytes as a Blob with the server's type, and the file name its Content-Disposition gives (null when it gives none). */
export interface Download {
  blob: Blob;
  filename: string | null;
  type: string;
}

/** The file name of a Content-Disposition header: `filename*=UTF-8''…` first, then `filename="…"`; null when there is none. */
export function dispositionName(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      return star[1].trim();
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/.exec(header);
  const name = (plain?.[1] ?? plain?.[2] ?? "").trim();
  return name || null;
}

/**
 * GET a file (an evidence pack, an export). Not shared with other GETs (each caller wants its own bytes); bound to
 * the page like getJson unless `scope: "app"`. A failure is an ApiError with the service's sentence even when the
 * download address answers JSON.
 */
export async function getBlob(path: string, opts: { signal?: AbortSignal; scope?: "page" | "app" } = {}): Promise<Download> {
  const signals = [opts.signal, opts.scope === "app" ? undefined : navigationSignal()].filter((x): x is AbortSignal => Boolean(x));
  const ctl = new AbortController();
  const abort = () => ctl.abort();
  for (const s of signals) {
    if (s.aborted) throw abortError();
    s.addEventListener("abort", abort, { once: true });
  }
  try {
    const { r } = await once("GET", path, { signal: ctl.signal });
    const blob = await r.blob();
    return { blob, filename: dispositionName(r.headers.get("content-disposition")), type: r.headers.get("content-type") ?? blob.type };
  } catch (e) {
    if (ctl.signal.aborted) throw abortError();
    throw e;
  } finally {
    for (const s of signals) s.removeEventListener("abort", abort);
  }
}

/**
 * Open a server-sent event stream and hand back its body to read (lib/api/sse.ts `readEvents`). Never shared, bound to
 * the caller's signal only. A refusal is an ApiError, as for any read; an answer that is not an event stream is too.
 */
export async function openStream(path: string, opts: { signal?: AbortSignal } = {}): Promise<ReadableStream<Uint8Array>> {
  const { r } = await once("GET", path, { signal: opts.signal, headers: { accept: "text/event-stream" } });
  const type = r.headers.get("content-type") ?? "";
  if (!type.includes("text/event-stream") || !r.body) {
    throw new ApiError({ status: r.status, method: "GET", path, text: `GET ${path.split("?")[0]} did not answer with an event stream (${type || "no content type"}).`, unavailable: false });
  }
  return r.body;
}

/** A write. Never shared and never retried; aborted only by the caller's own signal (a write outlives navigation). */
export async function sendJson<T = unknown>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown, opts: { signal?: AbortSignal; read?: (body: unknown) => T } = {}): Promise<T> {
  let r: Response;
  let answer: unknown;
  try {
    r = await globalThis.fetch(path, {
      method,
      credentials: "include",
      cache: "no-store",
      signal: opts.signal,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    answer = await readBody(r);
  } catch (e) {
    if (isAbort(e)) throw e;
    throw new ApiError({ status: 0, method, path, text: `The service did not answer ${method} ${path.split("?")[0]} (${(e as Error)?.message || "no connection"}).`, unavailable: false });
  }
  if (r.status < 200 || r.status >= 300) throw errorFor(method, path, r.status, r.statusText, answer, r.headers);
  return opts.read ? opts.read(answer) : (answer as T);
}
