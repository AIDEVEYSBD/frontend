import type { SignInState } from "./sign-in";

/** The words of the front door (components/sign-in.tsx): what happened, and what to do next, one short line each. Pure. */

/** The one line saying what Saros is, in the three pieces it is set in. */
export const SAROS_IS = ["Security work", "by AI agents,", "under human control."];

export interface DoorCopy {
  title: string;
  line: string;
  action: string;
}

const WAY_IN: DoorCopy = { title: "Sign in to Saros", line: "Use your work account.", action: "Sign in" };

const STATES: Record<SignInState, DoorCopy> = {
  expired: { title: "Your session has ended", line: "Sign in again to go back to the page you were on.", action: "Sign in" },
  "signed-out": { title: "You are signed out", line: "Sign in again when you need Saros.", action: "Sign in" },
  denied: { title: "Access denied", line: "This account cannot enter Saros. Use another account, or ask a Saros administrator for access.", action: "Use another account" },
  "idp-unreachable": { title: "The identity provider did not answer", line: "Saros could not reach the service that signs you in. Try again in a moment.", action: "Try again" },
  "check-failed": { title: "Saros could not check your session", line: "The service did not answer as it should. Try again in a moment.", action: "Try again" },
  failed: { title: "Sign-in did not finish", line: "Try again. If it keeps happening, tell a Saros administrator.", action: "Try again" },
  stale: { title: "That sign-in is no longer valid", line: "It took too long, or was started in another window. Start again here.", action: "Sign in" },
};

export function signInCopy(state: SignInState | null): DoorCopy {
  return state ? STATES[state] : WAY_IN;
}

/** Said while the browser is on its way to the identity provider. */
export const SIGNING_IN = { button: "Signing in", line: "Taking you to your sign-in page." };

const REASONS: Record<string, { title: string; line: string }> = {
  unassigned: { title: "A role is required to access Saros", line: "Ask an administrator for a role, then sign in again." },
  "iap-missing": { title: "This console is reached through Google sign-in", line: "Open the console at its published address." },
  "iap-invalid": { title: "Your Google sign-in could not be verified", line: "Try again; if it continues, contact the platform team." },
  disabled: { title: "An administrator has ended your access", line: "Ask an administrator if you need access again." },
};

/** An unknown reason says only that this account was not let in. */
export function noAccessReason(reason: string): { title: string; line: string } {
  return Object.hasOwn(REASONS, reason) ? REASONS[reason]! : { title: "Access denied", line: "This account cannot enter Saros. Ask a Saros administrator for access." };
}
