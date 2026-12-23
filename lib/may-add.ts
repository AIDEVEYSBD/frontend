import type { SessionInfo } from "./use-session";

/** The right to ask, by the name the session lists it under. A service without it never lists it. */
const ASK = "request";

/** Whether this person may add an app or agent, or ask to: what decides if the button is drawn at all. */
export function mayAdd(session: SessionInfo | null): boolean {
  const held: readonly string[] = session?.permissions ?? [];
  return held.includes("configure") || held.includes("iam") || held.includes(ASK);
}

/** What the button says: admins onboard; everyone else adds their own team's app. */
export function addLabel(session: SessionInfo | null): string {
  const held: readonly string[] = session?.permissions ?? [];
  return held.includes("configure") || held.includes("iam") ? "Add an app or agent" : "Add your app";
}

export const NO_RIGHT_LINE = "To add an app or agent, ask a platform admin.";
