"use client";

import { useSession } from "./use-session";
import { useTwoPeople, type TwoKind } from "./use-two-people";

/**
 * Whether a change this person makes waits for somebody else, as the service rules it (oversight/changes.py `at_once`): not when
 * changes of these kinds take one admin here and they may approve. null while it is not known.
 */
export function useWaits(...kinds: TwoKind[]): boolean | null {
  const { session } = useSession();
  const two = useTwoPeople(...(session?.permissions?.includes("view") ? kinds : [false as const]));
  return two === null ? null : two || !(session?.roles?.includes("platform_admin") || session?.permissions?.includes("approve"));
}

/** What happens to such a change, to end a sentence with. */
export const waitsWords = (waits: boolean | null): string => (waits === null ? "may wait for a second person" : waits ? "waits for a second person" : "applies at once");

/** The button that sends it. */
export const sendWord = (waits: boolean | null): string => (waits === false ? "Save" : "Propose for review");
