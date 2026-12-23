"use client";
import { HiddenSecret } from "./kit/HiddenSecret";
import { Failure } from "./pending";

import { IapAccess } from "./iap-access";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button, Mono, Status, Tag, type Tone } from "./ui";
import { Donut, RankBar, StackedBar } from "./charts";
import { usePageFacts } from "./assistant";
import { CURRENT_USER } from "@/lib/user";
import { useSession, signerName } from "@/lib/use-session";
import { soon } from "@/lib/soon";
import { notBuiltOf } from "@/lib/not-built";
import { disconnectIdentity, mintKey, readIdentities, readUsers, removeVaultKey, revokeKey as revokeKeyDoor, setAttachedPolicy, setIdentityOwner, setUserAccess, signOutUser } from "@/lib/api/l2";
import type { LiveKey } from "@/lib/api/pending";
import {
  Card,
  EventLine,
  FindingLine,
  FoldSection,
  KINDS,
  kindMeta,
  LiveKeys,
  RISK_COLOR,
  entryName,
  findEntry,
  identityEntry,
  identityKey,
  identityUrl,
  kindLabel,
  personEntry,
  type Entry,
  type Finding,
  type Identity,
  type People,
  type Person,
  type Register,
} from "./identity-shared";
import { IdentityRoster, NO_FILTER, keyToReview, rosterFilterOf, rosterHref, type RosterFilter } from "./identity-roster";
import { IdentityPage, OwnerDialog, type IamActions, type OwnerDraft } from "./identity-page";
import { ConfirmModal, DrillModal, RecordModal } from "./drill";
import { PageHeader } from "./section";
import { waits } from "@/components/inbox/waiting";
import { setBlock } from "@/lib/waiting";

/** The page's name, as the shell's navigation labels it. */
/** The page title, the same as the navigation's label. Drawn as a literal below so shell's title check (tests/nav.test.ts, W-shell-20) reads it. */
export const IAM_TITLE = "People and agents";

/**
 * Identity and access: who may use this platform, and every identity that
 * is not a person.
 *
 * One roster holds both: the people the identity provider has signed in and
 * the workflows, attached agents, MCP servers, keys and vault credentials
 * that can act here. A row opens the identity in a modal over the page, with
 * a "Go to page" to its own page (`/iam?identity=<id>`): what needs
 * attention, what it may do, what the register measured of its use, and its
 * entries in the audit trail. A figure or a chart segment opens the
 * identities it counts in a modal; the page never scrolls or moves for it.
 *
 * Every number is computed from what the two IAM doors answered on this
 * read (`GET /api/iam/identities`, `GET /api/iam/users`). Nothing here is a
 * stored verdict, and nothing is generated: a time the doors do not give is
 * left empty.
 */

/** How a kind the register names as not built is said in a sentence. */
const UNBUILT_WORD: Record<string, string> = { mcp_server: "MCP servers", vault_credential: "stored credentials" };

/**
 * `machinesOnly`: the register's non-human identities alone (keys, agents, services, tool servers, stored credentials),
 * as the Agents tab of Agents and API keys draws them; people are on Users and access. `?identity=` opens one in a modal.
 */
export function Iam({ machinesOnly = false }: { machinesOnly?: boolean }) {
  return (
    <Suspense>
      <IamPage machinesOnly={machinesOnly} />
    </Suspense>
  );
}

/** The roster in a modal, narrowed to what a figure counts; its filter is its own, so the page's roster is left as it was. */
function RosterDrill({ initial, ...rest }: { initial: RosterFilter } & Omit<Parameters<typeof IdentityRoster>[0], "filter" | "onFilter">) {
  const [filter, setFilter] = useState<RosterFilter>(initial);
  return <IdentityRoster {...rest} filter={filter} onFilter={setFilter} />;
}

