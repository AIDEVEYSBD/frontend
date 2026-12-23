"use client";

import { useState, type ReactNode } from "react";
import { Drawer, DrawerHead, DrawerPanel, DrawerTabs } from "../../kit/Drawer";
import { Button, ButtonLink, Chip, CloseButton, SelectBox } from "../../kit/primitives";
import { KebabMenu, type MenuEntry } from "../../kit/Menu";
import { Callout, Segmented } from "../../kit/primitives";
import { KeyValue } from "../../kit/meta";
import { RadioCards } from "../../pick/wizard";
import { changeGrant, changeUser, extendInvite, readUserRoleSource, removeAllAccess, reviewGrant, revokeGrant, sentenceOf, signOutPerson, takeOffPerson, type App, type Change, type Grant, type PersonRoleSource, type Read, type RoleSource, type User, type Where } from "@/lib/api/access-ui";
import { sendJson } from "@/lib/api/http";
import { setUserAccess, signOutUser } from "@/lib/api/l2";
import { useSession, signerName } from "@/lib/use-session";
import { CURRENT_USER } from "@/lib/user";
import { APPROVALS_HREF, IAM_SEED, day, endOfDay, isEnvSeedGrant, seedLine, seedShort } from "../logic";
import { SAROS_APP, accessText, breakGlassLine, keysAfterSignOut, lastSeenText, roleName, sentLine, waitsForAdmins, whereOf } from "../people-logic";
import { ActivitySection, DirectoryFacts, Sessions } from "../person-facts";
import { useRead } from "../parts";
import { personIam } from "../role-source";
import { GoogleCloudLink } from "../role-source-parts";
import { useApprovers } from "../use-approvers";
import { useTwoPeople } from "@/lib/use-two-people";
import { useScopes, whereText } from "../who-picker";
import { WherePick } from "./give";
import { EXTEND_DAYS, allRemovedLine, dayProblem, inviteText, machineKind, type Holder } from "./logic";
import { WhyTab } from "./why";
import { BODY, Choose, DangerDialog, EffectBlock, Empty, HINT, Labelled, Problems, TaskDialog, Text, Ticket, mayGo, useEffectOf } from "./parts";

/**
 * One person, group or machine, beside the list: the access it holds and what waits, its facts, and what it did. Every change
 * is a button here and a dialog of its own; one that takes access away or gives more first shows who gains and who loses.
 */

type Act =
  | { kind: "ends" | "where" | "review" | "remove"; grant: Grant }
  | { kind: "extend" | "team" | "signout" | "disable" | "enable" | "off" | "rename" | "link" | "reviewed" | "all" };
type Tab = "access" | "why" | "details" | "activity";

