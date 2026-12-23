"use client";

import Link from "next/link";
import { recordHref } from "@/lib/agent-link";
import { useWaits, waitsWords } from "@/lib/use-waits";
import { useMemo, useState } from "react";
import { Button, Callout, Card, CardHead, Chip, CloseButton, SearchField, Segmented, SelectBox, TableHead, TableRow } from "../../kit/primitives";
import { Drawer, DrawerHead, useDrawer } from "../../kit/Drawer";
import { KebabMenu } from "../../kit/Menu";
import { KeyValue, RelTime, absoluteTime } from "../../kit/meta";
import { Pagination, pageOf } from "../../kit/Pagination";
import { useViewport } from "../../kit/hooks";
import { useDoor } from "../../pending";
import { useSession } from "@/lib/use-session";
import { ask, refusalField, type Session, type SessionKind, type SessionList, type SessionsEnded } from "@/lib/api/pending";
import { readApps, readSessionLimits, readSessionsEnding, sentenceOf, setSessionLimits, type App, type Limit, type SessionLimits } from "@/lib/api/access-ui";
import { SAROS_APP, appName, sentLine } from "../people-logic";
import { useRead } from "../parts";
import { useTwoPeople } from "@/lib/use-two-people";
import { useApprovers } from "../use-approvers";
import { attachedKey, clientWord, applicationKey, consequence, endWords, isEndable, isLive, kindWord } from "../../sessions-parts";
import { BODY, CUT, Choose, DangerDialog, Empty, HINT, Labelled, ReadFailed, RowBones, TaskDialog, Text, Ticket } from "./parts";

/**
 * Live sessions: how long a sign-in lasts (overall, and stricter for one app), and every connection there is now, with who is
 * behind it and a way to end it.
 */
export function SessionsPane({ onChanged }: { onChanged: (text: string) => void }) {
  return (
    <>
      <LimitsSection onChanged={onChanged} />
      <LiveSessions onChanged={onChanged} />
    </>
  );
}

/* ═══════════════════ how long a sign-in lasts ═══════════════════ */

/** Minutes in words: "45 minutes", "8 hours", "1 hour 30 minutes". */
export function minutesText(m: number): string {
  const h = Math.floor(m / 60), rest = m % 60;
  return [h && `${h} hour${h === 1 ? "" : "s"}`, (rest || !h) && `${rest} minute${rest === 1 ? "" : "s"}`].filter(Boolean).join(" ");
}

/** What the limits come to: no separate idle time when it is as long as the sign-in itself. */
export const limitText = (l: Pick<Limit, "idle" | "max">): string => (l.idle >= l.max ? `${minutesText(l.max)}, no separate idle time` : `${minutesText(l.max)} at most, ${minutesText(l.idle)} idle`);

export const IAP_LINE = "Google signs people in to Saros here, on every request, so Saros cannot end that sign-in: its length is set on Google's proxy. At the longest time an app checks again, and Google lets the person straight back in.";
/** Which apps these times hold for, by how the app signs people in: said for each kind, as the service answers it. */
export function appsHeldLines(held: SessionLimits["appsHeld"]): { text: string; held: boolean }[] {
  const line = (which: string[], how: string) => {
    const longest = which.includes("longest"), idle = which.includes("idle");
    if (longest && idle) return { held: true, text: `Apps that sign in with ${how} follow both times. Idle counts only for an app that checks with Saros while it is used.` };
    if (longest) return { held: false, text: `Apps that sign in with ${how} follow the longest time. The idle time does not reach them: Saros cannot see when they are in use.` };
    return { held: false, text: `Apps that sign in with ${how} do not follow these times: each keeps its own.` };
  };
  return [line(held.oidc, "OpenID Connect"), line(held.saml, "SAML")];
}

/** What stops these minutes being saved, before the service is asked. */
export function limitProblems(idle: string, max: string, s: Pick<SessionLimits, "idleLeast" | "maxLeast" | "most">, cap: Limit | null): string[] {
  const i = Number(idle), m = Number(max);
  const whole = (v: string) => /^\d+$/.test(v.trim());
  if (!whole(idle) || !whole(max)) return ["Give both times in whole minutes."];
  const out: string[] = [];
  if (i < s.idleLeast) out.push(`The idle time is at least ${s.idleLeast} minutes, or nobody could work.`);
  if (m < s.maxLeast) out.push(`The longest sign-in is at least ${s.maxLeast} minutes, or nobody could work.`);
  if (m > s.most) out.push(`The longest sign-in is at most ${minutesText(s.most)}.`);
  if (i > m) out.push("The idle time cannot be longer than the sign-in itself.");
  if (cap && (i > cap.idle || m > cap.max)) out.push(`An app cannot be looser than Saros: ${limitText(cap)}.`);
  return out;
}

