import { whenHere } from "../app-signin/words";

/** Times as Connect writes them: the reader's own clock, with the name of its time zone. */
/** A sentence of the service's with each of its times written as the reader's own clock shows it. */
export const localTimes = (said: string): string => said.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)/g, (iso) => exact(iso) || iso);

export const exact = (iso: string | null | undefined): string => whenHere(iso);

/** When an old key or secret stops, or stopped: against when the new one was made, and against now. */
export function stopsText(at: string, stops: string | null): string {
  if (!stops) return "";
  const end = new Date(stops).getTime();
  if (end <= new Date(at).getTime()) return "The old one stopped at once.";
  return end <= Date.now() ? `The old one stopped ${exact(stops)}.` : `The old one works until ${exact(stops)}.`;
}

/** An app's name as an address holds it, decoded; an address that is broken is kept as it stands, and then names no app. */
export function refOf(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}