export function HolderDrawer({ row, apps, teams, groupNames, roleSource, closing, onClose, onGive, onChanged, facts }: {
  row: Holder; apps: App[] | null; teams: string[]; groupNames: Record<string, string>; roleSource: RoleSource | null; closing: boolean; onClose: () => void; onGive: () => void; onChanged: (text: string) => void;
  /** Lines beside access, drawn apart from it ("On the team of: ..."), from the module that owns them. */
  facts?: (row: Holder) => ReactNode;
}) {
  const { session, can } = useSession();
  const may = can("iam");
  const [tab, setTab] = useState<Tab>("access");
  const [act, setAct] = useState<Act | null>(null);
  const u = row.user;
  const person = row.kind === "user";
  const isMe = person && row.id === session?.userId;
  const off = !may || isMe;
  // Someone who may only read sees no button at all; an admin on their own record is told why there is none.
  const why = may && isMe ? "Another admin changes your access." : undefined;
  const out = u?.state === "disabled" || row.held;
  const done = (text: string) => (setAct(null), onChanged(text));
  // What the role map or Google Cloud IAM gives is removed there, so on its own it is nothing to remove here.
  const removeAll: MenuEntry[] = row.grants.some((g) => !isEnvSeedGrant(g.ticket)) ? [{ label: "Remove all access", danger: true, onSelect: () => setAct({ kind: "all" }) }] : [];
  const more: MenuEntry[] = !person ? removeAll : u ? [
    { label: "Rename", onSelect: () => setAct({ kind: "rename" }) },
    ...(u.invite ? [{ label: "Extend their invite", onSelect: () => setAct({ kind: "extend" }) }] : []),
    ...(u.reviewFlag ? [{ label: "Mark as reviewed", onSelect: () => setAct({ kind: "reviewed" }) }] : []),
    ...(!u.entraOid && session?.via === "oidc" && !u.invite ? [{ label: "Link to their Entra account", onSelect: () => setAct({ kind: "link" }) }] : []),
    ...(!u.invite && !out ? [{ label: "Sign out everywhere", onSelect: () => setAct({ kind: "signout" }) }] : []),
    "divider" as const,
    ...removeAll,
    u.invite ? { label: "Take off the list", danger: true, onSelect: () => setAct({ kind: "off" }) } : out ? { label: "Let back in", onSelect: () => setAct({ kind: "enable" }) } : { label: "Disable", danger: true, onSelect: () => setAct({ kind: "disable" }) },
  ] : [];
  const tabs = [{ id: "access" as const, label: "Access" }, { id: "why" as const, label: person ? "Can they…?" : "Can it…?" }, { id: "details" as const, label: "Details" }, ...(person ? [{ id: "activity" as const, label: "Activity" }] : [])];
  return (
    <>
      <Drawer onClose={onClose} closing={closing} labelledBy="holder-title">
        <DrawerHead>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <h2 id="holder-title" style={{ margin: 0, fontSize: 17, fontWeight: 600, lineHeight: 1.3, overflowWrap: "anywhere" }}>{row.name}</h2>
              <p style={{ ...HINT, marginTop: 4, overflowWrap: "anywhere" }}>{person ? (row.email ?? "Person") : row.kind === "group" ? "Directory group" : machineKind(row.machine?.kind ?? "")}</p>
            </div>
            <CloseButton onClick={onClose} label={`Close ${row.name}`} />
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, padding: off && !why ? "6px 0" : "12px 0" }}>
            {!off && <Button variant={out ? "disabled" : "primary"} h={32} disabled={out} title={out ? "Let them back in first." : undefined} onClick={onGive}>Give access</Button>}
            {more.length > 0 && !off && <KebabMenu label={`More for ${row.name}`} items={more} />}
            {why && <span style={HINT}>{why}</span>}
          </div>
          <DrawerTabs label={row.name} tabs={tabs} value={tab} onChange={setTab} idBase="holder" />
        </DrawerHead>
        <DrawerPanel idBase="holder" tab={tab}>
          {tab === "access" && <AccessTab row={row} apps={apps} may={!off} roleSource={roleSource} onAct={setAct} />}
          {tab === "access" && facts?.(row)}
          {tab === "why" && <WhyTab row={row} apps={apps} />}
          {tab === "details" && <DetailsTab row={row} groupNames={groupNames} may={may} onTeam={() => setAct({ kind: "team" })} />}
          {tab === "activity" && u && <ActivitySection person={{ subs: [row.signedIn?.sub, u.subject, u.googleSub, u.entraOid].filter((x): x is string => Boolean(x)), email: row.email, userId: row.id, grantIds: row.grants.map((g) => g.id) }} />}
        </DrawerPanel>
      </Drawer>
      {act?.kind === "ends" && <EndsDialog grant={act.grant} apps={apps} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "where" && <WhereDialog grant={act.grant} apps={apps} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "review" && <ReviewDialog grant={act.grant} apps={apps} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "remove" && <RemoveDialog grant={act.grant} apps={apps} who={row.name} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "all" && <RemoveAllDialog row={row} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "team" && row.signedIn && <TeamDialog sub={row.signedIn.sub} who={row.name} current={row.signedIn.team_from === "set" ? (row.signedIn.team ?? "") : ""} teams={teams} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "signout" && <SignOutDialog id={row.id} who={row.name} iap={session?.via !== "oidc"} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "disable" && <DisableDialog row={row} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "enable" && <EnableDialog row={row} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "extend" && u?.invite && <ExtendDialog row={row} invite={u.invite} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "off" && <TakeOffDialog row={row} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "rename" && u && <RenameDialog user={u} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "link" && u && <LinkDialog user={u} onClose={() => setAct(null)} onDone={done} />}
      {act?.kind === "reviewed" && u && <ReviewedDialog user={u} onClose={() => setAct(null)} onDone={done} />}
    </>
  );
}

