"use client";

import { useEffect, useState } from "react";
import { DrillModal, ConfirmModal } from "../drill";
import { Button, ButtonLink, Chip, SelectBox, TextField } from "../kit/primitives";
import { KebabMenu } from "../kit/Menu";
import { PickOne } from "../pick/pick";
import type { PickOption } from "../pick/logic";
import { Part, RadioCards, ReviewRows, WizardModal } from "../pick/wizard";
import { changeGrant, changeUser, readUserById, readUserRoleSource, revokeGrant, reviewGrant, sentenceOf, type App, type Grant, type PersonRoleSource, type Read, type RoleSource, type User, type Where } from "@/lib/api/access-ui";
import { getJson } from "@/lib/api/http";
import { sendJson } from "@/lib/api/http";
import { readUsers as readSignInRegister, revokeKey, setUserAccess, signOutUser } from "@/lib/api/l2";
import { useSession, signerName } from "@/lib/use-session";
import { CURRENT_USER } from "@/lib/user";
import type { Session, SessionList } from "@/lib/api/pending";
import { APPROVALS_HREF, IAM_SEED, day, endOfDay, isEnvSeedGrant, seedLine, seedShort } from "./logic";
import { type AccessRow, type Named, type PersonKey, SAROS_APP, accessText, activityLine, activityOf, appliesTo, breakGlassLine, directoryAttributes, eventKind, eventText, keysAfterSignOut, lastSeenText, roleName, sentLine, signOutLine, withRevoked } from "./people-logic";
import { ago } from "../identity-shared";
import { WhereAccess, useScopes } from "./who-picker";
import { useApprovers } from "./use-approvers";
import { useRead } from "./parts";
import { personIam } from "./role-source";
import { GoogleCloudLink } from "./role-source-parts";

/**
 * One person (or directory group): who they are, their team, the access they hold and what waits for approval, their
 * live sessions, and every change to them as a button: Give access, Change and Remove on each piece of access, Sign out
 * everywhere and Let back in, the team picker.
 */