type Edit = { app: string | null; label: string; now: Limit; set: boolean };

function LimitsSection({ onChanged }: { onChanged: (text: string) => void }) {
  const { can } = useSession();
  const may = can("iam");
  const { read, reload } = useRead(() => readSessionLimits());
  const apps = useRead(() => readApps()).read;
  const [edit, setEdit] = useState<Edit | "new" | null>(null);
  const s = read?.state === "ok" ? read.data : null;
  const list: App[] | null = apps?.state === "ok" ? apps.data : null;
  const done = (text: string) => (setEdit(null), reload(), onChanged(text));
  const iap = s?.signIn === "iap";
  return (
    <Card as="section" data-limits="">
      <CardHead title="How long a sign-in lasts" sub="Everyone signs in again after the longest time, or sooner when they do nothing." right={may && s && <Button variant="secondary" h={28} onClick={() => setEdit({ app: null, label: "Saros", now: s.overall, set: s.overall.set })}>Change</Button>} />
      {!read && <RowBones template="minmax(0,1fr)" cells={1} rows={2} />}
      {read && read.state !== "ok" && <ReadFailed what="The limits" read={read} onRetry={reload} />}
      {s && (
        <div style={{ padding: "14px 18px", display: "flex", flexDirection: "column", gap: 12 }}>
          <KeyValue layout="rows" items={[
            { label: "Longest", value: minutesText(s.overall.max) }, { label: "Idle", value: s.overall.idle >= s.overall.max ? "No separate limit" : minutesText(s.overall.idle) },
            { label: "Set by", value: s.overall.set ? (s.overall.by ?? "Not recorded") : "Your deployment" },
          ]} />
          {iap && <Callout>{IAP_LINE}</Callout>}
          <div data-apps-held="">{appsHeldLines(s.appsHeld).map((l) => <p key={l.text} style={{ ...HINT, ...(l.held ? {} : { color: "var(--ar-warn)" }) }}>{l.text}</p>)}</div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 600 }}>Apps with their own, stricter times</span>
            {may && <Button variant="secondary" h={28} onClick={() => setEdit("new")}>Add an app</Button>}
          </div>
          {!s.apps.length && <p style={HINT}>None: every app has the times above.</p>}
          {s.apps.map((a) => (
            <div key={a.app} data-app-limit={a.app} style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, borderTop: "1px solid var(--ar-raised)", paddingTop: 8 }}>
              <span style={{ flex: 1, minWidth: 0 }}><span style={{ ...CUT, fontSize: 13 }}>{appName(a.app, list) || a.label}</span><span style={{ ...HINT, display: "block" }}>{limitText(a)}</span></span>
              {may && <KebabMenu label={`Actions for ${a.label || a.app}`} items={[{ label: "Change", onSelect: () => setEdit({ app: a.app, label: a.label || a.app, now: a, set: true }) }]} />}
            </div>
          ))}
        </div>
      )}
      {edit && s && <LimitsDialog edit={edit === "new" ? null : edit} s={s} apps={list} onClose={() => setEdit(null)} onDone={done} />}
    </Card>
  );
}

