import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable, Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate, type Gunzip } from "node:zlib";

/**
 * The console's one server-side call to the service: a request forwarded to BACKEND_ORIGIN as it came, the answer
 * streamed back as it goes (server-sent events included), with no timeout of its own shorter than an hour.
 *
 * Node's own http/https client, not a rewrite: when the service cannot be reached, the person reads why (the service
 * did not answer, or its certificate is not trusted) instead of a bare "Internal Server Error". Certificates are
 * checked against Node's store plus NODE_EXTRA_CA_CERTS, which Node reads when the process starts: that is how the
 * console trusts a private certificate authority on the backend origin. Verification is never turned off.
 *
 * What the browser gets is what a browser can use, whatever the service sent:
 * - A redirect to a relative address (`Location: /overview`, as every sign-in redirect of the service is) is made
 *   absolute on the console's public origin. Next refuses a proxy answer whose Location is not a full URL (it answers
 *   500 instead), and the browser lands on the same page either way.
 * - The answer is asked for unencoded (`Accept-Encoding: identity`), and an answer encoded anyway (gzip, deflate,
 *   br: a proxy in between may compress) is decoded here. Next drops the answer's Content-Encoding header, so passing
 *   the encoded bytes on would hand the browser compressed bytes labelled as JSON. An encoding the console cannot
 *   decode is answered 502 with the encoding's name, and so is a body that is not in the encoding its label names:
 *   the answer is passed on only once its first bytes decode (a later fault can only cut the transfer short, which
 *   the browser sees as incomplete). An encoded answer whose body is empty (`content-length: 0`, or a chunked answer
 *   that ends before its first byte) is passed on as the empty answer it is: there is nothing to decode.
 * - A request body is streamed upstream as it arrives and counted on the way. When `maxBodyBytes` is given and the body
 *   passes it, the upstream request is torn down before its end is sent (no closing chunk, or fewer bytes than its
 *   Content-Length), so the service never reads a cut body as whole, and the browser is answered 413 with the sentence.
 *
 * Imports nothing but Node, so a test can run it in a child process started with NODE_EXTRA_CA_CERTS.
 */

/** What may stay open the longest: a slow model call through the console (Cloud Run's own limit is an hour). */
export const FORWARD_TIMEOUT_MS = 3_600_000;

/** Headers that belong to one connection, never forwarded either way (RFC 9110 section 7.6.1). */
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade", "host"]);

/** Node's codes for a certificate the console does not trust. */
const CERTIFICATE_CODES = new Set([
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "SELF_SIGNED_CERT_IN_CHAIN", "DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID", "CERT_UNTRUSTED", "CERT_REJECTED",
  "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_SIGNATURE_FAILURE", "INVALID_CA",
]);

/** BACKEND_ORIGIN as the environment holds it now (read on every call), without a trailing slash; null when unset. */
export function backendOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const v = (env.BACKEND_ORIGIN ?? "").trim().replace(/\/+$/, "");
  return v || null;
}

/** The sentence for a request the service never answered: the certificate is not trusted, or nothing answered. */
export function unreachableSentence(error: unknown): string {
  const code = String((error as { code?: unknown })?.code ?? "");
  if (CERTIFICATE_CODES.has(code)) {
    return `The service at BACKEND_ORIGIN presented a certificate this console does not trust (${code}). For a private certificate authority, give the console its certificate file in NODE_EXTRA_CA_CERTS.`;
  }
  return `The service at BACKEND_ORIGIN did not answer (${code || (error as Error)?.message || "no connection"}).`;
}

/**
 * The headers to send upstream: everything the browser sent (IAP's assertion among them) but hop-by-hop ones, plus
 * the host it asked for. The answer is asked for unencoded: the console reads it on a local network, and an encoded
 * answer would have to be decoded here anyway (see the module note).
 */
export function upstreamHeaders(incoming: Headers): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  incoming.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key)) out[key] = value;
  });
  const host = incoming.get("host");
  if (host) out["x-forwarded-host"] = host;
  out["accept-encoding"] = "identity";
  return out;
}

/** The decoders for the encodings an answer may still arrive in, by Content-Encoding token. */
const DECODERS: Record<string, () => Gunzip> = { gzip: createGunzip, "x-gzip": createGunzip, deflate: createInflate, br: createBrotliDecompress };

/** The Content-Encoding tokens of an answer, outermost last, without `identity`; [] when it is not encoded. */
export function encodingsOf(header: string | string[] | undefined): string[] {
  const all = (Array.isArray(header) ? header.join(",") : header ?? "").split(",").map((t) => t.trim().toLowerCase());
  return all.filter((t) => t && t !== "identity");
}

/**
 * A Location the browser can follow and Next accepts: an absolute address as it came; a relative one resolved
 * against the console's public origin. Null when there is no Location. A relative one stays on the console: `/.//host`
 * resolves to the path `//host`, which would name another site once Next writes the address relative again, so slashes at
 * the start of a path are one.
 */
export function absoluteLocation(location: string | undefined, publicOrigin: string): string | null {
  if (!location) return null;
  try {
    const to = new URL(location, `${publicOrigin}/`);
    if (to.origin === new URL(publicOrigin).origin) to.pathname = to.pathname.replace(/^\/{2,}/, "/");
    return to.href;
  } catch {
    return location;
  }
}

