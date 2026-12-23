import type { SignInState } from "./sign-in";

/** The words of the front door (components/sign-in.tsx): what happened, and what to do next, one short line each. Pure. */

/** The one line saying what Saros is for. */
export const SAROS_IS = "See, approve and control what your AI agents do.";

export type DoorTone = "neutral" | "ok" | "warn" | "err";
/** `icon` is a name of the kit's Icon; it only repeats what the title says. */
export interface DoorCopy {
  title: string;
  line: string;
  action: string;
  icon?: "queued" | "done" | "lock24" | "warning" | "failed" | "link24" | "person";
  /** The icon is drawn at laptop widths only, where it keeps the title at the same height in every state. */
  wide?: boolean;
  tone: DoorTone;
  /** The action is unlikely to help: it is offered, not pressed on the person. */
  quiet?: boolean;
}

const WAY_IN: DoorCopy = { title: "Sign in to Saros", line: "Use your work account.", action: "Sign in", icon: "person", wide: true, tone: "neutral" };

const STATES: Record<SignInState, DoorCopy> = {
  expired: { title: "Your session has ended", line: "Sign in again to go back to the page you were on.", action: "Sign in", icon: "queued", tone: "neutral" },
  "signed-out": { title: "You are signed out", line: "Sign in again when you need Saros.", action: "Sign in", icon: "done", tone: "ok" },
  denied: { title: "Access denied", line: "This account cannot enter Saros. Use another account, or ask a Saros administrator for access.", action: "Use another account", icon: "lock24", tone: "err" },
  "idp-unreachable": { title: "Sign-in is not available", line: "Saros could not reach the service that checks your work account. Try again in a moment.", action: "Try again", icon: "warning", tone: "warn" },
  "check-failed": { title: "Saros could not open this page", line: "It could not check that you are signed in. Try again in a moment.", action: "Try again", icon: "warning", tone: "warn" },
  failed: { title: "Sign-in did not finish", line: "Try again. If it keeps happening, tell a Saros administrator when it happened.", action: "Try again", icon: "failed", tone: "err" },
  stale: { title: "That sign-in is no longer valid", line: "It took too long, or was started in another window. Start again here.", action: "Sign in", icon: "queued", tone: "neutral" },
};

export function signInCopy(state: SignInState | null): DoorCopy {
  return state ? STATES[state] : WAY_IN;
}

/** The line of a failed sign-in when the service logged a reference for it, shown below with its time. */
export const QUOTE_THIS = "Try again. If it keeps happening, give a Saros administrator this reference and time.";

/** Said while the browser is on its way: on the button, and to a screen reader. */
export const SIGNING_IN = { button: "Signing in", line: "Signing in. Taking you to your company's sign-in page." };
export const TRYING_AGAIN = { button: "Trying again", line: "Trying again." };

const AGAIN = { action: "Sign in again", icon: "lock24", tone: "err" } as const;
const REASONS: Record<string, DoorCopy> = {
  unassigned: { ...AGAIN, title: "A role is required to access Saros", line: "Ask an administrator for a role, then sign in again." },
  "iap-missing": { title: "This is not the right address for Saros", line: "Use the link your team gave you. If you do not have one, ask a Saros administrator.", action: "Try again", icon: "link24", tone: "warn", quiet: true },
  "iap-invalid": { ...AGAIN, title: "Your sign-in could not be verified", line: "Try again. If it keeps happening, tell a Saros administrator." },
  disabled: { ...AGAIN, action: "Sign out", title: "An administrator has ended your access", line: "Ask an administrator if you need access again." },
};

/** An unknown reason says only that this account was not let in. */
export function noAccessCopy(reason: string): DoorCopy {
  return Object.hasOwn(REASONS, reason) ? REASONS[reason]! : { ...AGAIN, title: "Access denied", line: "This account cannot enter Saros. Ask a Saros administrator for access." };
}
