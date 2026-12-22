/** Times as Connect writes them, in the reader's own time zone. */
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
