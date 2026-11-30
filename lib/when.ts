/**
 * One way the console writes a moment on screen: "23 Nov 2026, 11:02 UTC".
 *
 * Every stamp is shown in UTC, the zone the records are kept in, so the same event reads the same on every page
 * and in every browser (and the server render matches the browser's). Unknown or unreadable is "". `zone: false`
 * leaves " UTC" off, for a caller that writes the zone itself.
 */
const STAMP = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });

export function stamp(at: string | number | Date | null | undefined, { zone = true }: { zone?: boolean } = {}): string {
  if (at === null || at === undefined || at === "") return "";
  const t = at instanceof Date ? at.getTime() : typeof at === "number" ? at : Date.parse(at);
  return Number.isFinite(t) ? `${STAMP.format(t)}${zone ? " UTC" : ""}` : "";
}
