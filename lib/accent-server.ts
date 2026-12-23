import { backendOrigin, forward } from "@/lib/forward";
import { cleanOrigin } from "@/lib/site";

/** How long a page render waits for the frame's own reads before it renders without them (the browser then asks). */
export const ACCENT_READ_MS = 400;

/**
 * The frame's two reads that do not depend on the page, made on the server for the page being rendered, as the person
 * asking: the request's own headers (cookie, the identity proxy's assertion) go with them, through the same forwarder
 * as the proxy. Each is made in parallel within ACCENT_READ_MS; one not answered in time, or refused, is null, and the
 * browser asks for it once as it did before (contracts/11 P8: six requests or fewer on a first load, the frame's
 * own included).
 *
 * - The appearance (`GET /api/ui`): the root layout writes `data-accent`; a failed browser read is shown in
 *   Configuration's Appearance panel (W-shell-05, W-shell-35).
 * - Whether the assistant can answer (`GET /api/assistant`, no model call): the root layout writes it as
 *   `data-assistant`, and the assistant's launcher reads it instead of asking (lib/use-assistant.ts).
 */
async function serverRead(path: string, incoming: Headers, env: Record<string, string | undefined>, timeoutMs: number): Promise<unknown> {
  const origin = backendOrigin(env);
  const publicOrigin = cleanOrigin(env.PUBLIC_ORIGIN);
  if (!origin || !publicOrigin) return null;
  try {
    const r = await forward(origin, path, { method: "GET", headers: incoming, body: null, signal: AbortSignal.timeout(timeoutMs), publicOrigin });
    if (!r.ok) {
      await r.body?.cancel();
      return null;
    }
    return await r.json().catch(() => null);
  } catch {
    // Not read in time, or no answer: the browser asks instead and says any failure where the setting is shown.
    return null;
  }
}

/** Whether this person may read the frame's two settings (both need "view"). Nobody known: asked, as before. */
export const mayReadFrame = (s: { permissions: readonly string[]; reads?: readonly string[] | null } | null): boolean => !s || s.permissions.includes("view") || Boolean(s.reads?.includes("view"));

/** The console's appearance as the service holds it; null when not read on the server. */
export async function serverAccent(incoming: Headers, env: Record<string, string | undefined> = process.env, timeoutMs = ACCENT_READ_MS): Promise<boolean | null> {
  const d = (await serverRead("/api/ui", incoming, env, timeoutMs)) as { accent?: unknown } | null;
  return typeof d?.accent === "boolean" ? d.accent : null;
}

/** The assistant's availability as the service answers it (`available`, `model`, `reason`, `reads`); null when not read on the server. */
export async function serverAssistant(incoming: Headers, env: Record<string, string | undefined> = process.env, timeoutMs = ACCENT_READ_MS): Promise<Record<string, unknown> | null> {
  const d = await serverRead("/api/assistant", incoming, env, timeoutMs);
  return d && typeof d === "object" && !Array.isArray(d) && typeof (d as { available?: unknown }).available === "boolean" ? (d as Record<string, unknown>) : null;
}
