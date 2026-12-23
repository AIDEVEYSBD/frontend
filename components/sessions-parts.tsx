"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Mono, Status, Tag, type Tone } from "./ui";
import { ago, initialsOf } from "./identity-shared";
import { whenFull } from "./dataset-parts";
import type { Session, SessionKind, SessionState } from "@/lib/api/pending";

/**
 * What the sessions list, its session modal and its confirm dialogs share: how
 * a session's kind, state, client and times are worded, and what ending one
 * stops. Nothing here holds a record.
 */

export const KIND_WORD: Record<SessionKind, { one: string; many: string; glyph: string }> = {
  person: { one: "Person", many: "People", glyph: "P" },
  agent: { one: "Agent", many: "Agents", glyph: "A" },
  tool_server: { one: "Tool server", many: "Tool servers", glyph: "T" },
};
export const kindWord = (k: string): string => KIND_WORD[k as SessionKind]?.one ?? k.replace(/_/g, " ");

export const STATE_TONE: Record<SessionState, Tone> = { active: "ok", idle: "warn", expired: "neutral", revoked: "err" };

/** A session in use now: seen within the platform's live window. */
export const isLive = (s: Session): boolean => s.state === "active" || s.state === "idle";

/**
 * A session that can be ended: any not already ended. Ending acts on the
 * caller, not on a cookie, so a person or a key not seen lately ("expired")
 * still has something to stop: the person can come back, the key still works.
 * An attached agent's own key (client `sdk`) is not ended here: the platform
 * keeps one session per agent, so ending it could only cut off the whole agent.
 * Its runs are stopped one by one, and the agent is blocked on its record. A run's use of a tool server
 * (`tool_server`) is not a connection the platform holds: there is nothing
 * to end, and the platform refuses it (409); removing the server from the
 * registry stops calls to it.
 */
export const isEndable = (s: Session): boolean => s.state !== "revoked" && !attachedKey(s) && s.kind !== "tool_server";

/** An attached agent's session: its own key at the SDK, gateway and broker doors. */
export const attachedKey = (s: Session): boolean => s.kind === "agent" && s.client.kind === "sdk";

/** A registered application's key at the model gateway: ending it blocks the application, it does not revoke the key. */
export const applicationKey = (s: Session): boolean => s.kind === "agent" && s.client.kind === "api_key" && s.target.id === "gateway";

const CLIENT_WORD: Record<string, string> = {
  browser: "Browser",
  api_key: "API key", // pragma: allowlist secret (a client kind and its label)
  workload: "Workload sign-in",
  sdk: "SDK",
  mcp_client: "Tool client",
  platform: "The platform",
};
/** A client's kind as the page names it; a word the page does not know is shown as it was sent. */
export const clientWord = (k: string): string => CLIENT_WORD[k] ?? k.replace(/_/g, " ");

const TARGET_WORD: Record<string, string> = { console: "Console", gateway: "Model gateway", tool_server: "Tool server" };
export const targetWord = (k: string): string => TARGET_WORD[k] ?? k.replace(/_/g, " ");

/** Whether a name already says what its kind would: the second line is then left out. */
export const sameWord = (name: string, word: string): boolean => name.trim().toLowerCase().replace(/^the /, "") === word.trim().toLowerCase().replace(/^the /, "");

/** `in 12m`, `in 3h`, `in 5d` for a time ahead; `3h ago` for one behind; "" when there is no time to tell. */
export function until(iso: string | null | undefined, now: number): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  if (t <= now) return ago(iso, now);
  const mins = Math.round((t - now) / 60000);
  if (mins < 1) return "in under a minute";
  if (mins < 60) return `in ${mins}m`;
  const h = Math.round(mins / 60);
  if (h < 24) return `in ${h}h`;
  return `in ${Math.round(h / 24)}d`;
}

/** Whether the session is the tool-server kind held for an agent, or an agent's own: either way an owner answers for it. */
export const forAgent = (s: Session): boolean => s.kind === "agent" || (s.kind === "tool_server" && s.principal.kind === "agent");

/** The second line under a name: a person's email, an agent's owner. */
export function whoLine(s: Session): string {
  if (forAgent(s)) return s.owner ? `owned by ${s.owner.name}` : "no owner recorded";
  return s.principal.email || s.principal.id;
}