export function PersonModal({ row, apps, teams, groupNames = {}, roleSource = null, onClose, onGive, onChanged }: { row: AccessRow; apps: App[] | null; teams: string[]; /** Directory groups' names, where a group holds access (its id otherwise is never shown). */ groupNames?: Record<string, string>; /** Where roles come from on this deployment (GET /api/authz/role-source); null while unread or when it failed (the page says so). */ roleSource?: RoleSource | null; onClose: () => void; onGive: () => void; onChanged: (text: string) => void }) {
  const { session, can } = useSession();
  const may = can("iam");
  const [act, setAct] = useState<{ kind: "ends" | "where" | "review" | "remove"; grant: Grant } | { kind: "team" } | { kind: "out" } | { kind: "link" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const sub = row.signedIn?.sub ?? null;
  const isMe = Boolean(session?.userId && row.kind === "user" && row.id === session.userId);
  const letBack = async () => {
    if (!sub) return;
    setBusy(true);
    setProblem("");
    try {
      await setUserAccess(sub, false, signerName(session, CURRENT_USER.name));
      onChanged(`${row.name} is let back in.`);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const done = (text: string) => {
    setAct(null);
    onChanged(text);
  };
  const u = row.user;
  // Under ROLE_SOURCE=iam, this one person's roles in Google Cloud IAM and the binding behind each (never read for a list).
  const iamOn = roleSource?.mode === "iam" && row.kind === "user";
  const theirIam = useRead<PersonRoleSource | null>(() => (iamOn ? readUserRoleSource(row.id) : Promise.resolve({ state: "ok" as const, data: null })), [iamOn, row.id]);
  const iamRead = theirIam.read;
  const iamOf = iamRead?.state === "ok" && iamRead.data?.iam ? iamRead.data.iam : null;
  const iamView = iamOf ? personIam(row.grants, iamOf, (r) => roleName(SAROS_APP, r, apps)) : null;
  const changeUrl = iamOf?.changeUrl ?? roleSource?.iam?.changeUrl ?? null;
  /** A change to the person's own record (review flag, account state), asked in a small dialog with the optional ticket. */
  const [userChange, setUserChange] = useState<{ title: string; line: string; body: Parameters<typeof changeUser>[1]; did: string } | null>(null);
  const more = [
    ...(u?.reviewFlag ? [{ label: "Mark their move as reviewed", onSelect: () => setUserChange({ title: `Mark ${row.name}'s move as reviewed?`, line: "Their access was checked after they moved or left in the directory.", body: { review_flag: false }, did: `${row.name}'s move is marked as reviewed.` }) }] : []),
    ...(u?.state === "disabled" ? [{ label: "Enable their account", onSelect: () => setUserChange({ title: `Enable ${row.name}'s account?`, line: "Their requests are answered again, by the access they hold.", body: { state: "active" }, did: `${row.name}'s account is enabled.` }) }] : []),
    ...(u && !u.entraOid && session?.via === "oidc" ? [{ label: "Link to their Entra account", onSelect: () => setAct({ kind: "link" }) }] : []),
  ];
  return (
    <DrillModal
      title={row.name}
      subtitle={row.kind === "group" ? "Directory group" : row.email || undefined}
      size="lg"
      onClose={onClose}
      actions={
        <>
          <Button variant={may && !isMe ? "primary" : "disabled"} h={30} disabled={!may || isMe} title={isMe ? "Another admin gives you access." : undefined} onClick={onGive}>
            Give access
          </Button>
          {sub && !isMe && (row.held ? (
            <Button variant="secondary" h={30} disabled={!may || busy} onClick={() => void letBack()}>
              Let back in
            </Button>
          ) : (
            <Button variant="secondary" h={30} disabled={!may} onClick={() => setAct({ kind: "out" })}>
              Sign out everywhere
            </Button>
          ))}
          {may && !isMe && more.length > 0 && <KebabMenu label={`More for ${row.name}`} items={more} />}
        </>
      }
    >
      <div className="flex flex-col gap-5 px-[22px] py-4">
        {problem && <p role="alert" className="text-[12.5px] text-err">{problem}</p>}
        {row.kind === "user" && (
          <ReviewRows
            rows={[
              ["Status", row.user?.state === "disabled" ? <Chip tone="err">Account disabled</Chip> : row.held ? <Chip tone="err">Held out</Chip> : row.grants.some((g) => g.state !== "pending") ? <Chip tone="ok">Has access</Chip> : <Chip>No access yet</Chip>],
              ["Signed in", lastSeenText(row.signedIn?.last_seen)],
              [
                "Team",
                <span key="team" className="flex flex-wrap items-center gap-2">
                  {row.signedIn?.team || "None"}
                  {row.signedIn?.team && row.signedIn.team_from === "domain" && <span className="text-faint">(from their address)</span>}
                  {sub && may && (
                    <Button variant="secondary" h={26} onClick={() => setAct({ kind: "team" })}>
                      Change
                    </Button>
                  )}
                </span>,
              ],
            ]}
          />
        )}
        {row.kind === "user" && !sub && <p className="text-[12px] text-faint">Team and sessions show once they first sign in.</p>}
        {row.user && <DirectoryFacts user={row.user} groupNames={groupNames} />}
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-[13px] font-semibold">Access</h3>
          {!row.grants.length && <p className="text-[12.5px] text-faint">{row.kind === "group" ? "This group holds no access." : "No access yet. Give access to let them in."}</p>}
          {row.grants.map((g) => (
            <div key={g.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line px-3 py-2" data-grant={g.id}>
              <span className="flex min-w-0 grow basis-[260px] flex-col">
                <span className="text-[13px] font-medium">{accessText(g, apps)}</span>
                <span className="text-[12px] text-dim">
                  Applies to {appliesTo(g)} · {g.expiresAt ? `ends ${day(g.expiresAt)}` : "no end date"}
                  {g.reviewDueAt ? ` · review by ${day(g.reviewDueAt)}` : ""}
                </span>
                {breakGlassLine(g) && <span className="text-[12px] text-warn">{breakGlassLine(g)}</span>}
                {iamView?.byGrant[g.id] && <span className={`text-[12px] ${iamView.byGrant[g.id].tone === "warn" ? "text-warn" : "text-dim"}`}>{iamView.byGrant[g.id].text}</span>}
                {iamOn && g.ticket === IAM_SEED && changeUrl && (
                  <span>
                    <GoogleCloudLink href={changeUrl}>Change it in Google Cloud IAM</GoogleCloudLink>
                  </span>
                )}
              </span>
              {breakGlassLine(g) && <Chip tone="warn" title={breakGlassLine(g)}>Break-glass</Chip>}
              {g.state === "pending" && <Chip tone="warn">Waiting for approval</Chip>}
              {g.state === "pending" && (
                <ButtonLink href={APPROVALS_HREF} variant="ghost" h={32}>
                  Open in Approvals
                </ButtonLink>
              )}
              {isEnvSeedGrant(g.ticket) && <Chip title={seedLine(g.ticket)}>{seedShort(g.ticket)}</Chip>}
              {may && g.state !== "pending" && !isEnvSeedGrant(g.ticket) && (
                <KebabMenu
                  label={`Actions for ${accessText(g, apps)}`}
                  items={[
                    { label: "Change end date", onSelect: () => setAct({ kind: "ends", grant: g }) },
                    { label: "Change where it applies", onSelect: () => setAct({ kind: "where", grant: g }) },
                    { label: "Review", onSelect: () => setAct({ kind: "review", grant: g }) },
                    "divider",
                    { label: "Remove access", danger: true, onSelect: () => setAct({ kind: "remove", grant: g }) },
                  ]}
                />
              )}
            </div>
          ))}
          {iamView?.coming.map((line) => (
            <p key={line} className="m-0 text-[12.5px] text-dim" data-iam-coming="">
              {line}
            </p>
          ))}
          {iamView?.note && (
            <p role={iamView.note.tone === "err" ? "alert" : undefined} className={`m-0 text-[12.5px] ${iamView.note.tone === "err" ? "text-err" : "text-faint"}`}>
              {iamView.note.text}
            </p>
          )}
          {iamOn && iamRead && iamRead.state !== "ok" && (
            <p role="alert" className="m-0 text-[12.5px] text-err">
              Where their roles come from could not be read: {sentenceOf(iamRead)}
            </p>
          )}
        </section>
        {sub && <Sessions sub={sub} />}
        {row.kind === "user" && <ActivitySection person={{ subs: [sub, u?.subject, u?.googleSub, u?.entraOid].filter((x): x is string => Boolean(x)), email: row.email, userId: row.id, grantIds: row.grants.map((g) => g.id) }} />}
      </div>
      {act?.kind === "ends" && <EndsDialog grant={act.grant} apps={apps} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "where" && <WhereDialog grant={act.grant} apps={apps} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "review" && <ReviewDialog grant={act.grant} apps={apps} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "remove" && <RemoveDialog grant={act.grant} apps={apps} who={row.name} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "team" && sub && <TeamDialog sub={sub} who={row.name} current={row.signedIn?.team_from === "set" ? (row.signedIn.team ?? "") : ""} teams={teams} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "out" && sub && <SignOutDialog sub={sub} who={row.name} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "link" && u && <LinkDialog id={u.id} who={row.name} onClose={() => setAct(null)} onDone={done} />}
      {userChange && u && (
        <UserChangeDialog
          id={u.id}
          change={userChange}
          onClose={() => setUserChange(null)}
          onDone={(t) => {
            setUserChange(null);
            done(t);
          }}
        />
      )}
    </DrillModal>
  );
}

/**
 * What the directory says about the person, in one compact section: the attributes the directory sync mapped (plain
 * words, no ids), the groups their last sign-in carried (by name where a group holds access here, else counted), and
 * when they moved or left in the directory since their access was last reviewed.
 */
function DirectoryFacts({ user, groupNames }: { user: User; groupNames: Record<string, string> }) {
  const [groups, setGroups] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    void readUserById(user.id).then((r) => live && setGroups(r.state === "ok" ? (r.data.groupsSeen ?? []) : null));
    return () => {
      live = false;
    };
  }, [user.id]);
  const attrs = directoryAttributes(user.entra ?? null);
  const named = (groups ?? []).map((g) => groupNames[g]).filter(Boolean);
  const others = (groups ?? []).length - named.length;
  if (!attrs.length && !(groups ?? []).length && !user.reviewFlag) return null;
  return (
    <section className="flex flex-col gap-1.5 rounded-lg border border-line px-3 py-2.5" data-directory="">
      <h3 className="m-0 text-[13px] font-semibold">From the directory</h3>
      {user.reviewFlag && <p className="m-0 text-[12.5px] text-warn">They moved or left in the directory since their access was last reviewed: check it still fits.</p>}
      {attrs.length > 0 && <p className="m-0 text-[12.5px] text-dim">{attrs.join(" · ")}</p>}
      {groups && groups.length > 0 && (
        <p className="m-0 text-[12.5px] text-dim">
          Groups at their last sign-in: {[...named, ...(others ? [`${others} other${others === 1 ? "" : "s"}`] : [])].join(", ")}
        </p>
      )}
    </section>
  );
}

/** The person's live sessions (GET /api/sessions, theirs only). */
function Sessions({ sub }: { sub: string }) {
  const [read, setRead] = useState<{ list: Session[] | null; error: string }>({ list: null, error: "" });
  useEffect(() => {
    let live = true;
    getJson<SessionList>("/api/sessions").then(
      (d) => live && setRead({ list: (d?.sessions ?? []).filter((s) => s.principal?.id === sub && !(s as { ended_at?: string | null }).ended_at), error: "" }),
      (e: Error) => live && setRead({ list: null, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [sub]);
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-[13px] font-semibold">Sessions</h3>
      {read.error && <p className="text-[12.5px] text-err">Their sessions could not be read: {read.error}</p>}
      {!read.list && !read.error && <p className="text-[12.5px] text-faint">Reading their sessions…</p>}
      {read.list && !read.list.length && <p className="text-[12.5px] text-faint">No live session.</p>}
      {read.list?.map((s) => (
        <div key={s.id} className="flex flex-wrap gap-x-3 text-[12.5px] text-dim">
          <span className="text-fg">{s.target?.name || "Saros"}</span>
          <span>through {s.client?.name || "a browser"}</span>
          <span>since {day(s.started_at)}</span>
        </div>
      ))}
    </section>
  );
}

/** At most this many of the events that name them are listed. */
const ACTIVITY_SHOWN = 25;

/**
 * The person's activity: the newest audit events (GET /api/iam/users `events`) that name them, as something they did or
 * something done to them. Its own read, so a failure shows here, never as "none".
 */
function ActivitySection({ person }: { person: Named }) {
  const [read, setRead] = useState<{ answer: unknown } | { error: string } | null>(null);
  const [now] = useState(() => Date.now());
  useEffect(() => {
    let live = true;
    readSignInRegister().then(
      (answer) => live && setRead({ answer }),
      (e: Error) => live && setRead({ error: e.message || "the request failed" }),
    );
    return () => {
      live = false;
    };
  }, []);
  const a = activityOf(read, person);
  return (
    <section className="flex flex-col gap-2" data-activity="">
      <h3 className="m-0 text-[13px] font-semibold">Activity</h3>
      {a.state === "reading" && <p className="m-0 text-[12.5px] text-faint">Reading the audit trail…</p>}
      {a.state === "error" && <p role="alert" className="m-0 text-[12.5px] text-err">{a.text}</p>}
      {a.state === "ok" && <p className="m-0 text-[12px] text-dim">{activityLine(a)}{a.mine.length > ACTIVITY_SHOWN ? ` The newest ${ACTIVITY_SHOWN} are listed.` : ""}</p>}
      {a.state === "ok" &&
        a.mine.slice(0, ACTIVITY_SHOWN).map((e) => {
          const k = eventKind(e.kind);
          return (
            <div key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
              <Chip tone={k.tone}>{k.word}</Chip>
              <span className="min-w-0 grow truncate text-fg">{eventText(e)}</span>
              <span className="shrink-0 text-[11.5px] text-faint" title={e.at}>
                {ago(e.at, now)}
              </span>
            </div>
          );
        })}
    </section>
  );
}

/** A sent change, as one line: done, or waiting for a second admin (with who can approve it). */
function useOutcome() {
  const who = useApprovers();
  return (r: Read<unknown>, did: string): { ok: boolean; text: string } => {
    if (r.state !== "ok") return { ok: false, text: sentenceOf(r) };
    const data = r.data as Record<string, unknown> | null;
    const pending = Boolean(data && ("pending" in data || data.state === "pending" || data.waiting));
    return { ok: true, text: `${did} ${sentLine(pending, who)}` };
  };
}

function Foot({ busy, go, label, onClose, danger = false, off = false }: { busy: boolean; go: () => void; label: string; onClose: () => void; danger?: boolean; off?: boolean }) {
  return (
    <>
      <Button variant="secondary" h={32} disabled={busy} onClick={onClose}>
        Cancel
      </Button>
      <Button variant={off ? "disabled" : danger ? "danger" : "primary"} h={32} disabled={busy || off} onClick={go}>
        {busy ? "Sending…" : label}
      </Button>
    </>
  );
}

function EndsDialog({ grant: g, apps, onClose, onDone }: { grant: Grant; apps: App[] | null; onClose: () => void; onDone: (t: string) => void }) {
  const [ends, setEnds] = useState(g.expiresAt?.slice(0, 10) ?? "");
  const [review, setReview] = useState(g.reviewDueAt?.slice(0, 10) ?? "");
  const [ticket, setTicket] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const outcome = useOutcome();
  const go = async () => {
    const patch: { expires_at?: string; review_due_at?: string } = {};
    if (ends !== (g.expiresAt?.slice(0, 10) ?? "") && ends) patch.expires_at = endOfDay(ends) ?? ends;
    if (review !== (g.reviewDueAt?.slice(0, 10) ?? "") && review) patch.review_due_at = endOfDay(review) ?? review;
    if (!Object.keys(patch).length) return setProblem("Nothing changed yet.");
    setBusy(true);
    const out = outcome(await changeGrant(g.id, patch, ticket), `${accessText(g, apps)}: dates sent.`);
    setBusy(false);
    if (out.ok) onDone(out.text);
    else setProblem(out.text);
  };
  return (
    <DrillModal title="Change end date" subtitle={accessText(g, apps)} size="md" onClose={() => !busy && onClose()} foot={<Foot busy={busy} go={() => void go()} label="Send" onClose={onClose} />}>
      <div className="flex flex-col gap-4 px-[22px] py-4">
        <Part label="Ends" hint="A later end waits for a second admin; an earlier one applies at once.">
          <TextField type="date" value={ends} onChange={(e) => setEnds(e.target.value)} h={34} aria-label="Ends" />
        </Part>
        <Part label="Review by">
          <TextField type="date" value={review} onChange={(e) => setReview(e.target.value)} h={34} aria-label="Review by" />
        </Part>
        <Part label="Ticket or reason (optional)">
          <TextField value={ticket} onChange={(e) => setTicket(e.target.value)} h={34} aria-label="Ticket or reason" />
        </Part>
        {problem && <p role="alert" className="text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}

/** Changing where access applies reissues it: narrower applies at once, wider waits for a second admin and the old stays meanwhile. */
export const WHERE_LINE = "Narrower applies at once. Wider waits for a second admin, and the current access stays until then.";
export const EVERYWHERE_OFF = "To make scoped access apply everywhere, give access again with Everywhere, then remove this one.";

export function WhereDialog({ grant: g, apps, onClose, onDone }: { grant: Grant; apps: App[] | null; onClose: () => void; onDone: (t: string) => void }) {
  const { scopes, failed } = useScopes();
  const [value, setValue] = useState<Where | null>(g.global ? null : g.scopes.map((s) => s.ref));
  const [ticket, setTicket] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const outcome = useOutcome();
  const go = async () => {
    if (!value || value === "everywhere" || !value.length) return setProblem("Pick where it applies.");
    setBusy(true);
    const out = outcome(await changeGrant(g.id, { scopes: value }, ticket), `${accessText(g, apps)}: new places sent.`);
    setBusy(false);
    if (out.ok) onDone(out.text);
    else setProblem(out.text);
  };
  return (
    <DrillModal title="Change where it applies" subtitle={accessText(g, apps)} size="md" onClose={() => !busy && onClose()} foot={<Foot busy={busy} go={() => void go()} label="Send" onClose={onClose} />}>
      <div className="flex flex-col gap-4 px-[22px] py-4">
        <p className="m-0 text-[12.5px] text-dim">{WHERE_LINE}</p>
        <WhereAccess scopes={scopes} failed={failed} value={value} onChange={setValue} everywhereOff={EVERYWHERE_OFF} />
        <Part label="Ticket or reason (optional)">
          <TextField value={ticket} onChange={(e) => setTicket(e.target.value)} h={34} aria-label="Ticket or reason" />
        </Part>
        {problem && <p role="alert" className="text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}

function ReviewDialog({ grant: g, apps, onClose, onDone }: { grant: Grant; apps: App[] | null; onClose: () => void; onDone: (t: string) => void }) {
  const [outcomeOf, setOutcome] = useState<"keep" | "revoke" | "">("");
  const [note, setNote] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const outcome = useOutcome();
  const go = async () => {
    if (!outcomeOf) return setProblem("Keep it or remove it.");
    setBusy(true);
    const out = outcome(await reviewGrant(g.id, outcomeOf, note, outcomeOf === "keep" && next ? (endOfDay(next) ?? next) : null, note), outcomeOf === "keep" ? `${accessText(g, apps)} kept.` : `${accessText(g, apps)} removed.`);
    setBusy(false);
    if (out.ok) onDone(out.text);
    else setProblem(out.text);
  };
  return (
    <DrillModal title="Review access" subtitle={accessText(g, apps)} size="md" onClose={() => !busy && onClose()} foot={<Foot busy={busy} go={() => void go()} label="Save the review" onClose={onClose} />}>
      <div className="flex flex-col gap-4 px-[22px] py-4">
        <RadioCards<"keep" | "revoke">
          label="Is it still needed?"
          value={outcomeOf}
          onPick={setOutcome}
          options={[
            { id: "keep", name: "Keep it", gloss: "It is still needed." },
            { id: "revoke", name: "Remove it", gloss: "It is not needed any more; it ends now." },
          ]}
        />
        {outcomeOf === "keep" && (
          <Part label="Next review (optional)">
            <TextField type="date" value={next} onChange={(e) => setNext(e.target.value)} h={34} aria-label="Next review" />
          </Part>
        )}
        <Part label="Note (optional)">
          <TextField value={note} onChange={(e) => setNote(e.target.value)} h={34} aria-label="Note" />
        </Part>
        {problem && <p role="alert" className="text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}

export function RemoveDialog({ grant: g, apps, who, onClose, onDone }: { grant: Grant; apps: App[] | null; who: string; onClose: () => void; onDone: (t: string) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const outcome = useOutcome();
  const go = async () => {
    if (!reason.trim()) return setProblem("Say why, or give the ticket.");
    setBusy(true);
    const out = outcome(await revokeGrant(g.id, reason.trim()), `${who} no longer has ${accessText(g, apps)}.`);
    setBusy(false);
    if (out.ok) onDone(out.text.replace(/ Done: the access is in place now\.$/, ""));
    else setProblem(out.text);
  };
  return (
    <ConfirmModal title={`Remove ${accessText(g, apps)} from ${who}?`} go="Remove access" loading={busy} permission="iam" onGo={() => void go()} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="m-0 text-[12.5px] text-dim">It ends now: whatever it lets them do stops with their next request.</p>
        <Part label="Why, or the ticket">
          <TextField value={reason} onChange={(e) => setReason(e.target.value)} h={34} aria-label="Why, or the ticket" />
        </Part>
        {problem && <p role="alert" className="text-[12.5px] text-err">{problem}</p>}
      </div>
    </ConfirmModal>
  );
}

/** A change to a person's own record, with the optional ticket the change is made under. */
function UserChangeDialog({ id, change, onClose, onDone }: { id: string; change: { title: string; line: string; body: Parameters<typeof changeUser>[1]; did: string }; onClose: () => void; onDone: (t: string) => void }) {
  const [ticket, setTicket] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const outcome = useOutcome();
  const go = async () => {
    setBusy(true);
    const out = outcome(await changeUser(id, change.body, ticket), change.did);
    setBusy(false);
    if (out.ok) onDone(out.text);
    else setProblem(out.text);
  };
  return (
    <DrillModal title={change.title} size="md" onClose={() => !busy && onClose()} foot={<Foot busy={busy} go={() => void go()} label="Send" onClose={onClose} />}>
      <div className="flex flex-col gap-3 px-[22px] py-4">
        <p className="m-0 text-[12.5px] text-dim">{change.line}</p>
        <Part label="Ticket or reason (optional)">
          <TextField value={ticket} onChange={(e) => setTicket(e.target.value)} h={34} aria-label="Ticket or reason" />
        </Part>
        {problem && <p role="alert" className="m-0 text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Link a person added ahead (or seen first through another path) to their Entra account, by its object id. */
function LinkDialog({ id, who, onClose, onDone }: { id: string; who: string; onClose: () => void; onDone: (t: string) => void }) {
  const [oid, setOid] = useState("");
  const [ticket, setTicket] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const outcome = useOutcome();
  const go = async () => {
    if (!GUID.test(oid.trim())) return setProblem("The Entra object id is the 36-character id from their Entra profile (8-4-4-4-12).");
    setBusy(true);
    const out = outcome(await changeUser(id, { entra_oid: oid.trim() }, ticket), `${who}: the link to Entra was sent.`);
    setBusy(false);
    if (out.ok) onDone(out.text);
    else setProblem(out.text);
  };
  return (
    <DrillModal title={`Link ${who} to Entra`} size="md" onClose={() => !busy && onClose()} foot={<Foot busy={busy} go={() => void go()} label="Link" onClose={onClose} />}>
      <div className="flex flex-col gap-3 px-[22px] py-4">
        <Part label="Entra object id" hint="Set once: whoever signs in with it becomes this person.">
          <TextField value={oid} onChange={(e) => setOid(e.target.value)} h={34} aria-label="Entra object id" style={{ fontFamily: "var(--ar-mono)" }} />
        </Part>
        <Part label="Ticket or reason (optional)">
          <TextField value={ticket} onChange={(e) => setTicket(e.target.value)} h={34} aria-label="Ticket or reason" />
        </Part>
        {problem && <p role="alert" className="m-0 text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}

const NO_TEAM = "\u0000none";

/** The team: a pick of the teams in use, "New team..." first; none clears it (their address's default applies again). */
function TeamDialog({ sub, who, current, teams, onClose, onDone }: { sub: string; who: string; current: string; teams: string[]; onClose: () => void; onDone: (t: string) => void }) {
  const [team, setTeam] = useState(current || NO_TEAM);
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const options: PickOption[] = [{ key: NO_TEAM, title: "No team", sub: "Their address decides, where the deployment maps it" }, ...teams.map((t) => ({ key: t, title: t }))];
  const go = async () => {
    const name = fresh !== null ? fresh.trim() : team === NO_TEAM ? "" : team;
    if (fresh !== null && !name) return setProblem("Name the new team.");
    setBusy(true);
    try {
      await sendJson("PATCH", "/api/iam/users", { sub, team: name });
      onDone(name ? `${who} is in ${name}.` : `${who} has no team set.`);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <WizardModal title={`Team of ${who}`} steps={["Team"]} at={0} busy={busy} problems={problem ? [problem] : []} onClose={onClose} primary={{ label: "Save", onClick: () => void go() }} size="md">
      <PickOne label="Team" options={options} value={fresh !== null ? "" : team} onChange={(k) => (setTeam(k), setFresh(null))} newLabel="New team…" onNew={() => setFresh("")} moreTitle="Choose a team" />
      {fresh !== null && (
        <Part label="New team">
          <TextField value={fresh} onChange={(e) => setFresh(e.target.value)} h={34} aria-label="New team" autoFocus />
        </Part>
      )}
    </WizardModal>
  );
}

/**
 * Signing out everywhere holds the person out until let back in: reversible, so its confirm is not a danger one. Their API
 * keys keep working unless "Also revoke their API keys" is ticked (`?revoke_keys=true`). After it is done the dialog stays
 * open on what the answer said: the keys it revoked and the keys that still work, each with Revoke.
 */
function SignOutDialog({ sub, who, onClose, onDone }: { sub: string; who: string; onClose: () => void; onDone: (t: string) => void }) {
  const [revoke, setRevoke] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [result, setResult] = useState<{ keys: ReturnType<typeof keysAfterSignOut> } | null>(null);
  /** Keys revoked here, one by one, after the sign-out: the line the page gets on close counts them. */
  const [gone, setGone] = useState<string[]>([]);
  const go = async () => {
    setBusy(true);
    setProblem("");
    try {
      const keys = keysAfterSignOut(await signOutUser(sub, revoke));
      setResult({ keys });
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (result) {
    // The line as it stands now: keys revoked here, one by one, count as revoked (shown here and sent to the page on close).
    const line = signOutLine(who, revoke, withRevoked(result.keys, gone));
    const close = () => onDone(line);
    return (
      <DrillModal
        title={`${who} is signed out everywhere`}
        size="md"
        onClose={close}
        foot={
          <Button variant="primary" h={32} onClick={close}>
            Close
          </Button>
        }
      >
        <div className="flex flex-col gap-3 px-[22px] py-4" data-signed-out="">
          <p className="m-0 text-[12.5px] text-fg">{line}</p>
          {result.keys.stillWork === null && <p role="alert" className="m-0 text-[12.5px] text-err">The answer did not list their API keys that still work.</p>}
          {result.keys.stillWork && result.keys.stillWork.length > 0 && (
            <section className="flex flex-col gap-1.5" data-keys-still-work="">
              <h3 className="m-0 text-[13px] font-semibold">Still working</h3>
              <p className="m-0 text-[12px] text-dim">A key acts with its own authority, so signing out does not stop it.</p>
              {result.keys.stillWork.map((k) => (
                <KeyRow key={k.id} k={k} onRevoked={() => setGone((g) => [...g, k.id])} />
              ))}
            </section>
          )}
        </div>
      </DrillModal>
    );
  }
  return (
    <DrillModal title={`Sign ${who} out everywhere?`} size="md" onClose={() => !busy && onClose()} foot={<Foot busy={busy} go={() => void go()} label={revoke ? "Sign out and revoke keys" : "Sign out everywhere"} onClose={onClose} />}>
      <div className="flex flex-col gap-3 px-[22px] py-4">
        <p className="m-0 text-[12.5px] text-dim">Every session ends now, and every request they make is refused until you let them back in. Their access stays.</p>
        <div className="flex items-center gap-2 text-[12.5px] text-fg">
          <SelectBox checked={revoke} onToggle={() => setRevoke((r) => !r)} label="Also revoke their API keys" />
          <span aria-hidden="true">Also revoke their API keys</span>
        </div>
        <p className="m-0 text-[12px] text-faint">{revoke ? "Their API keys are revoked in the same act; a revoked key cannot be restored." : "Their API keys keep working; the next step lists them."}</p>
        {problem && <p role="alert" className="m-0 text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}

/** One of their keys that still works, with Revoke and what revoking answered. */
function KeyRow({ k, onRevoked }: { k: PersonKey; onRevoked: () => void }) {
  const [state, setState] = useState<{ busy: boolean; done: boolean; problem: string }>({ busy: false, done: false, problem: "" });
  const revoke = async () => {
    setState({ busy: true, done: false, problem: "" });
    try {
      await revokeKey(k.id);
      setState({ busy: false, done: true, problem: "" });
      onRevoked();
    } catch (e) {
      setState({ busy: false, done: false, problem: (e as Error).message });
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line px-3 py-2" data-key={k.id}>
      <span className="font-mono text-[11.5px] text-faint">{k.prefix ? `${k.prefix}…` : k.id}</span>
      <span className="min-w-0 grow truncate text-[12.5px] text-fg">{k.name}</span>
      <span className="text-[12px] text-dim">{k.agent ? `acts only as ${k.agent}` : "not bound to an agent"}</span>
      {state.done ? (
        <Chip>Revoked</Chip>
      ) : (
        <Button variant="danger" h={28} disabled={state.busy} onClick={() => void revoke()}>
          {state.busy ? "Revoking…" : "Revoke"}
        </Button>
      )}
      {state.problem && <p role="alert" className="m-0 basis-full text-[12px] text-err">Not revoked: {state.problem}</p>}
    </div>
  );
}
