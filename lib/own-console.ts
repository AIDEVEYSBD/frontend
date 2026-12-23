/**
 * A team's own console and the agent that runs its use case, as the register records them: what is set now, what may be chosen, and
 * what stops a change. Pure; the service checks every rule again.
 */

export interface Worker {
  id: string;
  kind: string;
  name: string;
  consoleUrl: string;
  /** The agent named to run it; "" when it runs itself or nobody does yet. */
  runner: string;
  retired: boolean;
  /** Its use case and whether that is approved; null when it has none. */
  useCase: { name: string; approved: boolean } | null;
}
export interface Standing {
  me: Worker;
  all: Worker[];
  /** The address stands as the deployment's setting gave it. */
  fromDeployment: boolean;
  runnerText: string;
  waits: { by: string; runner: string } | null | "unread";
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export function workerOf(v: unknown): Worker {
  const o = obj(v);
  const u = o.use_case ? obj(o.use_case) : null;
  return { id: str(o.id), kind: str(o.kind), name: str(o.name) || str(o.id), consoleUrl: str(o.console_url), runner: str(o.runner), retired: Boolean(o.retired), useCase: u && { name: str(u.name) || str(u.id), approved: str(u.state) === "approved" } };
}

export function standingOf(id: string, rows: readonly unknown[], fromDeployment: readonly string[], waits: Standing["waits"]): Standing | null {
  const all = rows.map(workerOf);
  const me = all.find((w) => w.id === id);
  if (!me) return null;
  const by = all.find((w) => w.id === me.runner);
  return { me, all, waits, fromDeployment: Boolean(me.consoleUrl) && fromDeployment.includes(id), runnerText: me.runner ? (by?.name ?? me.runner) : me.kind === "declared" ? "No agent yet" : "It runs itself" };
}

/** Why an address typed cannot be saved, or null. The one on record may stay as it is. */
export function addressProblem(typed: string, now: string): string | null {
  if (!typed || typed === now) return null;
  let at: URL;
  try {
    at = new URL(typed);
  } catch {
    return "Give the whole address, for example https://desk.example.com.";
  }
  if (at.protocol !== "https:" || !/^https:\/\/[^/\\]/i.test(typed)) return "The address must start with https://.";
  if (at.username || at.password || /@/.test(typed.slice(8).split(/[/?#]/)[0])) return "Leave out the user name and password.";
  return typed.length > 500 || /[\s\\]/.test(typed) ? "The address has a space or a character that is not allowed, or is over 500 characters." : null;
}

/**
 * What saving this address would stop. On the register an address says "this is a use case", and a use case's runs start only once it is
 * approved: giving one to an agent that works today without a use case would stop its runs. Nor can the last mark of a use case go.
 */
export function consoleStops(me: Worker, typed: string): string | null {
  if (typed && !me.consoleUrl && !me.runner && me.kind !== "declared" && !me.useCase?.approved)
    return `With an address, ${me.name} counts as a use case, and its runs start only once that is approved. ${me.useCase ? `${me.useCase.name} is not approved yet` : "It has none yet"}: get one approved first, so its runs do not stop.`;
  if (!typed && me.consoleUrl && !me.runner) return "The address cannot be removed while no agent is named to run this: it is what makes its runs need an approved use case. You can change it.";
  return null;
}

/** The agents that may be named to run it, each that may not with why. */
export function choicesOf(me: Worker, all: readonly Worker[]): { key: string; title: string; sub?: string; off?: string }[] {
  return all
    .filter((w) => w.kind === "agent" && !w.retired && w.id !== me.id)
    .map((w) => {
      const other = all.find((x) => x.runner === w.id && x.id !== me.id && !x.retired);
      const off = other ? `It runs ${other.name} already.` : w.useCase && w.id !== me.runner ? `It has its own use case: ${w.useCase.name}.` : undefined;
      return { key: w.id, title: w.name, ...(off ? { off } : {}) };
    })
    .sort((a, b) => Number(Boolean(a.off)) - Number(Boolean(b.off)) || a.title.localeCompare(b.title));
}