/** What a session is connected to, as it reads inside a sentence. */
export function targetPhrase(s: Session): string {
  if (s.target.kind === "console") return "the console";
  if (s.target.kind === "gateway") return "the model gateway";
  return s.target.name || s.target.id;
}

/** What ending this one session does, in the platform's terms: ending stops the caller from its next request. */
export function consequence(s: Session): string {
  const who = s.principal.name || s.principal.id;
  if (s.kind === "person") return `Ending it holds ${who} out of ${targetPhrase(s)} until an administrator lets them back.`;
  if (applicationKey(s)) return `Blocks ${who} until an admin unblocks it on its record. Its key is not revoked.`;
  if (s.kind === "agent" && s.client.kind === "api_key") return `Ending it revokes the API key ${who} for good.`;
  if (s.kind === "agent" && s.client.kind === "workload") return `Ending it refuses every token issued to ${who} until then.`;
  if (attachedKey(s)) return "Saros keeps one session for the whole agent, so it can't be ended on its own. Stop its open runs instead, or block the agent on its record.";
  if (s.kind === "tool_server") return "Nothing is held open; to stop calls to it, remove the server under Tools, Tool servers.";
  return `Ending it stops ${who} from its next request.`;
}

/** What ending one session did, said once it is done. */
export function endedLine(s: Session): string {
  const who = s.principal.name || s.principal.id;
  if (s.kind === "person") return `${who} is held out of ${targetPhrase(s)} until an administrator lets them back.`;
  if (applicationKey(s)) return `${who} is blocked: its calls are refused until an admin unblocks it on its record. Its key is not revoked.`;
  if (s.kind === "agent" && s.client.kind === "api_key") return `The API key ${who} is revoked for good.`;
  if (s.kind === "agent" && s.client.kind === "workload") return `Every token issued to ${who} until now is refused.`;
  return `The session of ${who} is ended.`;
}

/** What ending several does, in one line: a few words for each kind of caller among them; "" when none applies. */
export function consequences(rows: Session[]): string {
  const out: string[] = [];
  if (rows.some((s) => s.kind === "person")) out.push("holds people out");
  if (rows.some((s) => s.kind === "agent" && s.client.kind === "api_key" && !applicationKey(s))) out.push("revokes API keys for good");
  if (rows.some((s) => s.kind === "agent" && s.client.kind === "workload")) out.push("refuses workload tokens issued until then");
  const line = out.join(", ");
  const apps = rows.filter(applicationKey).map((s) => s.principal.name || s.principal.id);
  return [apps.length ? `Blocks ${apps.join(", ")} until an admin unblocks ${apps.length === 1 ? "it" : "them"}.` : "", line ? `Ending ${apps.length ? "the others" : "them"} ${line}.` : ""].filter(Boolean).join(" ");
}

/**
 * The button, the question and the outcome of ending these sessions. Ending an
 * application's session blocks the application, so it is called that, never
 * "End session"; a mixed selection says both.
 */
export function endWords(rows: Session[]): { go: string; title: string; done: string } {
  const apps = rows.filter(applicationKey).length;
  const ends = rows.length - apps;
  const n = (k: number, word: string) => `${k.toLocaleString("en-GB")} ${word}${k === 1 ? "" : "s"}`;
  const who = rows[0] ? rows[0].principal.name || rows[0].principal.id : "";
  if (rows.length === 1) return apps ? { go: "Block app", title: `Block ${who}?`, done: endedLine(rows[0]) } : { go: "End session", title: `End the session of ${who}?`, done: endedLine(rows[0]) };
  if (!apps) return { go: `End ${n(ends, "session")}`, title: `End ${n(ends, "session")}?`, done: `${n(ends, "session")} were ended.` };
  if (!ends) return { go: `Block ${n(apps, "app")}`, title: `Block ${n(apps, "app")}?`, done: `${n(apps, "app")} are blocked until an admin unblocks them.` };
  const both = `Block ${n(apps, "app")}, end ${n(ends, "session")}`;
  return { go: both, title: `${both}?`, done: `Blocked ${n(apps, "app")} and ended ${n(ends, "session")}.` };
}

