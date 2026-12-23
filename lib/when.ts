/**
 * One way the console writes a moment on screen, in the reader's own time zone and with that zone's name: "23 Nov 2026, 16:32 IST"
 * in a list, "23 November 2026, 16:32 IST" in a sentence. Unknown or unreadable is "".
 *
 * `zone: false` gives the UTC time with no zone, for a caller that writes "UTC" itself.
 */
const BARE_UTC = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" });

/** Zones the browser only calls "GMT+5:30", with the short name people use there. None of them changes its clocks. */
const NAMED: Record<string, string> = { "Asia/Kolkata": "IST", "Asia/Calcutta": "IST", "Asia/Singapore": "SGT", "Asia/Tokyo": "JST", "Asia/Hong_Kong": "HKT", "Asia/Dubai": "GST", "Asia/Seoul": "KST" };

/** The zone's common short name at that moment ("CET", "EST", "IST"); "GMT+5:45" only where there is none. */
function zoneName(t: number, zone: string): string {
  if (NAMED[zone]) return NAMED[zone];
  let name = "";
  for (const locale of ["en-GB", "en-US", "en-AU"]) {
    name = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: "short" }).formatToParts(t).find((p) => p.type === "timeZoneName")?.value ?? "";
    if (name && !/^(GMT|UTC)[+-]/.test(name)) return name;
  }
  return name;
}

type At = string | number | Date | null | undefined;
const ms = (at: At): number => (at === null || at === undefined || at === "" ? NaN : at instanceof Date ? at.getTime() : typeof at === "number" ? at : Date.parse(at));

function here(at: At, month: "short" | "long", zone?: string): string {
  const t = ms(at);
  if (!Number.isFinite(t)) return "";
  const f = new Intl.DateTimeFormat("en-GB", { day: month === "long" ? "numeric" : "2-digit", month, year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone });
  return `${f.format(t).replace(" at ", ", ")} ${zoneName(t, f.resolvedOptions().timeZone)}`;
}

/** The reader's own time zone, for a service that cuts days in it (`tz=`). */
export const readersZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** A time of day in the reader's zone and naming it: "14:00 IST". */
export function clockHere(at: At): string {
  const t = ms(at);
  if (!Number.isFinite(t)) return "";
  const f = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return `${f.format(t)} ${zoneName(t, f.resolvedOptions().timeZone)}`;
}

/** Where a span of figures begins: the hour with its zone, else the day. */
export const spanFrom = (at: At, unit: string): string => (unit === "hour" ? clockHere(at) : new Date(ms(at)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }));

/** A day, or an hour of one, in the reader's zone: "18 Nov", "18 Nov, 14:00 IST". */
export function bucketName(at: string, hourly: boolean): string {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return at;
  const day = new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return hourly ? `${day}, ${clockHere(t)}` : day;
}

/** For a list or a table. */
export function stamp(at: At, { zone = true }: { zone?: boolean } = {}): string {
  if (zone) return here(at, "short");
  const t = ms(at);
  return Number.isFinite(t) ? BARE_UTC.format(t) : "";
}

/** A time to wait for, to the minute: the next whole one, so nobody who waits for it comes too early. */
export const stampUp = (at: At): string => stamp(Math.ceil(ms(at) / 60_000) * 60_000);

/** The service's sentences name a moment as "15:43 on 23 Dec UTC": here in the reader's own time zone. The year is the one nearest to `near`. */
export function timesHere(text: string, near: At): string {
  const by = Number.isFinite(ms(near)) ? ms(near) : Date.now();
  return text.replace(/\b(\d{2}:\d{2}) on (\d{2} [A-Z][a-z]{2}) UTC\b/g, (whole, clock: string, day: string) => {
    const year = new Date(by).getUTCFullYear();
    const all = [year - 1, year, year + 1].map((y) => Date.parse(`${day} ${y} ${clock} UTC`)).filter(Number.isFinite);
    return all.length ? stamp(all.reduce((a, b) => (Math.abs(b - by) < Math.abs(a - by) ? b : a))) : whole;
  });
}

/** For a sentence. `zone` only for a test. */
export const whenHere = (at: At, zone?: string): string => here(at, "long", zone);
