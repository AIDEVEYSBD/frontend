/**
 * The two lines under the Apps and agents list (row 30): what the applications register records that nothing carries
 * out (its `not_built`, GET /api/applications), and the address applications call the model gateway at. The gateway's
 * address is the service's machine origin (the session's `machineOrigin`, the backend's PUBLIC_API_URL) and the
 * gateway's path, never the browser's origin. Pure.
 */
import { GATEWAY_PATH } from "@/lib/api/l4";
import { machineAddress, machineLine, PRIVATE_ORIGIN_NOTE, privateOrigin } from "@/lib/site";

/** "Not built: a, b", with each one's sentence for the hover; null when the register names none or was not read. */
export function notBuiltLine(notBuilt: Record<string, string> | null): { text: string; title: string } | null {
  const keys = Object.keys(notBuilt ?? {});
  if (!notBuilt || !keys.length) return null;
  return { text: `Not built: ${keys.join(", ")}`, title: keys.map((k) => `${k}: ${notBuilt[k]}`).join("\n") };
}

/** The gateway's address as the session answers the machine origin; a failed session read says so, never "Reading…" for ever. */
export function gatewayLine(origin: string | null | undefined, failure: { status: number; reason: string } | null): { text: string; tone: "plain" | "warn" | "err" } {
  if (origin === undefined && failure) return { text: `The gateway address could not be read: the session answered ${failure.status}${failure.reason ? ` (${failure.reason})` : ""}.`, tone: "err" };
  const at = machineAddress(origin, GATEWAY_PATH);
  if (at && privateOrigin(origin)) return { text: `Gateway: ${at}: ${PRIVATE_ORIGIN_NOTE}.`, tone: "warn" };
  if (at) return { text: `Gateway: ${at}`, tone: "plain" };
  return { text: machineLine(origin, GATEWAY_PATH, "applications cannot reach the gateway"), tone: origin === null ? "warn" : "plain" };
}