/** The mark beside a name: a person's initials on the ink, a letter for an agent or a tool server connection. */
export function SessionGlyph({ session: s, size = "size-6 text-[10px]" }: { session: Session; size?: string }) {
  if (s.kind === "person") return <span className={`grid shrink-0 place-items-center rounded-full bg-ink font-semibold text-on-ink ${size}`}>{initialsOf(s.principal.name || s.principal.email || s.principal.id)}</span>;
  return (
    <span className={`grid shrink-0 place-items-center rounded-md font-semibold text-on-solid ${size}`} style={{ background: s.kind === "agent" ? "var(--t-c2)" : "var(--t-c7)" }}>
      {KIND_WORD[s.kind]?.glyph ?? "?"}
    </span>
  );
}

export function SessionState({ state }: { state: string }) {
  return <Status tone={STATE_TONE[state as SessionState] ?? "neutral"}>{state ? state.charAt(0).toUpperCase() + state.slice(1) : state}</Status>;
}

/** The names a confirm dialog lists: who, what kind, and what each is connected to. */
export function Affected({ rows }: { rows: Session[] }) {
  return (
    <span className="flex max-h-[168px] flex-col gap-1 overflow-y-auto rounded-sm border border-line bg-canvas px-2 py-1.5">
      {rows.map((s) => (
        <span key={s.id} className="flex flex-wrap items-baseline gap-x-2 text-[11.5px] leading-[1.5]">
          <span className="font-medium text-fg">{s.principal.name || s.principal.id}</span>
          <span className="text-faint">
            {kindWord(s.kind).toLowerCase()}, {s.client.name} to {targetPhrase(s)}
          </span>
        </span>
      ))}
    </span>
  );
}

function Fact({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 border-b border-line py-2 text-[12px] last:border-0">
      <dt className="w-[120px] shrink-0 text-faint">{k}</dt>
      <dd className="flex min-w-0 grow flex-col gap-0.5 break-words text-fg">{children}</dd>
    </div>
  );
}

const sub = "text-[11px] text-faint";
const link = "focusable w-fit rounded-sm text-[11.5px] text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg";

/**
 * One session, whole, as the body of the modal a row opens: the full record,
 * what it did lately when the door keeps that, and what ending it stops. The
 * modal (components/drill.tsx) holds the title, the End buttons and Close.
 */
