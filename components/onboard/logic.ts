/**
 * The Onboard wizard, as data: what each kind of thing onboards through, the sign-in app's draft, its checks (the
 * addresses Saros will refuse are said before anything is sent) and the one set-up request it becomes. Pure.
 */
import { whereBody, type AppSetup, type Where } from "@/lib/api/access-ui";

/** What is being onboarded. */
export type What = "signin" | "chatbot" | "rag" | "agent" | "system";

export const WHAT_OPTIONS: { id: What; name: string; gloss: string }[] = [
  { id: "signin", name: "A web app that signs people in through Saros", gloss: "Sign-in and access only: who may use the app and what they may do in it." },
  { id: "chatbot", name: "A chatbot", gloss: "An app that talks to a model through Saros, screened and within limits." },
  { id: "rag", name: "A chatbot with documents", gloss: "A chatbot that answers from your documents (retrieval), with who may read which." },
  { id: "agent", name: "An agent", gloss: "Software that acts with tools on its own, within the limits you set." },
  { id: "system", name: "A multi-agent system", gloss: "Several agents that work together under one key and one policy, each named in its own calls." },
];

/** The sign-in app path's steps, after "What is it?". */
export const SIGNIN_STEPS = ["What is it?", "Name and owner", "Sign-in addresses", "Actions and roles", "Who gets access", "Review"] as const;

/** The steps a choice shows: only what applies. The AI paths' steps after the first are the onboarding bundle's. */
export function stepsFor(what: What | "", aiSteps: readonly string[]): string[] {
  if (what === "signin") return [...SIGNIN_STEPS];
  if (!what) return ["What is it?"];
  return ["What is it?", ...aiSteps];
}

/** What the older form takes: it has no place to name the agents inside a system. */
export const OLDER_OPTIONS = WHAT_OPTIONS.filter((o) => o.id !== "system");

/** The onboarding bundle's kind for an AI choice: a chatbot (with or without documents) is an application. */
export const bundleKind = (what: What): "agent" | "application" => (what === "agent" || what === "system" ? "agent" : "application");

/* ═══════════════════ the sign-in app ═══════════════════ */

export interface ActionRow {
  name: string;
  means: string;
}

export interface RoleRow {
  name: string;
  label: string;
  actions: string[];
}

export interface AccessPick {
  /** `user:<id>` or `group:<object id>`. */
  principal: string;
  /** Who it is, as shown. */
  label: string;
  role: string;
  /** Where it applies: "everywhere" (picked) or scope references. */
  where: Where;
}

export interface SigninDraft {
  label: string;
  owner: string;
  /** How the app keeps its credentials: a backend with a secret, or a browser or mobile app (PKCE only). */
  client: "secret" | "public";
  redirects: string;
  logouts: string;
  backchannel: string;
  home: string;
  actions: ActionRow[];
  roles: RoleRow[];
  access: AccessPick[];
  ticket: string;
}

/** Example rows the admin edits: what most apps need, in their own words. */
export function exampleActions(): ActionRow[] {
  return [
    { name: "view", means: "See records" },
    { name: "edit", means: "Change records" },
    { name: "approve", means: "Approve requests" },
  ];
}

export function exampleRoles(): RoleRow[] {
  return [
    { name: "viewer", label: "Viewer", actions: ["view"] },
    { name: "editor", label: "Editor", actions: ["view", "edit"] },
    { name: "approver", label: "Approver", actions: ["view", "approve"] },
  ];
}

export function emptySignin(owner = ""): SigninDraft {
  return { label: "", owner, client: "secret", redirects: "", logouts: "", backchannel: "", home: "", actions: exampleActions(), roles: exampleRoles(), access: [], ticket: "" };
}

/** The app's short name, made from the name typed (lower case, digits, dashes), as Saros keys apps. */
export function shortName(label: string): string {
  const s = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
  if (!s) return "";
  const lead = /^[a-z]/.test(s) ? s : `app-${s}`.slice(0, 63);
  return lead.length < 2 ? `${lead}-app` : lead;
}

/** An action's short name from its words ("Close a case" reads close-a-case), when the admin typed words. */
export function keyOf(words: string): string {
  return words
    .toLowerCase()
    .replace(/[^a-z0-9_.:-]+/g, "_")
    .replace(/^[^a-z]+/, "")
    .replace(/_+$/, "")
    .slice(0, 63);
}

export const lines = (s: string): string[] => s.split(/\s+/).map((x) => x.trim()).filter(Boolean);

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Why an address the app receives people at would be refused, or "" (https; plain http only to this computer). */
export function redirectProblem(url: string, what: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return `${what}: "${url}" is not a full address (it starts with https://).`;
  }
  if (url.includes("*")) return `${what}: no wildcards; list each address exactly.`;
  if (u.hash || url.includes("#")) return `${what}: an address cannot end in a #part.`;
  if (u.username || u.password) return `${what}: an address cannot carry a user name or password.`;
  if (u.protocol === "https:") return "";
  if (u.protocol === "http:" && LOOPBACK.has(u.hostname)) return "";
  return `${what}: "${url}" must start with https:// (plain http only for this computer, localhost).`;
}

/** Why an address Saros itself calls or links to would be refused (back-channel sign-out, the app's home page), or "": https always. */
export function httpsOnlyProblem(url: string, what: string): string {
  const base = redirectProblem(url, what);
  if (base) return base;
  return url.startsWith("https://") ? "" : `${what}: Saros needs https here, even on this computer.`;
}

