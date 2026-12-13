import { NextResponse, type NextRequest } from "next/server";
import { cleanOrigin, ORIGIN_NOT_SET, serverOrigin } from "@/lib/site";
import { backendOrigin, forward } from "@/lib/forward";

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

export async function proxy(request: NextRequest): Promise<Response> {
  const { pathname, search } = request.nextUrl;
  const origin = serverOrigin();
  const backend = backendOrigin();
  if (!origin) return refuse(pathname, ORIGIN_NOT_SET, 503);
  if (!backend) return refuse(pathname, BACKEND_NOT_SET, 503);

  const forwarded = pathname.startsWith("/api/") || pathname === "/.well-known/agent.json";
  if (!forwarded) return NextResponse.next();

  if (isWrite(request.method) && !crossOriginAllowed(request.method, pathname)) {
    const from = cleanOrigin(request.headers.get("origin"));
    if (from && from !== origin) return refuse(pathname, WRITES_FROM_ELSEWHERE, 403);
  }
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_BYTES) return refuse(pathname, TOO_LARGE, 413);
  return forward(backend, `${pathname}${search}`, { method: request.method, headers: request.headers, body: request.body, signal: request.signal, publicOrigin: origin, maxBodyBytes: MAX_BODY_BYTES, tooLarge: TOO_LARGE });
}

export const config = {
  matcher: ["/api/:path*", "/((?!_next/|logos/|media/|favicon.ico|icon.svg).*)"],
};
