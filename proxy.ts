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
 * The one check made before forwarding: a write must come from the console's
 * own origin, PUBLIC_ORIGIN, since IAP's own session rides on a cookie. The
 * request's Host or X-Forwarded-Host is never taken as the console's origin:
 * either can be set by whoever sends the request.
 */

/** The sentence for a deployment that names no service. */
export const BACKEND_NOT_SET = "BACKEND_ORIGIN is not set: this console has no service to talk to on this deployment.";

/**
 * The largest request body the console forwards: next.config.ts `proxyClientMaxBodySize`, set to the largest body the
 * service takes by default (a dataset, DATASET_MAX_BYTES). Next passes a proxy only that much of a longer body and ends
 * it there with no sign it was cut (node_modules/next/dist/server/body-streams.js drops the chunk that crosses the
 * limit and closes the stream), so a body is forwarded only when its length is declared: a longer one is refused 413
 * and a body with no Content-Length (chunked) 411, before anything is sent, instead of reaching the service cut short
 * and looking whole. Browsers declare the length of every body the console sends (a string, Blob or FormData); only a
 * streamed upload omits it, and the console makes none.
 */
export const MAX_BODY_BYTES = 100 * 1024 * 1024;

const TOO_LARGE = "the request body is larger than this console forwards (100 MB)";

const NO_LENGTH = "send the request body with its length (Content-Length): this console cannot tell a body cut at 100 MB from a whole one";

const WRITES_FROM_ELSEWHERE = "cross-origin writes are refused: this console accepts changes only from its own address (PUBLIC_ORIGIN)";

function refuse(pathname: string, sentence: string, status: number): NextResponse {
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: sentence }, { status, headers: { "cache-control": "no-store" } });
  return new NextResponse(sentence, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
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

  if (isWrite(request.method)) {
    const from = cleanOrigin(request.headers.get("origin"));
    if (from && from !== origin) return refuse(pathname, WRITES_FROM_ELSEWHERE, 403);
  }
  const length = request.headers.get("content-length");
  if (length === null && request.body && request.headers.get("transfer-encoding")) return refuse(pathname, NO_LENGTH, 411);
  if (Number(length ?? "0") > MAX_BODY_BYTES) return refuse(pathname, TOO_LARGE, 413);
  return forward(backend, `${pathname}${search}`, { method: request.method, headers: request.headers, body: request.body, signal: request.signal, publicOrigin: origin });
}

export const config = {
  matcher: ["/api/:path*", "/((?!_next/|logos/|media/|favicon.ico|icon.svg).*)"],
};
