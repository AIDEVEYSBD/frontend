/**
 * What a browser tab keeps about the person using it: the assistant's conversation, an unfinished onboarding, the last reason
 * given for a change, a draft handed from one page to another, and the knowledge corpus last looked at. All of it is one
 * person's. It is dropped when they sign out, when their session ends, and before anything is drawn for somebody else.
 *
 * All of `sessionStorage` is dropped, not a list of names, so a store added later is covered too. `localStorage` holds the
 * look of the console (sidebar, folds, accent), which says nothing about a person and stays, but for the corpus' name.
 */

/** Whose tab this is: the service's own id of the person. */
const WHO = "saros.tab.who";
/** The one `localStorage` slot that names something of the person's (lib/knowledge.ts NAMESPACE_SLOT). */
const PERSONAL_SLOTS = ["af.knowledge.namespace"];

const inMemory = new Set<() => void>();

/** A store that keeps a person's things in memory says how to drop them (it may write them back when the page is left). */
export function onForget(drop: () => void): void {
  inMemory.add(drop);
}

/** The person has left this tab: nothing of theirs stays in it. */
export function forgetPerson(): void {
  inMemory.forEach((drop) => drop());
  try {
    window.sessionStorage.clear();
    PERSONAL_SLOTS.forEach((slot) => window.localStorage.removeItem(slot));
  } catch {
    /* no storage in this browser: nothing was kept */
  }
}

/** This tab is `sub`'s from here on. What it holds for anyone else, or for nobody known, is dropped first. */
export function claimTab(sub: string): void {
  try {
    if (window.sessionStorage.getItem(WHO) === sub) return;
    forgetPerson();
    window.sessionStorage.setItem(WHO, sub);
  } catch {
    /* as above */
  }
}
