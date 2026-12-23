/** Times as Connect writes them, in the reader's own time zone. */
/** A sentence of the service's with each of its times written as the reader's own clock shows it. */
export const localTimes = (said: string): string => said.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)/g, (iso) => exact(iso) || iso);

export function exact(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** When an old key or secret stops, against when the new one was made. */
export function stopsText(at: string, stops: string | null): string {
  if (!stops) return "";
  return new Date(stops).getTime() <= new Date(at).getTime() ? "The old one stopped at once." : `The old one stops ${exact(stops)}.`;
}

/** An app's name as an address holds it, decoded; an address that is broken is kept as it stands, and then names no app. */
export function refOf(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}
