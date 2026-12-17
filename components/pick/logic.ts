/**
 * The arithmetic of a picker, kept apart from React so it is tested on its own. A picker lists what the system already
 * knows (people, teams, roles, apps, scope values), read live from its source; a "New..." choice, when the list may grow
 * from here, sits at the top. At most five choices show in place (the picked one kept among them); the rest are behind
 * More, in a search dialog that also starts with "New...".
 */

/** The key of the "New..." choice. Never a real key: real keys come from the service. */
export const NEW_KEY = "\u0000new";

/** How many choices a picker shows in place before the rest go behind More. */
export const IN_PLACE = 5;

export interface PickOption {
  key: string;
  /** What a person reads: a name, never an internal id. */
  title: string;
  /** One quiet line under the title (what the role may do, an address). */
  sub?: string;
  /** Why it cannot be picked, said on the row; absent when it can. */
  off?: string;
  /** More words the search matches (an address, a team). */
  also?: string;
}

/** The row "New..." as a picker draws it. */
export const newRow = (label: string): PickOption => ({ key: NEW_KEY, title: label });

/** Whether every word of the query is in the option's words. */
export function found(o: PickOption, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [o.title, o.sub, o.also].filter(Boolean).join(" ").toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

/**
 * The rows shown in place and how many more there are: "New..." first when offered, then the picked ones, then the
 * first of the rest in order, up to `max` real choices.
 */
export function inPlace(options: readonly PickOption[], picked: readonly string[], newLabel?: string, max = IN_PLACE): { rows: PickOption[]; more: number } {
  const chosen = options.filter((o) => picked.includes(o.key));
  const rest = options.filter((o) => !picked.includes(o.key));
  const shown = [...chosen, ...rest].slice(0, Math.max(max, chosen.length));
  // Keep the list's own order among what is shown, so the rows do not jump when one is picked.
  const order = options.filter((o) => shown.includes(o));
  return { rows: [...(newLabel ? [newRow(newLabel)] : []), ...order], more: options.length - order.length };
}

/** The rows of the search dialog for a query: "New..." first when offered (it always matches), then every match. */
export function searched(options: readonly PickOption[], query: string, newLabel?: string): PickOption[] {
  return [...(newLabel ? [newRow(newLabel)] : []), ...options.filter((o) => found(o, query))];
}

/** A multi-choice toggle: the key added or taken out, the order of the options kept. */
export function toggled(options: readonly PickOption[], picked: readonly string[], key: string): string[] {
  const next = picked.includes(key) ? picked.filter((k) => k !== key) : [...picked, key];
  return options.map((o) => o.key).filter((k) => next.includes(k));
}