/* ═══════════════════ tabs ═══════════════════ */

function AccessTab({ row, apps, may, roleSource, onAct }: { row: Holder; apps: App[] | null; may: boolean; roleSource: RoleSource | null; onAct: (a: Act) => void }) {
  const { scopes } = useScopes();
  const iamOn = roleSource?.mode === "iam" && row.kind === "user";
  const { read } = useRead<PersonRoleSource | null>(() => (iamOn ? readUserRoleSource(row.id) : Promise.resolve({ state: "ok" as const, data: null })), [iamOn, row.id]);
  const iam = read?.state === "ok" && read.data?.iam ? read.data.iam : null;
  const said = iam ? personIam(row.grants, iam, (r) => roleName(SAROS_APP, r, apps)) : null;
  const url = iam?.changeUrl ?? roleSource?.iam?.changeUrl ?? null;
  const invite = row.user?.invite;
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {invite && (
        <Callout>
          <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px" }} data-invite="">
            <span style={{ flex: "1 1 200px", minWidth: 0 }}>{inviteText(invite)}.{invite.expired && " Their address no longer lets them in, and their access does not apply."}</span>
            {may && <Button variant="secondary" h={28} onClick={() => onAct({ kind: "extend" })}>Extend</Button>}
          </span>
        </Callout>
      )}
      {!row.grants.length && <Empty title="No access yet">Give access to let {row.kind === "user" ? "them" : "it"} do something.</Empty>}
      {row.grants.map((g) => {
        const seeded = isEnvSeedGrant(g.ticket);
        return (
          <article key={g.id} data-grant={g.id} style={{ border: "1px solid var(--ar-line)", borderRadius: 8, padding: "10px 12px", display: "flex", gap: 10, alignItems: "flex-start", minWidth: 0 }}>
            <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>
              <span style={{ fontSize: 13, fontWeight: 600, overflowWrap: "anywhere" }}>{accessText(g, apps)}</span>
              <span style={{ ...BODY, overflowWrap: "anywhere" }}>{g.global ? "Everywhere" : whereText(g.scopes.map((s) => s.ref), scopes)}</span>
              <span style={HINT}>{g.expiresAt ? `Ends ${day(g.expiresAt)}` : "No end date"}{g.reviewDueAt ? ` · review by ${day(g.reviewDueAt)}` : ""}{seeded ? "" : ` · ${g.ticket ? `ticket ${g.ticket}` : "no ticket"}`}</span>
              {breakGlassLine(g) && <span style={{ ...HINT, color: "var(--ar-warn)" }}>{breakGlassLine(g)}</span>}
              {said?.byGrant[g.id] && <span style={{ ...HINT, color: said.byGrant[g.id].tone === "warn" ? "var(--ar-warn)" : undefined }}>{said.byGrant[g.id].text}</span>}
              {(g.state === "pending" || seeded) && (
                <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 2 }}>
                  {g.state === "pending" && <Chip tone="warn">Waiting for approval</Chip>}
                  {g.state === "pending" && <ButtonLink href={APPROVALS_HREF} variant="ghost">Open in Approvals</ButtonLink>}
                  {seeded && <Chip title={seedLine(g.ticket)}>{seedShort(g.ticket)}</Chip>}
                  {iamOn && g.ticket === IAM_SEED && url && <GoogleCloudLink href={url}>Change it in Google Cloud IAM</GoogleCloudLink>}
                </span>
              )}
            </div>
            {may && g.state !== "pending" && !seeded && (
              <KebabMenu label={`Actions for ${accessText(g, apps)}`} items={[
                ...(g.global && whereOf(g.app, g.principal.kind === "machine") ? [] : [{ label: "Change where it applies", onSelect: () => onAct({ kind: "where", grant: g }) }]), { label: "Change dates", onSelect: () => onAct({ kind: "ends", grant: g }) },
                { label: "Review", onSelect: () => onAct({ kind: "review", grant: g }) }, "divider", { label: "Remove", danger: true, onSelect: () => onAct({ kind: "remove", grant: g }) }]} />
            )}
          </article>
        );
      })}
      {said?.coming.map((line) => <p key={line} style={BODY}>{line}</p>)}
      {said?.note && <p role={said.note.tone === "err" ? "alert" : undefined} style={{ ...HINT, color: said.note.tone === "err" ? "var(--ar-err)" : undefined }}>{said.note.text}</p>}
      {iamOn && read && read.state !== "ok" && <Problems list={[`Where their roles come from could not be read: ${sentenceOf(read)}`]} />}
    </section>
  );
}

