/**
 * Two kinds of address.
 *
 * PUBLIC_ORIGIN is where people reach the console: links to its pages, links
 * in exported records, approval links, text the assistant gives out. Never
 * derived from the request, because the request may arrive over a tunnel, a
 * rewrite or a laptop, and the address a person is given has to be the one
 * that works from where they are.
 *
 * Machines (applications calling the model gateway, attached agents, triggers,
 * signed webhooks, clients of the platform's MCP server) cannot pass the
 * console's sign-in. They reach the service at its own address: the backend's
 * PUBLIC_API_URL, which the session answers as `machineOrigin` and
 * `useMachineOrigin` (lib/use-session.ts) reads at run time, so one console
 * image serves any deployment. A machine address is never built from
 * PUBLIC_ORIGIN: where the deployment names no machine origin, none is printed
 * and the page says so (`noMachineOrigin`).
 */

/** The sentence a console started without its public origin answers, on every page (proxy.ts) and from `publicOrigin`. */
export const ORIGIN_NOT_SET = "PUBLIC_ORIGIN is not set: this console does not know the address people open it at.";

/** The attribute of <html> that carries PUBLIC_ORIGIN from the server to the browser (app/layout.tsx writes it per request). */
export const ORIGIN_ATTRIBUTE = "data-public-origin";

/** The attribute of <html> that carries the assistant's availability the layout read on the server (lib/accent-server.ts, lib/use-assistant.ts). */
export const ASSISTANT_ATTRIBUTE = "data-assistant";

/** A configured origin as the console uses it: trimmed, without a trailing slash; null when blank. */
export function cleanOrigin(value: string | null | undefined): string | null {
  const v = (value ?? "").trim().replace(/\/+$/, "");
  return v || null;
}

/** PUBLIC_ORIGIN as the server environment holds it now (read on every call, never at build), or null when unset. */
export function serverOrigin(): string | null {
  return cleanOrigin(process.env.PUBLIC_ORIGIN);
}

/**
 * The address people open the console at, read at run time: on the server from the environment, on every call; in
 * the browser from the attribute the layout wrote into this page from the same environment. One console image
 * therefore serves every deployment. Throws `ORIGIN_NOT_SET` when the deployment names none: there is no default
 * host and none is derived from the request.
 */
export function publicOrigin(): string {
  const v = typeof document === "undefined" ? serverOrigin() : cleanOrigin(document.documentElement?.getAttribute(ORIGIN_ATTRIBUTE));
  if (!v) throw new Error(ORIGIN_NOT_SET);
  return v;
}

/** The platform's own MCP server, beneath the machine origin. */
export const MCP_PATH = "/api/mcp/server";

/** A machine address: the machine origin and the path. Null when the deployment names no machine origin, or it is not read yet. */
export function machineAddress(origin: string | null | undefined, path: string): string | null {
  return origin ? `${origin}${path}` : null;
}

/**
 * A machine origin only machines inside the deployment's own network reach: plain http to a private address (10/8, 172.16/12,
 * 192.168/16, 100.64/10) or a cluster or internal name. An agent outside that network cannot call it; the deployment's
 * PUBLIC_API_URL should then be its https agents address.
 */
export function privateOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (u.protocol !== "http:") return false;
  const h = u.hostname.toLowerCase();
  return (
    /^10\./.test(h) ||
    /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
    h.endsWith(".svc") ||
    h.includes(".svc.") ||
    h.endsWith(".internal") ||
    h.endsWith(".local")
  );
}

/** Said beside a private machine address, so nobody hands it to an agent that cannot reach it. */
export const PRIVATE_ORIGIN_NOTE =
  "a private address (the deployment's PUBLIC_API_URL): only agents inside this network reach it; agents outside need the https agents address";

/** What is printed where a machine address would go on a deployment that names none. `consequence` says who cannot reach what. */
export function noMachineOrigin(consequence: string): string {
  return `No machine address set (PUBLIC_API_URL): ${consequence}.`;
}

/** Shown in place of a machine address while the session, which carries the machine origin, is read. */
export const READING_MACHINE_ORIGIN = "Reading the machine address…";

/** The sentence for a machine address in each state: the address, the reading line, or the plain reason none is printed. */
export function machineLine(origin: string | null | undefined, path: string, consequence: string): string {
  if (origin === undefined) return READING_MACHINE_ORIGIN;
  return machineAddress(origin, path) ?? noMachineOrigin(consequence);
}
