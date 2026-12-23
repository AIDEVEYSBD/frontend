import { NextResponse, type NextRequest } from "next/server";
import { cleanOrigin, ORIGIN_NOT_SET, serverOrigin } from "@/lib/site";
import { backendOrigin, forward } from "@/lib/forward";
import { isOpenPage } from "@/lib/route-policy";
import { checkSession, GATE_HEADER, packSession, SESSION_HEADER, type Gate, type PageSession } from "@/lib/session-check";
import { SIGN_IN_PAGE, nextPage, signInPage, type SignInState } from "@/lib/sign-in";

/**
 * The seam between the console and the platform's service.
 *
 * This server serves the pages and nothing else. Every /api request, and the
 * agent card at /.well-known/agent.json, goes to the service at
 * BACKEND_ORIGIN with its headers unchanged, the signed assertion Google
 * Identity-Aware Proxy adds (x-goog-iap-jwt-assertion) among them
 * (lib/forward.ts). The service verifies that assertion on every request
 * against its own IAP_AUDIENCE, decides who the person is and what they may
 * do, and answers sign-in itself (/api/auth/session, /api/auth/login).
 * Nothing is decided here and no session is kept here.
 *
 * Before a page is drawn the same service is asked who is there (`pageGate`, lib/session-check.ts): somebody it does not
 * know gets the sign-in page and no part of the console, in no form (HTML, or the payload a client-side navigation or a
 * prefetch reads). Pages that stand alone (lib/route-policy.ts) are open to anyone and ask nothing.
 *
 * BACKEND_ORIGIN and PUBLIC_ORIGIN are read on every request, so one image
 * serves every deployment and a changed value needs no rebuild. Without
 * either, every request is answered 503 naming the setting: there is no
 * console-only mode and no default address.
 *
 * The checks made before forwarding: a write must come from the console's own
 * origin, PUBLIC_ORIGIN, since IAP's own session rides on a cookie (the single
 * sign-on doors applications post to are the exception, `crossOriginAllowed`);
 * and a request body may not pass MAX_BODY_BYTES. The request's Host or
 * X-Forwarded-Host is never taken as the console's origin: either can be set by
 * whoever sends the request.
 */

/** The sentence for a deployment that names no service. */
export const BACKEND_NOT_SET = "BACKEND_ORIGIN is not set: this console has no service to talk to on this deployment.";

/**
 * The largest request body the console forwards: the largest body the service takes by default (a dataset,
 * DATASET_MAX_BYTES). A body that declares a longer length is refused 413 before anything is sent. A body with no
 * declared length (chunked: every write that crossed a front proxy or an HTTP/2 hop that re-sends it so, the IAP
 * stand-in among them) is forwarded as it arrives and counted (lib/forward.ts): once it passes this size the upstream
 * request is torn down unfinished and the browser is answered 413. Next hands a proxy at most
 * `proxyClientMaxBodySize` of a body and ends the stream there with no sign it was cut
 * (node_modules/next/dist/server/body-streams.js drops the chunk that crosses the limit); next.config.ts sets that
 * limit `BODY_LIMIT_MARGIN` above this one, more than any one chunk, so a body Next cut always shows here as longer
 * than this size and is refused, never forwarded short and looking whole.
 */
export const MAX_BODY_BYTES = 100 * 1024 * 1024;

/** How far next.config.ts's `proxyClientMaxBodySize` sits above MAX_BODY_BYTES: far more than one chunk of a request body (64 KB). */
export const BODY_LIMIT_MARGIN = 1024 * 1024;

const TOO_LARGE = "the request body is larger than this console forwards (100 MB)";

const WRITES_FROM_ELSEWHERE = "cross-origin writes are refused: this console accepts changes only from its own address (PUBLIC_ORIGIN)";