function DetailsTab({ row, groupNames, may, onTeam }: { row: Holder; groupNames: Record<string, string>; may: boolean; onTeam: () => void }) {
  const s = row.signedIn, u = row.user;
  if (row.kind === "machine")
    return <KeyValue layout="rows" items={[{ label: "Kind", value: machineKind(row.machine?.kind ?? "") }, { label: "First seen", value: day(row.machine?.createdAt ?? null) }, { label: "Checks access for", value: row.machine?.boundApp ?? "No app" }]} />;
  if (row.kind === "group") return <p style={BODY}>Everyone in this directory group gets its access when they sign in with Entra. Who is in it is decided there.</p>;
  return (
    <>
      <KeyValue layout="rows" items={[
        { label: "Status", value: u?.state === "disabled" ? "Disabled" : row.held ? "Held out" : u?.invite ? inviteText(u.invite) : "Active" },
        ...(u?.invite ? [{ label: "Added by", value: u.invite.addedBy }] : []),
        { label: "Signed in", value: lastSeenText(s?.last_seen) },
        { label: "Team", value: <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>{s?.team || "None"}{s?.team && s.team_from === "domain" ? " (from their address)" : ""}{s && may && <Button variant="secondary" h={26} onClick={onTeam}>Change</Button>}</span> },
      ]} />
      {!s && <p style={HINT}>Team and sessions show once they first sign in.</p>}
      {u && <DirectoryFacts user={u} groupNames={groupNames} />}
      {s && <Sessions sub={s.sub} />}
    </>
  );
}

/* ═══════════════════ changes to a piece of access ═══════════════════ */

/** Runs a change and says what became of it: in place, or waiting for a second admin by name. */
function useSend(onDone: (t: string) => void, forUser: string | null = null) {
  const approvers = useApprovers(forUser);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const send = async <T,>(make: () => Promise<Read<T>>, did: string | ((data: T) => string), sent = typeof did === "string" ? did : "") => {
    setBusy(true);
    setProblems([]);
    const r = await make();
    setBusy(false);
    if (r.state !== "ok") return setProblems([sentenceOf(r)]);
    const x = r.data as Record<string, unknown> | null;
    const waits = Boolean(x && ("pending" in x || x.state === "pending" || x.waiting));
    onDone(waits ? `${sent} ${sentLine(true, approvers)}` : typeof did === "string" ? did : did(r.data));
  };
  return { busy, problems, setProblems, send };
}

/** The person a grant is for, whom nobody asks to approve it; null for a group or a machine. */
const userOf = (g: Grant) => (g.principal.kind === "user" ? g.principal.id : null);
type GrantProps = { grant: Grant; apps: App[] | null; onClose: () => void; onDone: (t: string) => void };