function IamPage({ machinesOnly }: { machinesOnly: boolean }) {
  const params = useSearchParams();
  const selected = machinesOnly ? "" : (params.get("identity") ?? "");
  const editOwner = params.get("owner") === "1";

  const [reg, setReg] = useState<Register | null>(null);
  const [regError, setRegError] = useState("");
  const [people, setPeople] = useState<People | null>(null);
  const [peopleError, setPeopleError] = useState("");
  // A filtered drill-down's "Go to page" names its filter in the address (rosterHref).
  const [filter, setFilter] = useState<RosterFilter>(() => rosterFilterOf(params));
  const { session: me } = useSession();
  const byName = signerName(me, CURRENT_USER.name);
  /** Behind Google IAP a person's roles come from this deployment's role map, never from the sign-in. */
  const [busy, setBusy] = useState("");
  /** What the last action did. `keys` is a held-out person's unrevoked API keys, which keep working; `secret` a key shown this once. */
  const [notice, setNotice] = useState<{ tone: Tone; text: string; secret?: string; keys?: LiveKey[] } | null>(null);
  // One clock reading per mount; "idle 30 days" must not move while the page is open.
  const [now] = useState(() => Date.now());
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  /* What is open over the page. Each is a key into the latest read, so an action's re-read shows in the modal at once. */
  // On Agents and API keys, `?identity=` opens that identity whenever the address comes to name it.
  const named = machinesOnly ? params.get("identity") : null;
  const [openKey, setOpenKey] = useState<string | null>(named);
  const [seenNamed, setSeenNamed] = useState<string | null>(named);
  if (named !== seenNamed) {
    setSeenNamed(named);
    if (named) setOpenKey(named);
  }
  const [ownerKey, setOwnerKey] = useState<string | null>(null);
  const [rosterView, setRosterView] = useState<{ title: string; filter: RosterFilter; n: number } | null>(null);
  const [findingsOpen, setFindingsOpen] = useState(false);
  const [record, setRecord] = useState<string | null>(null);
  const [rotating, setRotating] = useState<Identity | null>(null);
  const fold = (id: string) => ({ folded: Boolean(folded[id]), onToggle: () => setFolded((f) => ({ ...f, [id]: !f[id] })) });

  /* The two doors are read apart: one failing leaves the other on the page. */
  const load = useCallback(async () => {
    const [r, p] = await Promise.allSettled([readIdentities(), readUsers()]);
    if (r.status === "fulfilled") {
      setReg(r.value as unknown as Register);
      setRegError("");
    } else setRegError((r.reason as Error)?.message || "the request failed");
    if (p.status === "fulfilled") {
      setPeople(p.value as unknown as People);
      setPeopleError("");
    } else setPeopleError((p.reason as Error)?.message || "the request failed");
  }, []);
  useEffect(() => soon(load), [load]);

  /* ── the register ── */

  const all = useMemo(() => reg?.identities ?? [], [reg]);
  /** The kinds the register names as not built: none can be listed, so none is counted as zero. */
  const unbuiltKinds = useMemo(() => notBuiltOf(reg).filter((k) => (KINDS as string[]).includes(k)), [reg]);
  const unbuiltWords = unbuiltKinds.map((k) => UNBUILT_WORD[k] ?? kindMeta(k).plural.toLowerCase());
  const findingsOf = useMemo(() => {
    const m = new Map<string, Finding[]>();
    for (const f of reg?.findings ?? []) {
      if (!f.identity.id) continue;
      const k = identityKey(f.identity);
      m.set(k, [...(m.get(k) ?? []), f]);
    }
    return m;
  }, [reg]);

  /* ── people: everyone who has signed in, as the users door lists them ── */

  const peopleRead = Boolean(people) || Boolean(peopleError);
  // Nothing until the users door has answered or failed: the first paint is the same on the server and here.
  const persons: Person[] = useMemo(() => (peopleRead && !machinesOnly ? (people?.users ?? []) : []), [people, peopleRead, machinesOnly]);

  const entries: Entry[] = useMemo(() => [...persons.map(personEntry), ...all.map(identityEntry)], [persons, all]);
  const entry = selected ? findEntry(entries, selected) : null;
  const openEntry = openKey ? findEntry(entries, openKey) : null;
  const ownerEntry = ownerKey ? findEntry(entries, ownerKey) : null;
  const ownerIdentity = ownerEntry?.type === "identity" ? ownerEntry.identity : null;
  const shownEntry = entry ?? openEntry;

  /* ── the posture ── */

  const live = all.filter((i) => i.status !== "revoked");
  const unowned = live.filter((i) => !i.owner).length;
  const owned = live.length - unowned;
  const toReview = all.filter((i) => keyToReview(i, now)).length;
  const findings = reg?.findings ?? [];
  const errs = findings.filter((f) => f.severity === "err").length;
  const warns = findings.filter((f) => f.severity === "warn").length;
  const sessionsOpen = persons.reduce((n, u) => n + u.sessions, 0);
  // Each identity at the risk the register gives it: an agent's is the highest among the tools its definition grants (`facts.risk_from`
  // says which). A blank risk is never counted as "reads only": an agent whose risk could not be read is counted as not known, and a
  // tool server or a stored credential, which calls nothing itself, is left out of the chart.
  const REACH: { risk: string; label: string }[] = [
    { risk: "read", label: "Reads only" },
    { risk: "write", label: "Writes records" },
    { risk: "risky", label: "Acts outside the system" },
    { risk: "destructive", label: "Destructive" },
  ];
  const actors = live.filter((i) => i.risk || i.kind === "workflow" || i.kind === "attached_agent" || i.kind === "application" || i.kind === "api_key");
  const reachBy = [
    ...REACH.map(({ risk, label }) => {
      const n = actors.filter((i) => i.risk === risk).length;
      return { label, value: n, color: RISK_COLOR[risk], meta: `${n}` };
    }),
    ...(actors.some((i) => !i.risk) ? [{ label: "Risk not known", value: actors.filter((i) => !i.risk).length, color: "var(--t-line-strong)", meta: `${actors.filter((i) => !i.risk).length}` }] : []),
  ];
  const noReach = live.length - actors.length;
  const permList = people?.permissions.map((p) => p.permission) ?? [];
  const roleList = people?.roles ?? [];
  const holders = (role: string) => persons.filter((p) => p.last_app_roles.includes(role)).length;

  usePageFacts(
    reg && people
      ? {
          people: { signedIn: persons.length, sessionsOpen, ssoConfigured: people.sso.configured, roles: people.roles },
          identities: reg.counts,
          ownership: { owned, unowned },
          findings: reg.findings.map((f) => ({ severity: f.severity, title: f.title, identity: f.identity.name })),
          filters: filter,
          open: shownEntry ? { key: shownEntry.key, name: entryName(shownEntry) } : null,
        }
      : null,
  );

  /* ── actions: every one maps onto a backend door, through the generated client (lib/api/l2.ts) ── */

  const act = async (label: string, fn: () => Promise<unknown>, done: (d: Record<string, unknown>) => { tone: Tone; text: string; secret?: string; keys?: LiveKey[] }) => {
    setBusy(label);
    try {
      // A refusal rejects with the backend's own message.
      const d = ((await fn()) ?? {}) as Record<string, unknown>;
      setNotice(done(d));
      await load();
    } catch (e) {
      setNotice({ tone: "err", text: (e as Error).message });
    } finally {
      setBusy("");
    }
  };
  const revokeKey = (i: Identity) => act(`revoke:${i.id}`, () => revokeKeyDoor(i.id), () => ({ tone: "ok", text: `Revoked ${i.name}.` }));
  const rotateKey = (i: Identity) =>
    act(
      `rotate:${i.id}`,
      async () => {
        // The new key first, with what the old one held: a refused mint leaves the old one standing.
        const held = Array.isArray(i.facts.permissions) ? (i.facts.permissions as unknown[]).filter((p): p is string => typeof p === "string") : undefined;
        const minted = await mintKey(i.name, typeof i.facts.agent === "string" && i.facts.agent ? i.facts.agent : null, held?.length ? held : undefined);
        let revokeFailed = "";
        await revokeKeyDoor(i.id).catch((e: Error) => {
          revokeFailed = e.message;
        });
        return { ...minted, revokeFailed };
      },
      (d) =>
        d.revokeFailed
          ? { tone: "err", text: `Old key of ${i.name} not revoked: ${String(d.revokeFailed)}; copy the new key, shown once.`, secret: String(d.key ?? "") }
          : { tone: "ok", text: `Rotated ${i.name}; copy the new key, shown once.`, secret: String(d.key ?? "") },
    );
  const disconnectService = (i: Identity) =>
    act(`service:${i.id}`, () => disconnectIdentity("attached_agent", i.id), () => ({ tone: "warn", text: `${i.name} is disconnected.` }));
  const blockAgent = (i: Identity, blocked: boolean, reason = "") =>
    act(`block:${i.id}`, () => setBlock("agent", i.id, blocked, reason), (waiting) => ({ tone: blocked || waits(waiting) ? "warn" : "ok", text: blocked ? `${i.name} is blocked.` : waiting ? `${i.name} stays blocked until a second person approves.` : `${i.name} is unblocked.` }));
  const gateAgent = (i: Identity) => act(`gate:${i.id}`, () => setAttachedPolicy({ id: i.id, gate_at: "write" }), () => ({ tone: "ok", text: `${i.name} now stops for a person at write and above.` }));
  const disconnectServer = (i: Identity) => act(`disconnect:${i.id}`, () => disconnectIdentity("mcp_server", i.id), () => ({ tone: "ok", text: `Disconnected ${i.name} from the registry.` }));
  const removeSecret = (i: Identity) => act(`secret:${i.id}`, () => removeVaultKey(i.id), () => ({ tone: "ok", text: `Removed \${secret:${i.id}} from the vault.` }));
  /** Null when saved; the refusal otherwise, for the owner dialog to show where it was asked. */
  const saveOwner = async (i: Identity, draft: OwnerDraft): Promise<string | null> => {
    let saved = false;
    let refused = "";
    await act(
      `owner:${i.id}`,
      () =>
        // The service takes every register kind (identity/register.py KINDS); the generated OwnerRequest predates `application`.
        // `owner_sub` names a signed-in person picked as the owner (the service checks they have signed in); ahead of the generated type.
        setIdentityOwner({ kind: i.kind as Parameters<typeof setIdentityOwner>[0]["kind"], id: i.id, owner: draft.owner, purpose: draft.purpose, review_due_at: draft.review || null, by: byName, ...(draft.ownerSub ? { owner_sub: draft.ownerSub } : {}) } as Parameters<typeof setIdentityOwner>[0]).catch((e: Error) => {
          refused = e.message || "the request failed";
          throw e;
        }),
      () => {
        saved = true;
        return { tone: "ok", text: draft.owner ? `${draft.owner} now answers for ${i.id}.` : `Owner cleared on ${i.id}.` };
      },
    );
    return saved ? null : refused || "the request failed";
  };
  const liveKeysOf = (d: Record<string, unknown>): LiveKey[] =>
    Array.isArray(d.live_keys) ? (d.live_keys as LiveKey[]).filter((k) => k && typeof k.id === "string") : [];
  /** The keys a hold revoked in the same act, when it was asked to, as a clause; "" when it was not asked. */
  const revokedPart = (d: Record<string, unknown>, asked: boolean): string => {
    const revoked = Array.isArray(d.revoked_keys) ? (d.revoked_keys as LiveKey[]).filter((k) => k && typeof k.id === "string") : [];
    if (revoked.length) return `; revoked ${revoked.map((k) => `${k.name} (${k.prefix}…)`).join(", ")}`;
    return asked ? "; no API key of theirs still worked" : "";
  };
  const signOut = (p: Person, revokeKeys = false) =>
    act(`signout:${p.sub}`, () => signOutUser(p.sub, revokeKeys), (d) => ({
      tone: "warn",
      text: `${p.name || p.email} is held out${revokedPart(d, revokeKeys)}.`,
      keys: liveKeysOf(d),
    }));
  const setAccess = (p: Person, disabled: boolean, revokeKeys = false) =>
    act(`user:${p.sub}`, () => setUserAccess(p.sub, disabled, byName, revokeKeys), (d) =>
      disabled
        ? { tone: "warn", text: `${p.name || p.email} is held out${revokedPart(d, revokeKeys)}.`, keys: liveKeysOf(d) }
        : (d as { pending?: unknown }).pending
          ? { tone: "warn", text: `${p.name || p.email} stays out until another platform admin approves letting them back in.` }
          : { tone: "ok", text: `${p.name || p.email} is let back in.` },
    );

  /** An identity opens in a modal over the page; "Assign owner" opens only the owner dialog. */
  const open = (key: string, owner = false) => (owner ? setOwnerKey(key) : setOpenKey(key));
  const byRef = (f: Finding) => all.find((i) => i.kind === f.identity.kind && i.id === f.identity.id);
  const runFinding = (f: Finding) => {
    const i = byRef(f);
    if (!f.action || !i) return;
    switch (f.action.op) {
      case "revoke_key":
        return void revokeKey(i);
      case "rotate_key":
        return void rotateKey(i);
      case "block_agent":
        return void blockAgent(i, true);
      case "gate_agent":
        return void gateAgent(i);
      case "disconnect_server":
        return void disconnectServer(i);
      case "remove_secret":
        return void removeSecret(i);
      case "assign_owner":
        return open(identityKey(i), true);
      case "open_builder":
        // The register names the agent by an old address (the native agent page is gone): the agent's own identity opens over the page.
        return open(identityKey(i));
    }
  };
  const actions: IamActions = {
    revokeKey: (i) => void revokeKey(i),
    // Rotating revokes the old key once the new one is minted: asked first, since it cannot be taken back.
    rotateKey: (i) => setRotating(i),
    blockAgent: (i, b) => void blockAgent(i, b),
    disconnectService: (i) => void disconnectService(i),
    gateAgent: (i) => void gateAgent(i),
    disconnectServer: (i) => void disconnectServer(i),
    removeSecret: (i) => void removeSecret(i),
    saveOwner,
    runFinding,
    signOut: (p, revokeKeys) => void signOut(p, revokeKeys),
    setAccess: (p, d, revokeKeys) => void setAccess(p, d, revokeKeys),
  };

  /** The identities a figure counts, in a modal over the page: the page's own roster and its scroll stay as they were. */
  const show = (title: string, patch: Partial<RosterFilter>) => setRosterView((v) => ({ title, filter: { ...NO_FILTER, ...patch }, n: (v?.n ?? 0) + 1 }));
  const ownerStoreDown = reg?.store === "db unreachable";
  /* The users door answers an empty trail when its store is down; that is "not read", not "nothing happened". */
  const auditDown = people?.store === "db unreachable";
  const auditError = peopleError || (auditDown ? "its store is not reachable" : "");
  const loading = !reg && !people && !regError && !peopleError;
  /* A door that failed is shown with its reason above; every panel it feeds says it was not read, and nothing is counted as zero. */
  const quietDown = Boolean(regError || peopleError);
  const noReg = Boolean(regError) && !reg;
  const noPeople = Boolean(peopleError) && !people;
  const notRead = (what: string) => (what ? "Not read." : "");

  const strip: { label: string; value: string; sub: string; go: () => void }[] = [
    { label: "People", value: people ? String(persons.length) : "—", sub: people ? (people.sso.configured ? "signed in through Identity-Aware Proxy" : "sign-in is not set up on the service") : "", go: () => show("People", { groups: ["people"] }) },
    { label: "Sessions open", value: people ? String(sessionsOpen) : "—", sub: people ? "people seen in the last 30 minutes" : "", go: () => show("Sessions open", { groups: ["people"], statuses: ["signed in"] }) },
    {
      label: "Non-human identities",
      value: reg ? String(live.length) : "—",
      sub: reg ? `${KINDS.filter((k) => live.some((i) => i.kind === k)).length} kinds on the register${unbuiltWords.length ? `; ${unbuiltWords.join(" and ")}: not built` : ""}` : "",
      go: () => show("Non-human identities", { groups: ["agents", "machines"] }),
    },
    { label: "With a named owner", value: reg ? `${live.length ? Math.round((owned / live.length) * 100) : 0}%` : "—", sub: reg ? `${unowned} without one` : "", go: () => show("Without a named owner", { flags: ["unowned"] }) },
    { label: "Credentials to review", value: reg ? String(toReview) : "—", sub: "keys unused, idle or past 90 days", go: () => show("Credentials to review", { flags: ["review"] }) },
    {
      label: "Findings",
      value: reg ? String(findings.length) : "—",
      sub: reg ? `${errs} to fix now · ${warns} to review` : "",
      go: () => setFindingsOpen(true),
    },
  ];

  const noticeBar = notice && (
    <div className="relative flex flex-wrap items-center gap-3 overflow-hidden rounded-lg border border-line bg-surface py-2.5 pr-3 pl-4 elev-1">
      <span className={`absolute inset-y-0 left-0 w-[3px] ${notice.tone === "err" ? "bg-err" : notice.tone === "warn" ? "bg-warn" : "bg-ok"}`} />
      <Status tone={notice.tone}>{notice.tone === "err" ? (notice.secret ? "Part done" : "Refused") : "Done"}</Status>
      <span className="min-w-0 basis-[420px] grow text-[12.5px] leading-[1.5] text-fg">{notice.text}</span>
      <Button size="sm" variant="solid" tone="neutral" onClick={() => setNotice(null)}>
        Dismiss
      </Button>
      {notice.secret && (
        <span className="flex w-full flex-wrap items-center gap-2">
          <HiddenSecret key={notice.secret} value={notice.secret} label="the new key" />
          <Button size="sm" variant="solid" tone="ink" onClick={() => navigator.clipboard?.writeText(notice.secret ?? "")}>
            Copy
          </Button>
        </span>
      )}
      {notice.keys && <LiveKeys keys={notice.keys} onRevoked={() => void load()} />}
    </div>
  );
  /** The findings by severity; each opens its identity in a modal, and its action runs where it is. */
  const findingGroups = (["err", "warn", "info"] as const).map((sev) => {
    const group = findings.filter((f) => f.severity === sev);
    if (!group.length) return null;
    return (
      <div key={sev} className="border-b border-line last:border-0">
        <div className="flex items-center gap-2 border-b border-line bg-raise/40 px-4 py-1.5 text-[11px] font-medium text-faint">
          <span className={`size-1.5 rounded-[2px] ${sev === "err" ? "bg-err" : sev === "warn" ? "bg-warn" : "bg-line-strong"}`} />
          {sev === "err" ? "Fix now" : sev === "warn" ? "Review" : "Notes"} · {group.length}
        </div>
        {group.map((f) => (
          <FindingLine
            key={f.id}
            finding={f}
            showIdentity
            busy={Boolean(f.identity.id) && busy.endsWith(`:${f.identity.id}`)}
            onRun={runFinding}
            onOpen={f.identity.id ? () => open(identityKey(f.identity)) : () => show("Without a named owner", { flags: ["unowned"] })}
          />
        ))}
      </div>
    );
  });

  const errorLines = (
    <>
      {regError && <Failure what="The identity register could not be read" message={regError} />}
      {peopleError && <Failure what="People and the audit trail could not be read" message={peopleError} />}
    </>
  );

  /** One identity: on its own page (`/iam?identity=`), or in the modal a row opens. */
  const identityView = (e: Entry, opts: { editOwner?: boolean; compact?: boolean } = {}) => (
    <IdentityPage
      key={e.key}
      entry={e}
      findings={findingsOf.get(e.key) ?? []}
      events={people && !auditDown ? people.events : null}
      eventsError={auditError}
      people={people}
      now={now}
      meSub={me?.sub ?? ""}
      busy={busy}
      ownerStoreDown={ownerStoreDown}
      editOwner={Boolean(opts.editOwner)}
      compact={opts.compact}
      actions={actions}
      unread={quietDown}
      keysOfPerson={e.type === "person" && reg ? all.filter((i) => i.kind === "api_key" && i.status === "active" && i.owner?.owner_sub === e.person.sub) : null}
    />
  );

  /* ═══════════════════ what opens over the page ═══════════════════ */

  const modals = (
    <>
      {rosterView && (
        <DrillModal title={rosterView.title} size="xl" href={rosterHref(rosterView.filter)} onClose={() => setRosterView(null)}>
          <RosterDrill
            key={rosterView.n}
            search={false}
            initial={rosterView.filter}
            entries={entries}
            findingsOf={findingsOf}
            now={now}
            loading={loading}
            meSub={me?.sub ?? ""}
            onOpen={(key) => open(key)}
            onAssignOwner={(key) => open(key, true)}
            ownerStoreDown={ownerStoreDown}
            unread={noReg || noPeople}
            notBuiltKinds={unbuiltKinds}
          />
        </DrillModal>
      )}
      {findingsOpen && (
        <DrillModal title="Findings" subtitle="Each finding has the action that clears it." count={reg ? findings.length : undefined} size="lg" href="/iam#findings" onClose={() => setFindingsOpen(false)}>
          {noticeBar && <div className="border-b border-line p-3">{noticeBar}</div>}
          {!reg && !regError && <p className="px-4 py-3 text-[12px] text-faint">Reading the register…</p>}
          {noReg && <p className="px-4 py-3 text-[12px] text-faint">Not read.</p>}
          {reg && findings.length === 0 && <p className="px-4 py-3 text-[12px] text-dim">No findings on this read.</p>}
          {findingGroups}
        </DrillModal>
      )}
      {openKey && (
        <DrillModal
          title={openEntry ? entryName(openEntry) : openKey}
          subtitle={openEntry ? `${kindLabel(openEntry)} · ${openEntry.type === "person" ? openEntry.person.email || openEntry.person.sub : openEntry.identity.id}` : undefined}
          href={machinesOnly ? undefined : identityUrl(openKey)}
          size="xl"
          onClose={() => setOpenKey(null)}
        >
          <div className="flex flex-col gap-4 p-4">
            {errorLines}
            {noticeBar}
            {openEntry ? (
              identityView(openEntry, { compact: true })
            ) : loading || (!reg && !regError) || (!people && !peopleError) ? (
              <p className="text-[12.5px] text-faint">Reading the identity…</p>
            ) : (
              <p className="text-[12.5px] text-dim">This identity is no longer on the roster.</p>
            )}
          </div>
        </DrillModal>
      )}
      {ownerKey && ownerIdentity && <OwnerDialog key={ownerKey} identity={ownerIdentity} busy={busy} onSave={saveOwner} onClose={() => setOwnerKey(null)} people={people?.users ?? null} />}
      {record && <RecordModal href={record} onClose={() => setRecord(null)} />}
      {rotating && (
        <ConfirmModal
          title={`Rotate ${rotating.name || rotating.id}?`}
          go="Rotate now"
          loading={busy === `rotate:${rotating.id}`}
          permission="iam"
          onGo={() => {
            const i = rotating;
            setRotating(null);
            void rotateKey(i);
          }}
          onClose={() => setRotating(null)}
        >
          <p className="text-[12.5px] text-dim">A new key with the same permissions is made and shown once; the old key stops working at once.</p>
        </ConfirmModal>
      )}
    </>
  );

  /* ═══════════════════ one identity ═══════════════════ */

  if (selected) {
    return (
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4 px-5 py-7">
        <div>
          <Button size="sm" variant="solid" tone="neutral" href="/iam">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M15 6l-6 6 6 6" />
            </svg>
            Identity and access
          </Button>
        </div>
        {errorLines}
        {noticeBar}
        {quietDown && !entry ? (
          <p className="text-[12.5px] text-faint">The roster could not be read.</p>
        ) : entry ? (
          identityView(entry, { editOwner })
        ) : loading || (!reg && !regError) || (!people && !peopleError) ? (
          <p className="text-[12.5px] text-faint">Reading the identity…</p>
        ) : (
          <div className="flex flex-col gap-1.5 rounded-lg border border-dashed border-line-strong px-6 py-10">
            <span className="text-[14px] font-medium">No identity with this id is on the roster</span>
            <Mono className="text-[12px] text-dim">{selected}</Mono>
          </div>
        )}
        {modals}
      </div>
    );
  }

  /* ═══════════════════ the roster and the estate ═══════════════════ */

  if (machinesOnly)
    return (
      <div className="flex flex-col gap-4">
        {errorLines}
        {noticeBar}
        <FoldSection
          id="findings"
          {...fold("findings")}
          title="Findings"
          caption="Each finding has the action that clears it."
          meta={reg ? <Tag tone={errs ? "err" : warns ? "warn" : "neutral"}>{findings.length}</Tag> : null}
        >
          {!reg && !regError && <p className="px-4 py-3 text-[12px] text-faint">Reading the register…</p>}
          {noReg && <p className="px-4 py-3 text-[12px] text-faint">Not read.</p>}
          {reg && findings.length === 0 && <p className="px-4 py-3 text-[12px] text-dim">No findings on this read.</p>}
          {findingGroups}
        </FoldSection>
        <Card id="roster" title="Agents, keys and services" meta={reg ? `${all.length}` : undefined}>
          <IdentityRoster
            entries={entries}
            filter={filter}
            onFilter={setFilter}
            findingsOf={findingsOf}
            now={now}
            loading={loading}
            meSub={me?.sub ?? ""}
            onOpen={(key) => open(key)}
            onAssignOwner={(key) => open(key, true)}
            ownerStoreDown={ownerStoreDown}
            unread={noReg}
            notBuiltKinds={unbuiltKinds}
            groups={["agents", "machines"]}
          />
        </Card>
        {modals}
      </div>
    );

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <PageHeader
        title="People and agents"
        meta={people && (people.sso.configured ? <Tag tone="ok">Signed in through Identity-Aware Proxy</Tag> : <Tag tone="err">Sign-in is not set up on the service</Tag>)}
        action={
          <Button size="sm" variant="solid" tone="ink" href="/iam/data">
            Access data
          </Button>
        }
      >
        People and non-human identities that can act on this deployment.
      </PageHeader>
      {people && !people.sso.configured && <p className="max-w-[86ch] text-[12px] leading-[1.55] text-err">Set IAP_AUDIENCE on the service; until then every person is refused.</p>}

      <>
      {/* ── posture: each figure narrows the roster to what it counts ── */}
      <section className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line elev-1 sm:grid-cols-3 xl:grid-cols-6">
        {strip.map((k) => (
          <button key={k.label} type="button" onClick={k.go} className="focusable flex cursor-pointer flex-col justify-center gap-0.5 bg-surface px-4 py-3 text-left transition-colors hover:bg-raise/60">
            {quietDown && k.value === "—" ? (
              <span className="flex h-[22px] items-center text-[12px] text-faint">Not connected</span>
            ) : (
              <span className="tnum text-[22px] leading-none font-semibold tracking-[-0.02em] text-fg">{k.value}</span>
            )}
            <span className="text-[11.5px] text-dim">{k.label}</span>
            {k.sub && <span className="line-clamp-2 text-[10.5px] leading-[1.35] break-words text-faint" title={k.sub}>{k.sub}</span>}
          </button>
        ))}
      </section>

      {errorLines}
      {noticeBar}

      {/* ── findings ── */}
      <FoldSection
        id="findings"
        {...fold("findings")}
        title="Findings"
        caption="Each finding has the action that clears it."
        meta={reg ? <Tag tone={errs ? "err" : warns ? "warn" : "neutral"}>{findings.length}</Tag> : null}
      >
        {!reg && !regError && <p className="px-4 py-3 text-[12px] text-faint">Reading the register…</p>}
        {noReg && <p className="px-4 py-3 text-[12px] text-faint">Not read.</p>}
        {reg && findings.length === 0 && <p className="px-4 py-3 text-[12px] text-dim">No findings on this read.</p>}
        {findingGroups}
      </FoldSection>

      {/* ── the roster ── */}
      <Card id="roster" title="Roster" meta={reg || people ? `${entries.length} identities: ${persons.length} ${persons.length === 1 ? "person" : "people"}, ${all.length} not a person` : undefined}>
        <IdentityRoster
          entries={entries}
          findingsOf={findingsOf}
          now={now}
          loading={loading}
          filter={filter}
          onFilter={setFilter}
          meSub={me?.sub ?? ""}
          onOpen={(key) => open(key)}
          onAssignOwner={(key) => open(key, true)}
          ownerStoreDown={ownerStoreDown}
          unread={noReg || noPeople}
          notBuiltKinds={unbuiltKinds}
        />
        {ownerStoreDown && <p className="border-t border-line px-4 py-2 text-[11.5px] leading-[1.5] text-warn">Owners cannot be read or saved: their table is not reachable.</p>}
      </Card>

      {/* Who the proxy lets in: read from Google IAP itself, so it stands whether or not the control plane is connected. Below the
          roster (W3-access-ui-01, j9): the page's record list is its first drill-down; this card's Details explains a failed read. */}
      <IapAccess />

      {/* ── the shape of the estate; each segment narrows the roster ── */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.15fr)]">
        <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 elev-1">
          <span className="text-[11px] font-medium text-faint">What can act here</span>
          {reg ? (
            live.length ? (
              <Donut
                data={KINDS.filter((k) => live.some((i) => i.kind === k)).map((k) => ({ label: kindMeta(k).plural, value: live.filter((i) => i.kind === k).length, color: kindMeta(k).color }))}
                size={104}
                onPick={(label) => {
                  const k = KINDS.find((x) => kindMeta(x).plural === label);
                  if (k) show(label, { kinds: [k] });
                }}
              />
            ) : (
              <span className="text-[12px] text-faint">No identity is on the register.</span>
            )
          ) : (
            <span className="text-[12px] text-faint">{regError ? notRead("The identities on the register are drawn here by kind.") : "Reading…"}</span>
          )}
          <span className="mt-auto text-[10.5px] text-faint">Select a segment to list the identities behind it.</span>
        </section>
        <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 elev-1">
          <span className="text-[11px] font-medium text-faint">Who answers for it</span>
          {reg && live.length > 0 && (
            <StackedBar
              data={KINDS.filter((k) => live.some((i) => i.kind === k)).map((k) => ({ label: kindMeta(k).glyph, values: [live.filter((i) => i.kind === k && i.owner).length, live.filter((i) => i.kind === k && !i.owner).length] }))}
              keys={["owned", "no owner"]}
              colors={["var(--t-ok)", "var(--t-warn)"]}
              height={120}
              onPick={(label, seg) => {
                const k = KINDS.find((x) => kindMeta(x).glyph === label);
                if (k) show(`${kindMeta(k).plural}${seg === "no owner" ? " without an owner" : ""}`, { kinds: [k], flags: seg === "no owner" ? ["unowned"] : [] });
              }}
            />
          )}
          {!reg && <span className="text-[12px] text-faint">{regError ? notRead("Each kind is drawn here by how many of its identities have a named owner.") : "Reading…"}</span>}
          <span className="mt-auto text-[10.5px] text-faint">{KINDS.filter((k) => !unbuiltKinds.includes(k)).map((k) => `${kindMeta(k).glyph} ${kindMeta(k).plural.toLowerCase()}`).join(" · ")}</span>
        </section>
        <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4 elev-1">
          <span className="text-[11px] font-medium text-faint">How far it reaches</span>
          {reg && live.length > 0 && (
            <RankBar
              data={reachBy}
              onPick={(label) => {
                const risk = REACH.find((r) => r.label === label)?.risk;
                // "Risk not known" counts agents, attached agents and keys with no risk, not the tool servers and credentials that call nothing.
                show(label, risk ? { risks: [risk] } : { risks: ["none"], kinds: ["workflow", "attached_agent", "api_key"] });
              }}
            />
          )}
          {!reg && <span className="text-[12px] text-faint">{regError ? notRead("Identities are ranked here by the risk of what they may call.") : "Reading…"}</span>}
          <span className="mt-auto text-[10.5px] leading-[1.45] text-faint">
            Highest risk among what each identity may call{noReach > 0 ? ` · ${noReach} not ranked` : ""}
          </span>
        </section>
        <section className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4 elev-1">
          <span className="text-[11px] font-medium text-faint">Who may do what</span>
          {people ? (
            // A permission to a row and a role to a column: there are far fewer roles than permissions, so the grid fits a card at any width.
            <div className="af-scroll-x">
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="text-faint">
                    <th className="pr-2 pb-1 text-left font-medium">permission</th>
                    {roleList.map((r) => (
                      <th key={r.role} className="px-1 pb-1 text-center font-medium">
                        <button
                          type="button"
                          onClick={() => show(`People holding ${r.role}`, { groups: ["people"], roles: [r.role] })}
                          title={`List the people holding ${r.role}`}
                          className="focusable inline-flex cursor-pointer items-center rounded-sm font-mono text-[10.5px] font-normal whitespace-nowrap text-fg hover:underline max-sm:min-h-8"
                        >
                          {r.role}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {permList.map((p) => (
                    <tr key={p} className="cursor-pointer border-t border-line hover:bg-raise/50" onClick={() => show(`People who may ${p}`, { groups: ["people"], permissions: [p] })} title={`List the people who may ${p}`}>
                      <td className="py-1.5 pr-2 font-mono text-[10.5px] text-fg">{p}</td>
                      {roleList.map((r) => (
                        <td key={r.role} className="px-1 py-1.5 text-center">
                          <span className={`inline-block size-3 rounded-[3px] ${r.permissions.includes(p) ? "bg-ok" : "bg-sunken"}`} title={`${r.role} ${r.permissions.includes(p) ? "may" : "may not"} ${p}`} />
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr className="border-t border-line">
                    <td className="py-1.5 pr-2 text-faint">held</td>
                    {roleList.map((r) => (
                      <td key={r.role} className="px-1 py-1 text-center">
                        <button
                          type="button"
                          onClick={() => show(`People holding ${r.role}`, { groups: ["people"], roles: [r.role] })}
                          title={`List the people holding ${r.role}`}
                          className="focusable tnum inline-flex min-w-6 cursor-pointer items-center justify-center rounded-sm text-dim hover:underline max-sm:min-h-8"
                        >
                          {holders(r.role)}
                        </button>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <span className="text-[12px] text-faint">{peopleError ? notRead("Each role is listed here with the permissions it carries and how many people hold it.") : "Reading…"}</span>
          )}
          <span className="mt-auto text-[10.5px] text-faint">Roles are Saros&rsquo;s live roles; only Platform admin is locked.</span>
        </section>
      </div>

      {/* ── roles and permissions ── */}
      <FoldSection
        id="roles"
        {...fold("roles")}
        title="Roles and permissions"
        caption="Four seeded roles. Only Platform admin is locked; administrators may edit or delete the others under Access, Apps."
        meta={people ? <Tag>{roleList.length} roles</Tag> : null}
      >
        {!people && <p className="px-4 py-3 text-[12px] text-faint">{peopleError ? notRead("Roles are listed here with their permissions and holders, beside what each permission lets a person do.") : "Reading…"}</p>}
        {people && (
          <div className="grid gap-px bg-line lg:grid-cols-2">
            <div className="flex flex-col bg-surface">
              <span className="border-b border-line px-4 py-2 text-[11px] text-faint">Saros&rsquo;s roles as they stand, with what each holds</span>
              {roleList.map((r) => (
                <button key={r.role} type="button" onClick={() => show(`People holding ${r.role}`, { groups: ["people"], roles: [r.role] })} className="focusable flex cursor-pointer flex-wrap items-start gap-x-3 gap-y-1 border-b border-line px-4 py-2 text-left last:border-0 hover:bg-raise/40">
                  <span className="flex w-[140px] shrink-0 flex-col gap-0.5 pt-px">
                    <span className="text-[12px] text-fg">{r.label ?? r.role}</span>
                    <Mono className="text-[10.5px] text-faint">{r.role}{r.locked ? " · locked" : ""}</Mono>
                  </span>
                  <span className="flex min-w-0 grow basis-[180px] flex-wrap gap-1">
                    {(r.actions ?? r.permissions).map((p) => (
                      <Tag key={p}>{p}</Tag>
                    ))}
                  </span>
                  <span className="tnum text-[11px] text-dim">
                    {holders(r.role)} holder{holders(r.role) === 1 ? "" : "s"}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex flex-col bg-surface">
              <span className="border-b border-line px-4 py-2 text-[11px] text-faint">What each permission lets a person do here</span>
              {people.permissions.map((p) => (
                <span key={p.permission} className="flex items-start gap-3 border-b border-line px-4 py-2 last:border-0">
                  <Mono className="w-[120px] shrink-0 pt-px text-[11.5px] text-fg">{p.permission}</Mono>
                  <span className="min-w-0 grow text-[11.5px] leading-[1.5] text-dim">{p.means}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </FoldSection>

      {/* ── audit trail ── */}
      <FoldSection
        id="audit"
        {...fold("audit")}
        title="Audit trail"
        caption="The latest audit trail rows, newest first, with who acted."
        meta={people && !auditDown ? <Tag>{people.events.length} events</Tag> : null}
      >
        {!people && <p className="px-4 py-3 text-[12px] text-faint">{peopleError ? notRead("Sign-ins, sign-outs, denials and privileged actions are listed here, newest first.") : "Reading…"}</p>}
        {people && auditDown && (<p className="px-4 py-3 text-[12px] text-err">The audit trail could not be read: {auditError}.</p>)}
        {people && !auditDown && people.events.length === 0 && <p className="px-4 py-3 text-[12px] text-dim">No sign-in or action has been recorded yet.</p>}
        {people && !auditDown && people.events.length > 0 && (
          <div className="af-list af-list-tall">
            {people.events.map((e) => (
              <EventLine key={e.id} event={e} now={now} />
            ))}
          </div>
        )}
      </FoldSection>
      </>
      {modals}
    </div>
  );
}