function refuse(pathname: string, sentence: string, status: number): NextResponse {
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: sentence }, { status, headers: { "cache-control": "no-store" } });
  return new NextResponse(sentence, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

/**
 * The single sign-on doors an application's own page posts to from its own origin (addenda/sso-broker.md §2): the SAML
 * HTTP-POST binding (`POST /api/sso/saml/{app}`, its single logout `.../slo`) and RP-initiated logout
 * (`POST /api/sso/logout`). They carry their own defences, which the service checks: signed requests, single-use ids
 * and InResponseTo for SAML, the `id_token_hint` and a CSRF token for logout. Exact addresses, never the `/api/sso/`
 * prefix: the client and service-provider registries and the logout confirmation (`.../slo/confirm`) are writes a
 * person makes in the console and stay same-origin.
 *
 * `{app}` is matched on the address as sent, against the app-name grammar (`authz_apps.name`: lowercase letters, digits and
 * hyphens). No percent sign, backslash or dot passes: the service routes on the decoded path, so `a%2Fslo%2Fconfirm` would
 * reach the confirmation door this list keeps same-origin, and a double encoding (`%252F`) would pass a check made on the
 * decoded path. A name the grammar refuses cannot be an app, so nothing legitimate is refused.
 */
const APP = "[a-z0-9-]+";
const SSO_POSTS_FROM_APPS = [/^\/api\/sso\/logout$/, new RegExp(`^/api/sso/saml/${APP}$`), new RegExp(`^/api/sso/saml/${APP}/slo$`)];

/** Whether this write may come from another origin: a POST to one of the doors above. */
export function crossOriginAllowed(method: string, pathname: string): boolean {
  return method === "POST" && SSO_POSTS_FROM_APPS.some((door) => door.test(pathname));
}

/** Whether a request changes something (anything but GET, HEAD and OPTIONS). */
const isWrite = (method: string) => method !== "GET" && method !== "HEAD" && method !== "OPTIONS";

/* ── Pages ── */

/** Set by the service at sign-out, for a few minutes. It only words the sign-in page; it says nothing about who anyone is. */
const SIGNED_OUT_COOKIE = "saros_signed_out";
const NO_STORE = { "cache-control": "no-store" };

/**
 * Whether the browser is loading a document, and not fetching a page's payload for a client-side navigation or a prefetch.
 * Next removes its own headers (`rsc`, `next-router-prefetch`) before a proxy sees the request, so this reads the browser's
 * `Sec-Fetch-Dest`: `empty` for everything a script asks for. A request without it (an older client, a plain-http host) is taken as a
 * document and redirected, which is safe for a fetch too: what it follows to is the sign-in page, never the page it asked for.
 */
const isDocument = (request: NextRequest) => request.headers.get("sec-fetch-dest") !== "empty";

/** Draw a page, telling the root layout what is known of the visitor. Both headers are always written or removed here. */
function draw(request: NextRequest, gate: Gate, session?: PageSession): NextResponse {
  const headers = new Headers(request.headers);
  headers.set(GATE_HEADER, gate);
  if (session) headers.set(SESSION_HEADER, packSession(session));
  else headers.delete(SESSION_HEADER);
  if (gate !== "failed") return NextResponse.next({ request: { headers } });
  // In place of the page asked for, at its own address: trying again is loading the same address, query and hash included.
  return NextResponse.rewrite(new URL(signInPage(pageAsked(request)), request.url), { status: 503, request: { headers }, headers: { ...NO_STORE, "retry-after": "5" } });
}

/** To another page of this console. A payload fetch gets a bare refusal: Next's router then loads the address as a document. */
function send(request: NextRequest, origin: string, to: string): NextResponse {
  if (!isDocument(request)) return new NextResponse(null, { status: 401, headers: NO_STORE });
  const status = isWrite(request.method) ? 303 : 307;
  return NextResponse.redirect(new URL(to, `${origin}/`), { status, headers: NO_STORE });
}

/** The page asked for, without the marker Next's router adds to its own fetches. */
function pageAsked(request: NextRequest): string {
  const q = new URLSearchParams(request.nextUrl.search);
  if (!q.has("_rsc")) return `${request.nextUrl.pathname}${request.nextUrl.search}`;
  q.delete("_rsc");
  return `${request.nextUrl.pathname}${q.size ? `?${q}` : ""}`;
}

async function pageGate(request: NextRequest, origin: string, backend: string): Promise<Response> {
  const { pathname } = request.nextUrl;
  const signedOut = request.cookies.has(SIGNED_OUT_COOKIE);
  const signedOutPage = (next: string) => {
    const r = send(request, origin, signInPage(next, "signed-out"));
    // Used up only by a page somebody sees: a refused prefetch from another tab must not take it from the tab that signed out.
    if (isDocument(request)) r.cookies.delete(SIGNED_OUT_COOKIE);
    return r;
  };
  if (isOpenPage(pathname)) {
    // The identity provider sends a person back to its registered post-logout address, "/" unless the deployment says otherwise.
    if (signedOut && (pathname === "/" || (pathname === SIGN_IN_PAGE && !request.nextUrl.searchParams.has("state"))) && isDocument(request)) return signedOutPage(nextPage(request.nextUrl.searchParams.get("next")));
    // Sent here by an address the proxy does not stand in front of, and now through it: the page asked for, checked as any page is.
    if (pathname === "/no-access" && request.nextUrl.searchParams.get("reason") === "iap-missing" && request.headers.has("x-goog-iap-jwt-assertion") && isDocument(request))
      return send(request, origin, nextPage(request.nextUrl.searchParams.get("next")));
    return draw(request, pathname === SIGN_IN_PAGE || pathname === "/no-access" ? "front" : "open");
  }

  const started = performance.now();
  const found = await checkSession(backend, origin, request.headers);
  if (found.kind === "in") return found.disabled ? send(request, origin, "/no-access?reason=disabled") : draw(request, "in", found.session);
  const asked = pageAsked(request);
  if (found.kind === "failed") {
    console.error(JSON.stringify({ event: "session check failed", page: pathname, ms: Math.round(performance.now() - started), why: found.why }));
    if (!isDocument(request)) return new NextResponse(null, { status: 503, headers: NO_STORE });
    return draw(request, "failed");
  }
  // Identity-Aware Proxy signs people in before the console: without a good assertion there is no sign-in to offer here. The
  // same page the service's own sign-in door answers with, reached without a second trip.
  if (found.door === "proxy") return send(request, origin, `/no-access?reason=${request.headers.has("x-goog-iap-jwt-assertion") ? "iap-invalid" : "iap-missing"}&next=${encodeURIComponent(nextPage(asked))}`);
  if (signedOut) return signedOutPage(asked);
  return send(request, origin, signInPage(asked, found.ended ? "expired" : null));
}

/* ── The sign-in doors, reached by a person's browser ── */

/** How long a browser waits on a sign-in door: the service's own calls to the identity provider give up after 10 s each. */
export const SIGN_IN_DOOR_MS = 45_000;

/**
 * A browser on its way through the service's sign-in or callback door. The service sends it on in every case it handles; when
 * the service is not there to do so (no connection, an hour-long silence, a crash), the person gets the sign-in page saying
 * the service did not answer, never raw JSON. The test of a sign-in draft (`?test=`, and the header its callback carries) keeps
 * the service's full answer: an administrator reads there what to correct.
 */
async function signInDoor(request: NextRequest, origin: string, send_: (signal: AbortSignal) => Promise<Response>): Promise<Response> {
  const testing = request.nextUrl.searchParams.has("test");
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SIGN_IN_DOOR_MS);
  });
  try {
    const answer = await Promise.race([send_(AbortSignal.any([stop.signal, request.signal])), late]);
    if (answer && (answer.status < 500 || testing || answer.headers.has("x-saros-sign-in-test"))) return answer;
    console.error(JSON.stringify({ event: "sign-in door failed", door: request.nextUrl.pathname, why: answer ? `status ${answer.status}` : `no answer within ${SIGN_IN_DOOR_MS} ms` }));
    if (answer) await answer.body?.cancel();
    else stop.abort();
    const state: SignInState = "check-failed";
    return NextResponse.redirect(new URL(signInPage(request.nextUrl.searchParams.get("next"), state), `${origin}/`), { status: 303, headers: NO_STORE });
  } finally {
    clearTimeout(timer);
  }
}