function EndsDialog({ grant: g, apps, onClose, onDone }: GrantProps) {
  const was = { ends: g.expiresAt?.slice(0, 10) ?? "", review: g.reviewDueAt?.slice(0, 10) ?? "" };
  const [ends, setEnds] = useState(was.ends);
  const [review, setReview] = useState(was.review);
  const [ticket, setTicket] = useState("");
  const [now] = useState(() => Date.now());
  const { busy, problems, setProblems, send } = useSend(onDone, userOf(g));
  const { two, platformAdmin } = useAdminsRule();
  const go = () => {
    const patch: { expires_at?: string | null; review_due_at?: string | null } = {};
    if (ends !== was.ends) patch.expires_at = ends ? (endOfDay(ends) ?? ends) : null;
    if (review !== was.review) patch.review_due_at = review ? (endOfDay(review) ?? review) : null;
    const p = [ends !== was.ends ? dayProblem(ends, "The end date", now) : null, review !== was.review ? dayProblem(review, "The review date", now) : null].filter((x): x is string => x !== null);
    if (!Object.keys(patch).length) p.push("Nothing has changed yet.");
    if (p.length) return setProblems(p);
    void send(() => changeGrant(g.id, patch, ticket), `${accessText(g, apps)}: new dates.`);
  };
  return (
    <TaskDialog title="Change dates" sub={accessText(g, apps)} go="Save" busy={busy} problems={problems} onGo={go} onClose={onClose} width={480}>
      <Text label="Ends" hint={`Blank means no end. ${waitsForAdmins(g.app, two, platformAdmin)}`} type="date" value={ends} onChange={setEnds} />
      <Text label="Review by" type="date" value={review} onChange={setReview} />
      <Ticket value={ticket} onChange={setTicket} />
    </TaskDialog>
  );
}

/** Whether making a platform admin takes two here, and whether the signed-in person is one. */
function useAdminsRule(): { two: boolean | null; platformAdmin: boolean } {
  const { session } = useSession();
  return { two: useTwoPeople("platform_admin"), platformAdmin: Boolean(session?.roles.includes("platform_admin")) };
}

export function WhereDialog({ grant: g, apps, onClose, onDone }: GrantProps) {
  const { scopes, failed } = useScopes();
  const [where, setWhere] = useState<Where | null>(g.global ? null : g.scopes.map((s) => s.ref));
  const [ticket, setTicket] = useState("");
  const { busy, problems, send } = useSend(onDone, userOf(g));
  const picked = Array.isArray(where) && where.length ? where : null;
  const same = picked !== null && [...picked].sort().join() === g.scopes.map((s) => s.ref).sort().join();
  const effect = useEffectOf(picked && !same ? { change: "change_access", grant: g.id, body: { scopes: picked } } : null);
  return (
    <TaskDialog title="Change where it applies" sub={accessText(g, apps)} go="Save" busy={busy} off={!mayGo(effect)} problems={problems} onGo={() => picked && void send(() => changeGrant(g.id, { scopes: picked }, ticket), `${accessText(g, apps)}: new places.`)} onClose={onClose}>
      <WherePick scopes={scopes} failed={failed} value={where} onChange={setWhere} everywhere={false} />
      <p style={HINT}>It applies at once. For everywhere, give access again and remove this one.</p>
      {picked && !same && <EffectBlock of={effect} />}
      <Ticket value={ticket} onChange={setTicket} />
    </TaskDialog>
  );
}

function ReviewDialog({ grant: g, apps, onClose, onDone }: GrantProps) {
  const [keep, setKeep] = useState<"keep" | "revoke" | "">("");
  const [next, setNext] = useState("");
  const [note, setNote] = useState("");
  const { busy, problems, setProblems, send } = useSend(onDone, userOf(g));
  const effect = useEffectOf(keep === "revoke" ? { change: "remove_access", grant: g.id } : null);
  const go = () => {
    if (!keep) return setProblems(["Keep it or remove it."]);
    void send(() => reviewGrant(g.id, keep, note, keep === "keep" && next ? (endOfDay(next) ?? next) : null, note), `${accessText(g, apps)} ${keep === "keep" ? "kept" : "removed"}.`);
  };
  return (
    <TaskDialog title="Review access" sub={accessText(g, apps)} go="Save review" busy={busy} off={keep === "revoke" && !mayGo(effect)} problems={problems} onGo={go} onClose={onClose}>
      <RadioCards<"keep" | "revoke"> label="Is it still needed?" value={keep} onPick={setKeep} options={[{ id: "keep", name: "Keep it", gloss: "It is still needed." }, { id: "revoke", name: "Remove it", gloss: "It ends at once." }]} />
      {keep === "keep" && <Text label="Next review (optional)" type="date" value={next} onChange={setNext} />}
      {keep === "revoke" && <EffectBlock of={effect} />}
      <Text label="Note (optional)" value={note} onChange={setNote} />
    </TaskDialog>
  );
}

