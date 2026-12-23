"use client";

import { useSession } from "./use-session";
import { useTwoPeople } from "./use-two-people";

/**
 * Whether a change this person makes waits for somebody else, as the service rules it (controls.py `one_person`): not when the
 * deployment asks for one person and they are a platform admin. null while it is not known.
 */
export function useWaits(): boolean | null {
  const { session } = useSession();
  const two = useTwoPeople(Boolean(session?.permissions?.includes("view")));
  return two === null ? null : two || !session?.roles?.includes("platform_admin");
}

/** What happens to such a change, to end a sentence with. */
export const waitsWords = (waits: boolean | null): string => (waits === null ? "may wait for a second person" : waits ? "waits for a second person" : "applies at once");

/** The button that sends it. */
export const sendWord = (waits: boolean | null): string => (waits === false ? "Save" : "Propose for review");