function LimitsDialog({ edit, s, apps, onClose, onDone }: { edit: Edit | null; s: SessionLimits; apps: App[] | null; onClose: () => void; onDone: (text: string) => void }) {
  // Longer times: only a platform admin approves them while making one takes two admins, any admin who may approve otherwise (as the service rules it).
  const takes = useTwoPeople("platform_admin") === false ? "any" : "platform_admin";
  const approvers = useApprovers(null, takes);
  const [app, setApp] = useState(edit?.app ?? "");
  const own = edit ? edit.app !== null : true;
  const start = edit?.now ?? s.overall;
  const [idle, setIdle] = useState(String(start.idle));
  const [max, setMax] = useState(String(start.max));
  const [ticket, setTicket] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const bad = limitProblems(idle, max, s, own ? s.overall : null);
  const i = Number(idle), m = Number(max);
  // Who would be signed out at once: asked only for Saros itself, where Saros keeps the sessions.
  const count = !own && s.signIn === "oidc" && !bad.length;
  const ending = useRead(() => (count ? readSessionsEnding(i, m) : Promise.resolve({ state: "ok" as const, data: 0 })), [count, i, m]).read;
  const waits = useWaits("loosen");
  const label = edit?.label ?? (app ? appName(app, apps) : "the app");
  const send = async (body: Parameters<typeof setSessionLimits>[0], did: string) => {
    setBusy(true);
    const r = await setSessionLimits(body, ticket);
    setBusy(false);
    if (r.state !== "ok") return setProblems([sentenceOf(r)]);
    onDone("waiting" in r.data ? `${did} sent. ${sentLine(true, approvers, takes)}` : `${did} saved.`);
  };
  const go = () => {
    const p = own && !app ? ["Choose the app."] : bad;
    if (p.length) return setProblems(p);
    void send({ ...(own ? { app } : {}), idle_minutes: i, max_minutes: m }, `Sign-in times for ${label}`);
  };
  const taken = new Set(s.apps.map((a) => a.app));
  return (
    <TaskDialog title={own ? (edit ? `Sign-in times for ${label}` : "Stricter times for an app") : "How long a sign-in lasts"} sub={waits === false ? "Applies at once, to people signed in now too." : `Shorter applies at once, to people signed in now too. Longer ${waitsWords(waits)}.`} go="Save" busy={busy} problems={problems} onGo={go} onClose={onClose} width={520}>
      {!edit && (
        <Labelled label="App">
          <Choose label="App" noun="apps" options={apps?.filter((a) => a.name !== SAROS_APP && !a.retired && !taken.has(a.name)).map((a) => ({ key: a.name, title: appName(a.name, apps) })) ?? null} picked={app ? [app] : []} onPick={([k]) => (setApp(k), setProblems([]))} empty={apps?.some((a) => a.name !== SAROS_APP && !a.retired) ? "Every app has its own times already." : "No apps yet. Add one first."} />
        </Labelled>
      )}
      <Text label="Longest sign-in, in minutes" hint={/^\d+$/.test(max) ? minutesText(m) : undefined} value={max} onChange={(v) => (setMax(v), setProblems([]))} />
      <Text label="Signed out after doing nothing, in minutes" hint="The same as the longest sign-in means no separate idle time." value={idle} onChange={(v) => (setIdle(v), setProblems([]))} />
      {count && ending?.state === "ok" && ending.data > 0 && <Callout>{ending.data === 1 ? "One person" : `${ending.data.toLocaleString("en-GB")} people`} signed in now would have to sign in again at once.</Callout>}
      {count && ending && ending.state !== "ok" && <p style={{ ...HINT, color: "var(--ar-err)" }}>How many people this signs out could not be read: {sentenceOf(ending)}</p>}
      <Ticket value={ticket} onChange={setTicket} />
      {edit?.set && <span><Button variant="secondary" h={28} disabled={busy} onClick={() => void send({ ...(edit.app ? { app: edit.app } : {}), clear: true }, edit.app ? `${label} back to Saros's times:` : "Back to your deployment's length:")}>{edit.app ? "Use Saros's times instead" : `Use the deployment's length instead (${minutesText(s.deployment)})`}</Button></span>}
    </TaskDialog>
  );
}

/* ═══════════════════ who is connected ═══════════════════ */

type KindFilter = "all" | SessionKind;
const KINDS: { value: KindFilter; label: string }[] = [{ value: "all", label: "All" }, { value: "person", label: "People" }, { value: "agent", label: "Machines" }, { value: "tool_server", label: "Tool servers" }];
const PER = 50;
const nameOf = (s: Session) => s.principal.name || s.principal.email || "Unnamed";
const under = (s: Session) => (s.kind === "person" ? (s.principal.email ?? "") : s.owner ? `Answered for by ${s.owner.name}` : "Nobody is recorded as answering for it");
const seen = (s: Session): number => Date.parse(s.last_seen_at || s.started_at) || 0;

/** The sessions a filter and a search keep, live ones first, then the latest seen. */
export function sessionsShown(all: readonly Session[], kind: KindFilter, query: string): Session[] {
  const q = query.trim().toLowerCase();
  return all.filter((s) => (kind === "all" || s.kind === kind) && (!q || [s.principal.name, s.principal.email, s.owner?.name, s.client.name].some((x) => (x ?? "").toLowerCase().includes(q)))).sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || seen(b) - seen(a));
}