export function RemoveDialog({ grant: g, apps, who, onClose, onDone }: GrantProps & { who: string }) {
  const [reason, setReason] = useState("");
  const { busy, problems, setProblems, send } = useSend(onDone, userOf(g));
  const effect = useEffectOf({ change: "remove_access", grant: g.id });
  return (
    <DangerDialog title={`Remove ${accessText(g, apps)} from ${who}?`} go="Remove access" busy={busy} off={!mayGo(effect)} problems={problems} onClose={onClose}
      onGo={() => (reason.trim() ? void send(() => revokeGrant(g.id, reason.trim()), `${who} no longer has ${accessText(g, apps)}.`) : setProblems(["Say why."]))}>
      <p style={BODY}>It ends with their next request, and cannot be undone: it would have to be given again.</p>
      <EffectBlock of={effect} />
      <Text label="Why" value={reason} onChange={setReason} />
    </DangerDialog>
  );
}

/* ═══════════════════ changes to a person ═══════════════════ */

type RowProps = { row: Holder; onClose: () => void; onDone: (t: string) => void };

function ExtendDialog({ row, invite, onClose, onDone }: RowProps & { invite: NonNullable<User["invite"]> }) {
  const [days, setDays] = useState<number>(14);
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  return (
    <TaskDialog title={`Extend the invite of ${row.name}`} sub={invite.expired ? "They can sign in with their address again, and the access waiting for them applies when they do." : "They get longer to sign in for the first time."} go="Extend" busy={busy} problems={problems} onClose={onClose} width={520}
      onGo={() => void send(() => extendInvite(row.id, days, reason), `The invite of ${row.name} runs for ${days} more days.`)}>
      <Labelled label="From today, for">
        <Segmented label="How long" size="filter" value={String(days)} onChange={(v) => setDays(Number(v))} options={EXTEND_DAYS.map((n) => ({ value: String(n), label: `${n} days` }))} style={{ alignSelf: "flex-start" }} />
      </Labelled>
      <Ticket value={reason} onChange={setReason} />
    </TaskDialog>
  );
}

/** Everything they hold and everything that waits, in one go. What stays all the same is said by the service, before and after. */
function RemoveAllDialog({ row, onClose, onDone }: RowProps) {
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  const effect = useEffectOf({ change: "remove_all_access", principal: row.key });
  return (
    <DangerDialog title={`Remove all access of ${row.name}?`} go="Remove all access" busy={busy} off={!mayGo(effect)} problems={problems} onClose={onClose}
      onGo={() => void send(() => removeAllAccess(row.key, reason), (r) => allRemovedLine(row.name, r))}>
      <p style={BODY}>Everything {row.kind === "user" ? "they hold" : "it holds"}, and what waits for approval, ends with the next request. It would have to be given again.</p>
      <EffectBlock of={effect} />
      <Ticket value={reason} onChange={setReason} />
    </DangerDialog>
  );
}

function TakeOffDialog({ row, onClose, onDone }: RowProps) {
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  const effect = useEffectOf({ change: "take_off_person", user: row.id });
  return (
    <DangerDialog title={`Take ${row.name} off the list?`} go="Take off" busy={busy} off={!mayGo(effect)} problems={problems} onClose={onClose} onGo={() => void send(() => takeOffPerson(row.id, reason), `${row.name} is off the list.`)}>
      <p style={BODY}>They have not signed in yet. The access waiting for them is removed; you can add them again later.</p>
      <EffectBlock of={effect} />
      <Ticket value={reason} onChange={setReason} />
    </DangerDialog>
  );
}

