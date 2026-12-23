/**
 * What the no-access screen says, from what the service answered: the roles that exist and who can give access now
 * (`accessHelp` on GET /api/auth/session), never a fixed list. Without them, one sentence in their place. Pure.
 */

export interface AccessHelp {
  roles: { name: string; may: string[] }[];
  admins: string[];
  /** Whether a second administrator approves an access change on this deployment. */
  second_person?: boolean;
}

export interface NoAccessCopy {
  title: string;
  signedInAs: string;
  /** What to send an admin: the person's own address (or name). */
  send: string;
  /** The roles that exist, in words, each with what it may do; null when not answered. */
  roles: { name: string; may: string }[] | null;
  /** Who to ask: the admins by name, or the sentence in their place. */
  ask: string;
  /** Only where a second administrator approves it; "" otherwise. */
  second: string;
}

/** Where this deployment's sign-in offers no sign-out of its own (Google sign-in without its sign-out address set). */
export const SWITCH_LINE = "To use another account, sign out of your Google account in this browser, or open Saros in a private window.";

/** A role id in words: `platform_admin` reads "Platform admin". */
export function roleWords(id: string): string {
  const s = id.replace(/[_\-.:]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : id;
}

export function noAccessCopy(who: { name: string; email: string }, help: AccessHelp | null | undefined): NoAccessCopy {
  const me = who.email || who.name;
  const roles = help && Array.isArray(help.roles) && help.roles.length ? help.roles.map((r) => ({ name: roleWords(r.name), may: (r.may ?? []).map((m) => m.trim().replace(/\.$/, "")).filter(Boolean).join("; ") })) : null;
  const admins = help && Array.isArray(help.admins) ? help.admins.filter(Boolean) : null;
  return {
    title: "You're signed in, but you don't have access to Saros yet",
    signedInAs: who.email && who.name && who.email !== who.name ? `${who.name} (${who.email})` : me,
    send: me,
    roles,
    ask: admins && admins.length
      ? `Ask one of the people who can give access: ${admins.join(", ")}. Send them your address and the role you need.`
      : admins
        ? "Nobody can give access right now. Ask the team that runs Saros for your company."
        : "Ask a Saros administrator in your company for a role. Send them your address and the role you need.",
    second: help?.second_person === true ? "A second administrator approves every access change, so it applies once both have acted." : "",
  };
}
