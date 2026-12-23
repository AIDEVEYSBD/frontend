"use client";

import { useSession } from "./use-session";
import { useTwoPeople, type TwoKind } from "./use-two-people";

/**
 * Whether a change this person makes waits for somebody else, as the service rules it (oversight/changes.py `at_once`): not when
 * changes of these kinds take one admin here and they may approve. null while it is not known.
 */
export function useWaits(...kinds: [TwoKind, ...TwoKind[]]): boolean | null {
  const { session } = useSession();
  const two = useTwoPeople(...(session?.permissions?.includes("view") ? kinds : [false as const]));
  return two === null ? null : two || !(session?.roles?.includes("platform_admin") || session?.permissions?.includes("approve"));
}

/** What happens to such a change, to end a sentence with. */
export const waitsWords = (waits: boolean | null): string => (waits === null ? "may wait for a second person" : waits ? "waits for a second person" : "applies at once");

/** What saving a control does (Configuration, Controls), by whether loosening one takes two admins here. */
export const savedWords = (two: boolean | null): string =>
  two === false ? "A change applies at once and is audited." : two ? "Tightening applies at once; loosening waits for a second admin. Both are audited." : "Tightening applies at once; loosening may wait for a second admin.";

/** What pressing "Lift lockdown" does, before it is pressed. */
export const liftWords = (waits: boolean | null): string =>
  waits === null ? "A second admin may have to approve it; until then nothing starts." : waits ? "A second admin approves it first. The lockdown stays on until then; after that, runs start again." : "Runs start again at once.";

/** The button that sends it. */
export const sendWord = (waits: boolean | null): string => (waits === false ? "Save" : "Propose for review");