export function SessionDetail({
  session: s,
  now,
  mine,
  issuedToClient,
  note,
  notBuilt = [],
}: {
  session: Session;
  now: number;
  /** The session is the signed-in person's own. */
  mine: boolean;
  /** Live sessions issued to the same client registration, this one among them; empty when it has none. */
  issuedToClient: Session[];
  /** What the last action on this session came to, when it did not end it. */
  note?: ReactNode;
  /** The list's `not_built`: a field named there reads "not built", never "none". */
  notBuilt?: string[];
}) {
  const who = s.principal.name || s.principal.id;
  const live = isLive(s);
  const activity = s.activity;
  const activityUnbuilt = notBuilt.some((f) => f === "activity" || f.endsWith(".activity"));

  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-3 border-b border-line px-4 py-3">
        <SessionGlyph session={s} size="size-9 text-[12.5px]" />
        <span className="flex min-w-0 grow flex-col gap-1.5">
          <span className="flex flex-wrap items-center gap-1.5">
            <Tag>{kindWord(s.kind)}</Tag>
            <SessionState state={s.state} />
            {mine && <Tag>you</Tag>}
          </span>
          <span className="text-[11.5px] leading-[1.5] text-faint">
            {note ?? (s.state === "revoked" ? "Ended by an administrator." : mine ? "Your own session; another administrator can end it." : consequence(s))}
          </span>
        </span>
      </div>
      <dl className="flex flex-col px-4 py-1.5">
        <Fact k={s.kind === "tool_server" ? "Held for" : "Who"}>
          <span>{who}</span>
          {s.principal.email && <span className={sub}>{s.principal.email}</span>}
          <Mono className="text-[10.5px] break-all">{s.principal.id}</Mono>
          <Link href={s.principal.kind === "agent" ? `/access/machines?identity=${encodeURIComponent(s.principal.id)}` : `/access/users?person=${encodeURIComponent(s.principal.id)}`} className={link}>
            Open this identity
          </Link>
        </Fact>
        {forAgent(s) && (
          <Fact k="Answers for it">
            {s.owner ? (
              <>
                <span>{s.owner.name}</span>
                {(s.owner.email || s.owner.team) && <span className={sub}>{[s.owner.email, s.owner.team].filter(Boolean).join(" · ")}</span>}
              </>
            ) : (
              <span className="text-warn">No owner is recorded for this agent.</span>
            )}
          </Fact>
        )}
        <Fact k="Connected with">
          <span>{s.client.name}</span>
          {!sameWord(s.client.name, clientWord(s.client.kind)) && <span className={sub}>{clientWord(s.client.kind)}</span>}
        </Fact>
        {s.client.registration && (
          <Fact k="Client registration">
            <Mono className="text-[11px] break-all text-fg">{s.client.registration}</Mono>
            <span className={sub}>{issuedToClient.length === 1 ? "The only live session issued to it." : `${issuedToClient.length.toLocaleString("en-GB")} live sessions issued to it.`}</span>
          </Fact>
        )}
        <Fact k="Connected to">
          <span>{s.target.name}</span>
          {!sameWord(s.target.name, targetWord(s.target.kind)) && <span className={sub}>{targetWord(s.target.kind)}</span>}
          {s.target.kind === "tool_server" && (
            <Link href="/configuration#tools" className={link}>
              Open tool servers
            </Link>
          )}
        </Fact>
        <Fact k="Started">
          <span className="tnum">{whenFull(s.started_at)}</span>
          <span className={sub}>{ago(s.started_at, now)}</span>
        </Fact>
        <Fact k="Last active">
          {s.last_seen_at ? (
            <>
              <span className="tnum">{whenFull(s.last_seen_at)}</span>
              <span className={sub}>{ago(s.last_seen_at, now)}</span>
            </>
          ) : (
            <span className="text-ghost">not recorded</span>
          )}
        </Fact>
        <Fact k={live ? "Ends" : s.state === "expired" ? "Expired" : "Was due to end"}>
          {s.expires_at ? (
            <>
              <span className="tnum">{whenFull(s.expires_at)}</span>
              <span className={sub}>{live ? `must be renewed ${until(s.expires_at, now)}` : until(s.expires_at, now)}</span>
            </>
          ) : (
            <span className="text-ghost">no end is recorded</span>
          )}
        </Fact>
        <Fact k="Issued by">
          <span>{s.issued_by?.name || <span className="text-ghost">not recorded</span>}</span>
          {s.issued_by?.server && (
            <Link href="/authorization" className={link}>
              Open authorization servers
            </Link>
          )}
        </Fact>
        {s.ip && (
          <Fact k="Address">
            <Mono className="text-[11px] text-fg">{s.ip}</Mono>
          </Fact>
        )}
        <Fact k="Session">
          <Mono className="text-[11px] break-all text-fg">{s.id}</Mono>
        </Fact>
      </dl>

      <div className="flex flex-col border-t border-line">
        <div className="flex items-center gap-2 border-b border-line bg-raise/55 px-4 py-2">
          <span className="text-[12px] font-semibold">Recent activity</span>
          {activity && <span className="tnum text-[11px] text-faint">{activity.length.toLocaleString("en-GB")}</span>}
        </div>
        {activity === undefined && (
          <p className="px-4 py-3 text-[12px] text-faint">{activityUnbuilt ? "Not built" : "The record carries no activity for this session."}</p>
        )}
        {activity && activity.length === 0 && <p className="px-4 py-3 text-[12px] text-faint">Nothing has been recorded on this session yet.</p>}
        {(activity ?? []).map((a, i) => (
          <div key={`${a.at}:${i}`} className="flex items-baseline gap-3 border-b border-line px-4 py-2 last:border-0">
            <span className="tnum w-[58px] shrink-0 text-[11px] text-faint" title={whenFull(a.at)}>
              {ago(a.at, now)}
            </span>
            <span className="flex min-w-0 grow flex-col gap-0.5">
              <span className="text-[12px] break-words text-fg">{a.action}</span>
              {a.detail && <span className="font-mono text-[10.5px] break-all text-faint">{a.detail}</span>}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
