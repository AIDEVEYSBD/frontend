"use client";

import { useEffect, useState } from "react";
import { DrillModal, ConfirmModal } from "../drill";
import { Button, Chip, TextField } from "../kit/primitives";
import { KebabMenu } from "../kit/Menu";
import { PickOne } from "../pick/pick";
import type { PickOption } from "../pick/logic";
import { Part, RadioCards, ReviewRows, WizardModal } from "../pick/wizard";
import { changeGrant, changeUser, revokeGrant, reviewGrant, sentenceOf, type App, type Grant, type Read } from "@/lib/api/access-ui";
import { getJson } from "@/lib/api/http";
import { sendJson } from "@/lib/api/http";
import { setUserAccess, signOutUser } from "@/lib/api/l2";
import { useSession, signerName } from "@/lib/use-session";
import { CURRENT_USER } from "@/lib/user";
import type { Session, SessionList } from "@/lib/api/pending";
import { day, endOfDay, isEnvSeedGrant, seedLine } from "./logic";
import { type AccessRow, accessText, appliesTo, breakGlassLine, lastSeenText, sentLine } from "./people-logic";
import { WhereAccess, useScopes } from "./who-picker";
import { useApprovers } from "./use-approvers";

/**
 * One person (or directory group): who they are, their team, the access they hold and what waits for approval, their
 * live sessions, and every change to them as a button: Give access, Change and Remove on each piece of access, Sign out
 * everywhere and Let back in, the team picker.
 */
export function PersonModal({ row, apps, teams, onClose, onGive, onChanged }: { row: AccessRow; apps: App[] | null; teams: string[]; onClose: () => void; onGive: () => void; onChanged: (text: string) => void }) {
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
  const patchUser = async (body: Parameters<typeof changeUser>[1], did: string) => {
    if (!u) return;
    setBusy(true);
    setProblem("");
    const r = await changeUser(u.id, body);
    setBusy(false);
    if (r.state === "ok") onChanged(did);
    else setProblem(sentenceOf(r));
  };
  const more = [
    ...(u?.reviewFlag ? [{ label: "Mark their move as reviewed", onSelect: () => void patchUser({ review_flag: false }, `${row.name}'s move is marked as reviewed.`) }] : []),
    ...(u?.state === "disabled" ? [{ label: "Enable their account", onSelect: () => void patchUser({ state: "active" }, `${row.name}'s account is enabled.`) }] : []),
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
              </span>
              {breakGlassLine(g) && <Chip tone="warn" title={breakGlassLine(g)}>Break-glass</Chip>}
              {g.state === "pending" && <Chip tone="warn">Waiting for approval</Chip>}
              {isEnvSeedGrant(g.ticket) && <Chip title={seedLine(g.ticket)}>set by the deployment</Chip>}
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
        </section>
        {sub && <Sessions sub={sub} />}
      </div>
      {act?.kind === "ends" && <EndsDialog grant={act.grant} apps={apps} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "where" && <WhereDialog grant={act.grant} apps={apps} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "review" && <ReviewDialog grant={act.grant} apps={apps} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "remove" && <RemoveDialog grant={act.grant} apps={apps} who={row.name} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "team" && sub && <TeamDialog sub={sub} who={row.name} current={row.signedIn?.team_from === "set" ? (row.signedIn.team ?? "") : ""} teams={teams} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "out" && sub && <SignOutDialog sub={sub} who={row.name} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "link" && u && <LinkDialog id={u.id} who={row.name} onClose={() => setAct(null)} onDone={done} />}
    </DrillModal>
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

function WhereDialog({ grant: g, apps, onClose, onDone }: { grant: Grant; apps: App[] | null; onClose: () => void; onDone: (t: string) => void }) {
  const { scopes, failed } = useScopes();
  const [value, setValue] = useState<string[] | null>(g.global ? null : g.scopes.map((s) => s.ref));
  const [ticket, setTicket] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const outcome = useOutcome();
  const go = async () => {
    if (!value || !value.length) return setProblem("Pick where it applies.");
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

function RemoveDialog({ grant: g, apps, who, onClose, onDone }: { grant: Grant; apps: App[] | null; who: string; onClose: () => void; onDone: (t: string) => void }) {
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

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Link a person added ahead (or seen first through another path) to their Entra account, by its object id. */
function LinkDialog({ id, who, onClose, onDone }: { id: string; who: string; onClose: () => void; onDone: (t: string) => void }) {
  const [oid, setOid] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const outcome = useOutcome();
  const go = async () => {
    if (!GUID.test(oid.trim())) return setProblem("The Entra object id is the 36-character id from their Entra profile (8-4-4-4-12).");
    setBusy(true);
    const out = outcome(await changeUser(id, { entra_oid: oid.trim() }), `${who}: the link to Entra was sent.`);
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

/** Signing out everywhere holds the person out until let back in: reversible, so its confirm is not a danger one. */
function SignOutDialog({ sub, who, onClose, onDone }: { sub: string; who: string; onClose: () => void; onDone: (t: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    setBusy(true);
    try {
      await signOutUser(sub);
      onDone(`${who} is signed out everywhere and held out until let back in.`);
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DrillModal title={`Sign ${who} out everywhere?`} size="md" onClose={() => !busy && onClose()} foot={<Foot busy={busy} go={() => void go()} label="Sign out everywhere" onClose={onClose} />}>
      <div className="flex flex-col gap-2 px-[22px] py-4">
        <p className="m-0 text-[12.5px] text-dim">Every session ends now, and every request they make is refused until you let them back in. Their access stays.</p>
        {problem && <p role="alert" className="m-0 text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}