/** The answer's headers for the browser: all of them but hop-by-hop ones, each Set-Cookie kept apart; a decoded answer loses its encoding and length. */
function answerHeaders(res: IncomingMessage, publicOrigin: string, decoded: boolean): Headers {
  const out = new Headers();
  for (const [key, value] of Object.entries(res.headers)) {
    if (value === undefined || HOP_BY_HOP.has(key)) continue;
    if (decoded && (key === "content-encoding" || key === "content-length")) continue;
    if (key === "location") {
      out.set(key, absoluteLocation(String(value), publicOrigin) ?? String(value));
      continue;
    }
    for (const one of Array.isArray(value) ? value : [value]) out.append(key, one);
  }
  return out;
}

/** The body as the browser should read it: the answer's own stream, decoded through each encoding in turn (the last applied is undone first). */
function decodedBody(res: IncomingMessage, encodings: string[]): Readable {
  let stream: Readable = res;
  for (const token of [...encodings].reverse()) {
    const decoder = DECODERS[token]();
    stream.on("error", (e) => decoder.destroy(e));
    stream = stream.pipe(decoder);
  }
  return stream;
}

/** Raised inside the body counter when a request body passes `maxBodyBytes`; carries the sentence the browser reads. */
class BodyTooLarge extends Error {
  readonly code = "BODY_TOO_LARGE";
}

/** A pass-through that counts the request body and fails once it passes `limit` bytes (never, when `limit` is undefined). */
function bodyCounter(limit: number | undefined, sentence: string): Transform {
  let sent = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      sent += chunk.length;
      if (limit !== undefined && sent > limit) done(new BodyTooLarge(sentence));
      else done(null, chunk);
    },
  });
}

const json = (status: number, error: string) =>
  new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/**
 * Forward one request to `origin` + `pathAndQuery`. Resolves with the service's answer, streamed; with 502 and a plain
 * sentence when the service could not be reached or answered in an encoding the console cannot decode. The browser
 * leaving (`signal`) cancels the upstream request. `publicOrigin` is the console's own address (PUBLIC_ORIGIN), on
 * which a relative redirect is made absolute. `maxBodyBytes` is the most request body forwarded: a longer body tears the
 * upstream request down unfinished and is answered 413 with `tooLarge` (see the module note).
 */
export function forward(origin: string, pathAndQuery: string, init: { method: string; headers: Headers; body: ReadableStream<Uint8Array> | null; signal?: AbortSignal; publicOrigin: string; maxBodyBytes?: number; tooLarge?: string }): Promise<Response> {
  let target: URL;
  try {
    target = new URL(`${origin}${pathAndQuery}`);
  } catch {
    return Promise.resolve(json(503, "BACKEND_ORIGIN is not a valid address (it must start with http:// or https://)."));
  }
  const send = target.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise<Response>((resolve) => {
    let settled = false;
    const upstream = send(target, { method: init.method, headers: upstreamHeaders(init.headers), timeout: FORWARD_TIMEOUT_MS }, (res) => {
      settled = true;
      const status = res.statusCode ?? 502;
      const bodyless = init.method === "HEAD" || status === 204 || status === 304;
      const encodings = bodyless ? [] : encodingsOf(res.headers["content-encoding"]);
      const unknown = encodings.find((t) => !(t in DECODERS));
      if (bodyless || unknown) res.resume();
      if (unknown) {
        resolve(json(502, `The service at BACKEND_ORIGIN answered in an encoding this console cannot decode (${unknown}).`));
        return;
      }
      const answer = (body: Readable | null) =>
        resolve(new Response(body ? (Readable.toWeb(body) as ReadableStream<Uint8Array>) : null, { status, statusText: res.statusMessage, headers: answerHeaders(res, init.publicOrigin, encodings.length > 0) }));
      if (!encodings.length) return answer(bodyless ? null : res);
      // An empty body has nothing to decode: the answer goes on empty, without the encoding label or the length.
      if (res.headers["content-length"] === "0") {
        res.resume();
        return answer(null);
      }
      // Hold the answer until its first bytes decode (or it ends empty): a body that is not in the encoding its label
      // names is a 502 with a sentence, never a connection closed with nothing said.
      let received = 0;
      res.on("data", (chunk: Buffer) => (received += chunk.length));
      const decoded = decodedBody(res, encodings);
      const early = (e: Error) => {
        decoded.off("readable", ready);
        // A chunked answer that ended before its first byte is the empty answer, not a decoding fault.
        if (received === 0 && res.readableEnded) return answer(null);
        res.destroy();
        resolve(json(502, `The service at BACKEND_ORIGIN labelled its answer ${encodings.join(", ")}, but the body could not be decoded (${String((e as { code?: unknown }).code ?? e.message)}).`));
      };
      const ready = () => {
        decoded.off("error", early);
        answer(decoded);
      };
      decoded.once("error", early);
      decoded.once("readable", ready);
    });
    upstream.on("timeout", () => upstream.destroy(Object.assign(new Error("no answer within an hour"), { code: "ETIMEDOUT" })));
    upstream.on("error", (e) => {
      if (settled) return;
      settled = true;
      resolve(e instanceof BodyTooLarge ? json(413, e.message) : json(502, unreachableSentence(e)));
    });
    init.signal?.addEventListener("abort", () => upstream.destroy(), { once: true });
    if (init.body && init.method !== "GET" && init.method !== "HEAD") {
      const source = Readable.fromWeb(init.body as Parameters<typeof Readable.fromWeb>[0]);
      const counted = bodyCounter(init.maxBodyBytes, init.tooLarge ?? "the request body is larger than this console forwards");
      // Either side failing tears the upstream request down unfinished: the service sees a broken request, never a whole one.
      source.on("error", (e) => upstream.destroy(e));
      counted.on("error", (e) => upstream.destroy(e));
      source.pipe(counted).pipe(upstream);
    } else upstream.end();
  });
}