const SIGN_IN_DOORS = new Set(["/api/auth/login", "/api/auth/callback"]);

/** Whether an address can be decoded: every percent sign starts a character that exists, and none is a zero byte (no route can carry one). */
export function decodes(pathname: string): boolean {
  try {
    return !decodeURIComponent(pathname).includes("\0");
  } catch {
    return false;
  }
}

export async function proxy(request: NextRequest): Promise<Response> {
  const { pathname, search } = request.nextUrl;
  const origin = serverOrigin();
  const backend = backendOrigin();
  if (!origin) return refuse(pathname, ORIGIN_NOT_SET, 503);
  if (!backend) return refuse(pathname, BACKEND_NOT_SET, 503);

  // A page address whose percent signs decode to nothing makes the framework fail before any page is drawn: the person is sent to the
  // same address without them, where the page says what it says for anything it does not know. (Written out as %25 instead, a front that
  // decodes the path once would send the person round for ever.)
  if (!pathname.startsWith("/api/") && !decodes(pathname)) return NextResponse.redirect(`${origin}${pathname.replaceAll("%", "")}${search}`, 307);
  const forwarded = pathname.startsWith("/api/") || pathname === "/.well-known/agent.json";
  if (!forwarded) return pageGate(request, origin, backend);

  if (isWrite(request.method) && !crossOriginAllowed(request.method, pathname)) {
    const from = cleanOrigin(request.headers.get("origin"));
    if (from && from !== origin) return refuse(pathname, WRITES_FROM_ELSEWHERE, 403);
  }
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return refuse(pathname, TOO_LARGE, 413);
  const pass = (signal: AbortSignal) =>
    forward(backend, `${pathname}${search}`, { method: request.method, headers: request.headers, body: request.body, signal, publicOrigin: origin, maxBodyBytes: MAX_BODY_BYTES, tooLarge: TOO_LARGE });
  if (SIGN_IN_DOORS.has(pathname) && (request.headers.get("accept") ?? "").toLowerCase().includes("text/html")) return signInDoor(request, origin, pass);
  return pass(request.signal);
}

/**
 * Every address but the public files (a missing one is still drawn as the console's not-found page, without the frame: the
 * layout is told nothing). The last line brings a request for one of those here too when it carries the gate's own header,
 * which only this file may write (lib/session-check.ts).
 */
export const config = {
  matcher: ["/api/:path*", "/((?!_next/|logos/|media/|fonts/|images/|favicon.ico|icon.svg).*)", { source: "/:path*", has: [{ type: "header", key: "x-saros-gate" }] }],
};
