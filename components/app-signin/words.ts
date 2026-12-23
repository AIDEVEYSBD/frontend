import type { AttemptStep, Fixer, SetupItem, SetupItemId, SetupReport, SetupState, StepId } from "@/lib/api/app-signin";
import type { ChipTone } from "../kit/primitives";

/** The words of an app's sign-in. No codes: every fault is the service's own sentence plus who fixes it. */

export const FIXER: Record<Fixer, string> = {
  devops: "the team that runs Saros",
  saros_admin: "a Saros administrator",
  second_admin: "a second Saros administrator",
  app_team: "the app's team",
};
export const ITEM: Record<SetupItemId, string> = {
  issuer: "Address for apps",
  signing_key: "Signing key",
  issuer_answers: "Address answers",
  client_id: "Connection",
  redirect_uri: "Return address",
  secret: "Secret",
  back_channel: "Sign-out message",
};
export const STATE: Record<SetupState, { tone: ChipTone; word: string }> = {
  ok: { tone: "ok", word: "works" },
  fault: { tone: "err", word: "needs fixing" },
  unknown: { tone: "neutral", word: "not seen yet" },
  not_needed: { tone: "neutral", word: "not needed" },
};

/** A stored setting is only "set": "works" is kept for what was seen to work. */
export function wordOf(i: Pick<SetupItem, "item" | "state">): string {
  if (i.state === "ok" && (i.item === "issuer" || i.item === "signing_key" || i.item === "client_id")) return "set";
  return i.item === "issuer_answers" && i.state === "unknown" ? "not checked" : STATE[i.state].word;
}

export const TEST_STEPS: { step: StepId; name: string; waiting: string; done: string; optional?: true }[] = [
  { step: "authorize", name: "The app sends you to Saros", waiting: "Waiting for you to sign in to the app.", done: "The app came from a registered address." },
  { step: "access", name: "Saros lets you in", waiting: "Saros checks that you have a role in this app.", done: "You have a role in this app." },
  { step: "token", name: "The app proves who it is", waiting: "The app shows its client ID and secret.", done: "Its client ID and secret are right." },
  { step: "userinfo", name: "The app reads your access again", waiting: "Optional. Some apps only use what they got at sign-in.", done: "It read your roles and scopes.", optional: true },
];

/** One person's failed sign-in never changes the card, so it always says where to look. */
export const IF_FAILING = "If people cannot sign in, run Test sign-in: it names the step that fails and who fixes it.";

const INDIA = ["Asia/Kolkata", "Asia/Calcutta"];
/** A moment in the reader's own time zone, with its name: "24 Dec 2026, 09:30 IST". `zone` only for a test. */
export function whenHere(iso: string | null | undefined, zone?: string): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return "";
  const f = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short", timeZone: zone });
  const india = INDIA.includes(f.resolvedOptions().timeZone);
  return f.formatToParts(new Date(t)).map((p) => (p.type === "timeZoneName" && india ? "IST" : p.value)).join("");
}
export const worksUntil = (iso: string): string => `The old secret works until ${whenHere(iso)}.`;

export type Verdict = "waiting" | "passed" | "failed";
export const stepOf = (r: SetupReport | null, id: StepId): AttemptStep | null => r?.attempt?.steps.find((s) => s.step === id) ?? null;

/** Passed only when the app proved itself in this very sign-in; any failed step fails it. */
export function verdict(r: SetupReport | null): Verdict {
  if (r?.attempt?.steps.some((s) => !s.ok)) return "failed";
  return stepOf(r, "token")?.ok ? "passed" : "waiting";
}

/** Nobody has arrived from the app: the likely cause is the app's own server, which Saros cannot see. */
export function quietText(items: SetupItem[]): string {
  const at = items.find((i) => i.item === "issuer")?.value ?? "Saros's address";
  const inside = items.some((i) => i.item === "issuer_answers" && i.sentence.includes("private address")) ? " It is a private address, so the app's server must be on the company's network." : "";
  return `Nobody has come from the app yet. If the app shows an error before it sends you to Saros, its server probably cannot reach ${at}.${inside} ${fixedBy("app_team")}`;
}

export const fixedBy = (who: Fixer | null): string => (who ? `To fix: ${FIXER[who]}.` : "");
export const broken = (items: SetupItem[]): SetupItem[] => items.filter((i) => i.state === "fault");
/** The deployment's own faults: with one of these no app can sign in, whatever its settings. */
export const deploymentFaults = (items: SetupItem[]): SetupItem[] => broken(items).filter((i) => i.item === "issuer" || i.item === "signing_key" || i.item === "issuer_answers");

export const SENTENCE_CASE = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? "" : ".") : "");