function DisableDialog({ row, onClose, onDone }: RowProps) {
  const [reason, setReason] = useState("");
  const [keys, setKeys] = useState(false);
  const { busy, problems, send } = useSend(onDone);
  const change: Change = { change: "change_person", user: row.id, body: { state: "disabled" } };
  const effect = useEffectOf(change);
  const sub = row.signedIn?.sub;
  const go = () =>
    void send(async () => {
      const r = await changeUser(row.id, { state: "disabled" }, reason);
      if (r.state !== "ok" || !sub || !keys) return r;
      try {
        const left = keysAfterSignOut(await signOutUser(sub, true));
        if (left.stillWork?.length === 0) return r;
        return { state: "error" as const, status: null, message: `${row.name} is disabled, but not every API key of theirs is known to be revoked: check Agents and API keys.` };
      } catch (e) {
        return { state: "error" as const, status: null, message: `${row.name} is disabled, but their API keys were not revoked: ${(e as Error).message}` };
      }
    }, `${row.name} is disabled${keys ? ", and their API keys are revoked" : ""}.${sub && !keys ? " Any API key they made keeps working until it is revoked." : ""}`);
  return (
    <DangerDialog title={`Disable ${row.name}?`} go="Disable" busy={busy} off={!mayGo(effect)} problems={problems} onClose={onClose} onGo={go}>
      <p style={BODY}>They are signed out and refused everywhere until you let them back in. Their access is kept for then.</p>
      <EffectBlock of={effect} />
      {sub && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
          <SelectBox checked={keys} onToggle={() => setKeys((k) => !k)} label="Also revoke the API keys they made" />
          <span aria-hidden="true">Also revoke the API keys they made. A revoked key cannot be restored.</span>
        </div>
      )}
      <Ticket value={reason} onChange={setReason} />
    </DangerDialog>
  );
}

function EnableDialog({ row, onClose, onDone }: RowProps) {
  const { session } = useSession();
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  const disabled = row.user?.state === "disabled";
  const held = row.held ? row.signedIn?.sub : undefined;
  const effect = useEffectOf(held && !disabled ? { change: "let_back", sub: held } : disabled ? { change: "change_person", user: row.id, body: { state: "active" } } : null);
  const waits = effect.read?.state === "ok" && effect.read.data.atOnce === false;
  return (
    <TaskDialog title={`Let ${row.name} back in?`} go={waits ? "Send for approval" : "Let back in"} busy={busy} off={(disabled || Boolean(held)) && !mayGo(effect)} problems={problems} onClose={onClose} width={520}
      onGo={() => void send<unknown>(async () => {
        if (disabled) {
          const r = await changeUser(row.id, { state: "active" }, reason);
          if (r.state !== "ok" || r.data.waiting) return r;
        }
        if (held) {
          try {
            // A platform admin comes back once a second one approves: 202 with `pending`, and they stay out until then.
            const done = (await setUserAccess(held, false, signerName(session, CURRENT_USER.name))) as { pending?: unknown };
            if (done.pending) return { state: "ok" as const, data: { pending: done.pending } };
          } catch (e) {
            return { state: "error" as const, status: null, message: (e as Error).message };
          }
        }
        return { state: "ok" as const, data: null };
      }, `${row.name} can sign in again.`, `${row.name} stays out for now.`)}>
      <p style={BODY}>They get back the access they hold now. API keys that were revoked stay revoked.</p>
      {(disabled || held) && <EffectBlock of={effect} />}
      {disabled && <Ticket value={reason} onChange={setReason} />}
    </TaskDialog>
  );
}

/** Ends what Saros keeps. Behind Google's proxy that is only the apps they entered through Saros: Google goes on signing them in. */
function SignOutDialog({ id, who, iap, onClose, onDone }: { id: string; who: string; iap: boolean; onClose: () => void; onDone: (t: string) => void }) {
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  return (
    <TaskDialog title={`Sign ${who} out everywhere?`} go="Sign out everywhere" busy={busy} problems={problems} onClose={onClose} width={520}
      onGo={() => void send(() => signOutPerson(id, reason), iap ? `${who} is signed out of the apps they entered through Saros. Google still signs them in to Saros.` : `${who} is signed out everywhere and can sign in again.`)}>
      <p style={BODY}>{iap ? "This ends their sessions in the apps they entered through Saros. Google signs them in to Saros itself, and Saros cannot end that: to keep them out, disable them." : "Every session ends now, in Saros and in the apps they entered through it. They can sign in again; to keep them out, disable them."}</p>
      <Ticket value={reason} onChange={setReason} />
    </TaskDialog>
  );
}