const STATE: Record<string, { tone: "ok" | "warn" | "err" | "neutral"; word: string }> = { active: { tone: "ok", word: "Active" }, idle: { tone: "warn", word: "Idle" }, expired: { tone: "neutral", word: "Not seen lately" }, revoked: { tone: "err", word: "Ended" } };
const StateChip = ({ s }: { s: Session }) => <Chip tone={STATE[s.state]?.tone ?? "neutral"}>{STATE[s.state]?.word ?? s.state}</Chip>;

function LiveSessions({ onChanged }: { onChanged: (text: string) => void }) {
  const { session, can } = useSession();
  const may = can("iam");
  const { narrow } = useViewport();
  const { answer, reload } = useDoor<SessionList>("sessions");
  const drawer = useDrawer<string>();
  const [kind, setKind] = useState<KindFilter>("all");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<string[]>([]);
  const [ending, setEnding] = useState<Session[] | null>(null);
  const all = useMemo(() => (answer?.state === "ok" ? (answer.data?.sessions ?? []) : []), [answer]);
  const mayEnd = (s: Session) => may && isEndable(s) && !(s.kind === "person" && s.principal.id === session?.sub);
  const shown = sessionsShown(all, kind, q);
  const paged = pageOf(shown, page, PER);
  const chosen = all.filter((s) => picked.includes(s.id) && mayEnd(s));
  const open = drawer.item ? all.find((s) => s.id === drawer.item) : undefined;
  const T = narrow ? "minmax(0,1fr)" : `${may ? "24px " : ""}minmax(0,1.4fr) minmax(0,1fr) 120px 130px`;
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <div className="ar-noscroll" style={{ display: "flex", overflowX: "auto", maxWidth: "100%" }}>
          <Segmented label="Kind of session" size="filter" value={kind} onChange={(k) => (setKind(k), setPage(1))} options={KINDS.map((k) => ({ value: k.value, label: answer?.state === "ok" ? `${k.label} ${sessionsShown(all, k.value, "").length}` : k.label }))} />
        </div>
        <span style={{ flex: 1 }} />
        {chosen.length > 0 && <Button variant="danger-outline" h={32} onClick={() => setEnding(chosen)}>{endWords(chosen).go}</Button>}
        <SearchField value={q} onChange={(v) => (setQ(v), setPage(1))} placeholder="Search sessions" style={{ width: narrow ? "100%" : 260 }} />
      </div>
      <Card>
        {!narrow && <TableHead template={T} cols={[...(may ? [{ label: "" }] : []), { label: "Who" }, { label: "Connected with" }, { label: "Last seen" }, { label: "State" }]} />}
        {!answer && <RowBones template={T} cells={narrow ? 1 : 4} />}
        {answer && answer.state !== "ok" && <div role="alert" style={{ ...BODY, padding: "14px 18px", color: "var(--ar-err)" }}>The sessions could not be read{answer.state === "error" ? `: ${answer.message}` : ": this service does not list them"}. <Button variant="secondary" h={28} onClick={reload}>Try again</Button></div>}
        {answer?.state === "ok" && !shown.length && <Empty title={all.length ? "Nothing matches" : "Nobody is connected"}>{all.length ? "Try another word or kind." : "People and machines appear here from their first request."}</Empty>}
        {paged.rows.map((s) => (
          <div key={s.id} style={{ position: "relative" }}>
            <TableRow template={T} onClick={() => drawer.open(s.id)} current={drawer.item === s.id} title={`Open the session of ${nameOf(s)}`}>
              {!narrow && may && <span />}
              <span style={{ minWidth: 0, paddingLeft: narrow && mayEnd(s) ? 28 : 0 }}><span style={{ ...CUT, fontSize: 13, fontWeight: 500 }}>{nameOf(s)}</span><span style={{ ...CUT, ...HINT }}>{under(s)}</span>{narrow && <span style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 4 }}><StateChip s={s} /><span style={HINT}><RelTime iso={s.last_seen_at ?? s.started_at} /></span></span>}</span>
              {!narrow && <span style={{ ...CUT, ...BODY }}>{s.client.name || clientWord(s.client.kind)}</span>}
              {!narrow && <span style={BODY}><RelTime iso={s.last_seen_at ?? s.started_at} /></span>}
              {!narrow && <span><StateChip s={s} /></span>}
            </TableRow>
            {mayEnd(s) && <span style={{ position: "absolute", left: 16, top: narrow ? 12 : "50%", transform: narrow ? undefined : "translateY(-50%)" }}><SelectBox checked={picked.includes(s.id)} onToggle={() => setPicked((p) => (p.includes(s.id) ? p.filter((x) => x !== s.id) : [...p, s.id]))} label={`Select the session of ${nameOf(s)}`} /></span>}
          </div>
        ))}
      </Card>
      {shown.length > 0 && <Pagination paged={paged} onPage={setPage} noun="sessions" />}
      {open && (
        <Drawer onClose={drawer.close} closing={drawer.closing} labelledBy="session-title">
          <DrawerHead style={{ paddingBottom: 16 }}>
            <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
              <div style={{ flex: 1, minWidth: 0 }}><h2 id="session-title" style={{ margin: 0, fontSize: 17, fontWeight: 600, lineHeight: 1.3, overflowWrap: "anywhere" }}>{nameOf(open)}</h2><p style={{ ...HINT, marginTop: 4, overflowWrap: "anywhere" }}>{under(open)}</p></div>
              <CloseButton onClick={drawer.close} label={`Close ${nameOf(open)}`} />
            </div>
          </DrawerHead>
          <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "22px 24px 56px", display: "flex", flexDirection: "column", gap: 18 }}>
            <KeyValue layout="rows" items={[
              { label: "State", value: <StateChip s={open} /> }, { label: "Kind", value: kindWord(open.kind) }, { label: "With", value: open.client.name || clientWord(open.client.kind) }, { label: "To", value: open.target.name },
              { label: "Began", value: absoluteTime(open.started_at) }, { label: "Last seen", value: open.last_seen_at ? absoluteTime(open.last_seen_at) : "Not recorded" }, { label: "Ends", value: open.expires_at ? absoluteTime(open.expires_at) : "No end recorded" },
              { label: "Signed in by", value: open.issued_by?.name || "Not recorded" },
            ]} />
            {mayEnd(open) && <><p style={BODY}>{consequence(open)}</p><span><Button variant="danger-outline" h={32} onClick={() => setEnding([open])}>{endWords([open]).go}</Button></span></>}
            {may && (attachedKey(open) || open.kind === "tool_server") && <p style={BODY}>{consequence(open)}</p>}
            {attachedKey(open) && <span style={{ display: "flex", gap: 14 }}><Link href={`/runs?of=${encodeURIComponent(open.principal.id)}`} style={{ fontSize: 13, textDecoration: "underline" }}>Open its runs</Link><Link href={recordHref(open.principal.id)} style={{ fontSize: 13, textDecoration: "underline" }}>Open its record</Link></span>}
          </div>
        </Drawer>
      )}
      {ending && <EndDialog rows={ending} onClose={() => setEnding(null)} onDone={(t) => { setEnding(null); setPicked([]); drawer.close(); reload(); onChanged(t); }} />}
    </>
  );
}