/** Every address problem, before anything is sent. */
export function addressProblems(d: Pick<SigninDraft, "redirects" | "logouts" | "backchannel" | "home">): string[] {
  const out: string[] = [];
  const back = lines(d.redirects);
  if (!back.length) out.push("Give at least one address the app receives people at after they sign in.");
  if (new Set(back).size !== back.length) out.push("An address is listed twice.");
  for (const u of back) {
    const p = redirectProblem(u, "Sign-in return address");
    if (p) out.push(p);
  }
  for (const u of lines(d.logouts)) {
    const p = redirectProblem(u, "Sign-out return address");
    if (p) out.push(p);
  }
  if (d.backchannel.trim()) {
    const p = httpsOnlyProblem(d.backchannel.trim(), "Sign-out notice address");
    if (p) out.push(p);
  }
  if (d.home.trim()) {
    const p = httpsOnlyProblem(d.home.trim(), "App home page");
    if (p) out.push(p);
  }
  return out;
}

const ACTION = /^[a-z][a-z0-9_.:-]{0,62}$/;
const ROLE = /^[a-z][a-z0-9_-]{0,62}$/;

/** What stops a step of the sign-in path, in plain words. */
export function signinProblems(step: number, d: SigninDraft): string[] {
  const out: string[] = [];
  if (step === 1) {
    if (!d.label.trim()) out.push("Give the app a name.");
    else if (!shortName(d.label)) out.push("The name needs at least one letter.");
    if (!d.owner.trim()) out.push("Say who owns the app.");
  }
  if (step === 2) out.push(...addressProblems(d));
  if (step === 3) {
    const names = d.actions.map((a) => a.name.trim()).filter(Boolean);
    if (!names.length) out.push("List at least one thing people do in the app.");
    const bad = names.find((n) => !ACTION.test(n));
    if (bad) out.push(`"${bad}": a short name in lower case (letters, digits, . _ : -), starting with a letter.`);
    if (new Set(names).size !== names.length) out.push("Two actions have the same short name.");
    const roles = d.roles.filter((r) => r.name.trim());
    if (!roles.length) out.push("Add at least one role.");
    const badRole = roles.find((r) => !ROLE.test(r.name.trim()));
    if (badRole) out.push(`Role "${badRole.name}": a short name in lower case (letters, digits, _ -), starting with a letter.`);
    if (new Set(roles.map((r) => r.name.trim())).size !== roles.length) out.push("Two roles have the same short name.");
    const empty = roles.find((r) => !r.actions.some((a) => names.includes(a)));
    if (empty) out.push(`Role "${empty.label || empty.name}" may do nothing yet: tick at least one action.`);
  }
  if (step === 4) {
    const roles = new Set(d.roles.map((r) => r.name.trim()).filter(Boolean));
    const stray = d.access.find((a) => !roles.has(a.role));
    if (stray) out.push(`${stray.label}: pick one of the app's roles.`);
  }
  return out;
}

/** The one set-up request: the app, its actions and roles, its sign-in, and the access chosen, approved together. */
export function setupBody(d: SigninDraft): AppSetup {
  const names = d.actions.map((a) => a.name.trim()).filter(Boolean);
  const roles = d.roles.filter((r) => r.name.trim());
  const body: AppSetup = {
    name: shortName(d.label),
    label: d.label.trim(),
    actions: d.actions.filter((a) => a.name.trim()).map((a) => ({ name: a.name.trim(), ...(a.means.trim() ? { means: a.means.trim() } : {}) })),
    roles: roles.map((r) => ({ name: r.name.trim(), ...(r.label.trim() ? { label: r.label.trim() } : {}), actions: r.actions.filter((a) => names.includes(a)) })),
    client: {
      name: d.label.trim(),
      kind: d.client === "public" ? "public" : "confidential",
      auth_method: d.client === "public" ? "none" : "client_secret_basic",
      redirect_uris: lines(d.redirects),
      ...(lines(d.logouts).length ? { post_logout_redirect_uris: lines(d.logouts) } : {}),
      ...(d.backchannel.trim() ? { backchannel_logout_uri: d.backchannel.trim() } : {}),
      ...(d.home.trim() ? { home_url: d.home.trim() } : {}),
      // What Saros shows a person it turns away: who to ask.
      ...(d.owner.trim() ? { request_access: `Ask ${d.owner.trim()} for access.`.slice(0, 200) } : {}),
    },
  };
  if (d.access.length) body.grants = d.access.map((a) => ({ principal: a.principal, role: a.role, ...whereBody(a.where), ...(d.ticket.trim() ? { granted_via: d.ticket.trim() } : {}) }));
  return body;
}

/** The line the review step closes with. `waits`: a new app going live takes two admins here (null: not known). */
export function reviewLine(d: Pick<SigninDraft, "access">, waits: boolean | null): string {
  const access = d.access.length ? "the app, its sign-in and the access above" : "the app and its sign-in";
  if (waits === false) return `This sets up ${access} at once.${d.access.length ? "" : " Give people access next."}`;
  if (waits === null) return `This sets up ${access}. It may wait for a second person.`;
  return d.access.length
    ? "This goes for approval as one request: the app, its sign-in and the access above. The admin who approves cannot be one of the people given access here."
    : "This goes for approval as one request: the app and its sign-in. Give people access once it is approved.";
}