type UserProps = { user: User; onClose: () => void; onDone: (t: string) => void };

function RenameDialog({ user, onClose, onDone }: UserProps) {
  const [name, setName] = useState(user.name);
  const { busy, problems, setProblems, send } = useSend(onDone);
  return (
    <TaskDialog title={`Rename ${user.name}`} go="Save" busy={busy} problems={problems} onClose={onClose} width={440} onGo={() => (name.trim() ? void send(() => changeUser(user.id, { name: name.trim() }), `Renamed to ${name.trim()}.`) : setProblems(["Give a name."]))}>
      <Text label="Name" hint="With Entra sign-in, their next sign-in brings Entra's name back." value={name} onChange={setName} autoFocus />
    </TaskDialog>
  );
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function LinkDialog({ user, onClose, onDone }: UserProps) {
  const [oid, setOid] = useState("");
  const [ticket, setTicket] = useState("");
  const { busy, problems, setProblems, send } = useSend(onDone, user.id);
  return (
    <TaskDialog title={`Link ${user.name} to Entra`} go="Link" busy={busy} problems={problems} onClose={onClose} width={520}
      onGo={() => (GUID.test(oid.trim()) ? void send(() => changeUser(user.id, { entra_oid: oid.trim() }, ticket), `${user.name} is linked to Entra.`, `The Entra link for ${user.name} is sent.`) : setProblems(["The object id is the 36-character id on their Entra profile."]))}>
      <Text label="Entra object id" hint="Set once: whoever signs in with it becomes this person." mono value={oid} onChange={setOid} />
      <Ticket value={ticket} onChange={setTicket} />
    </TaskDialog>
  );
}

function ReviewedDialog({ user, onClose, onDone }: UserProps) {
  const [ticket, setTicket] = useState("");
  const { busy, problems, send } = useSend(onDone);
  return (
    <TaskDialog title={`Mark ${user.name} as reviewed?`} go="Mark as reviewed" busy={busy} problems={problems} onClose={onClose} width={480} onGo={() => void send(() => changeUser(user.id, { review_flag: false }, ticket), `${user.name} is marked as reviewed.`)}>
      <p style={BODY}>You checked that their access still fits who they are.</p>
      <Ticket value={ticket} onChange={setTicket} />
    </TaskDialog>
  );
}

const NONE = "\u0000none";

function TeamDialog({ sub, who, current, teams, onClose, onDone }: { sub: string; who: string; current: string; teams: string[]; onClose: () => void; onDone: (t: string) => void }) {
  const [team, setTeam] = useState(current || NONE);
  const [fresh, setFresh] = useState("");
  const { busy, problems, send } = useSend(onDone);
  const name = fresh.trim() || (team === NONE ? "" : team);
  return (
    <TaskDialog title={`Team of ${who}`} go="Save" busy={busy} problems={problems} onClose={onClose} width={480}
      onGo={() => void send(() => sendJson("PATCH", "/api/iam/users", { sub, team: name }).then(() => ({ state: "ok" as const, data: null }), (e: Error) => ({ state: "error" as const, status: null, message: e.message })), name ? `${who} is in ${name}.` : `${who} has no team set.`)}>
      <Labelled label="Team">
        <Choose label="Team" noun="teams" options={[{ key: NONE, title: "No team" }, ...teams.map((t) => ({ key: t, title: t }))]} picked={fresh.trim() ? [] : [team]} onPick={([k]) => (setTeam(k), setFresh(""))} />
      </Labelled>
      <Text label="Or a new team" value={fresh} onChange={setFresh} />
    </TaskDialog>
  );
}