function EndDialog({ rows, onClose, onDone }: { rows: Session[]; onClose: () => void; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const one = rows.length === 1 ? rows[0] : null;
  const words = endWords(rows);
  // Every application that would be blocked is named, whatever else is left to "and more".
  const apps = rows.filter(applicationKey);
  const listed = [...apps, ...rows.filter((s) => !applicationKey(s)).slice(0, Math.max(0, 5 - apps.length))];
  const go = async () => {
    setBusy(true);
    const a = one ? await ask<SessionsEnded>("sessionEnd", { params: { id: one.id } }) : await ask<SessionsEnded>("sessionsEnd", { body: { ids: rows.map((s) => s.id) } });
    setBusy(false);
    if (a.state === "ok") {
      const keys = a.data?.live_keys?.length ?? 0;
      return onDone(`${words.done}${keys ? ` ${keys} API key${keys === 1 ? "" : "s"} they made still work${keys === 1 ? "s" : ""}: see Agents and API keys.` : ""}`);
    }
    // A batch refused part way names what it ended first: that is said, never hidden behind the refusal.
    const first = a.state === "error" ? refusalField(a, "ended") : null;
    const names = Array.isArray(first) ? rows.filter((r) => first.includes(r.id)).map(nameOf) : [];
    setProblems([a.state === "error" ? a.message : "This service does not end sessions.", ...(names.length ? [`Ended before that: ${names.join(", ")}. The rest were not.`] : [])]);
  };
  return (
    <DangerDialog title={words.title} go={words.go} busy={busy} problems={problems} onGo={() => void go()} onClose={onClose}>
      {listed.map((s) => <p key={s.id} style={{ ...BODY, overflowWrap: "anywhere" }}>{consequence(s)}</p>)}
      {rows.length > listed.length && <p style={HINT}>And {rows.length - listed.length} more.</p>}
    </DangerDialog>
  );
}

