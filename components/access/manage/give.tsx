"use client";

import { useEffect, useMemo, useState } from "react";
import { Callout, Segmented } from "../../kit/primitives";
import { KeyValue } from "../../kit/meta";
import { RadioCards } from "../../pick/wizard";
import { createGrant, readGrants, readMachines, readUsers, sentenceOf, type App, type Scopes, type Where } from "@/lib/api/access-ui";
import { getJson } from "@/lib/api/http";
import { useSession } from "@/lib/use-session";
import { ONLY_ADMIN_LINE, SAROS_APP, appName, groupsOffered, roleLine, sentLine, whereOf, words } from "../people-logic";
import { COMBINE_LINE, SELF_LINE, scopeOptions, useScopes, whereText } from "../who-picker";
import { useApprovers } from "../use-approvers";
import { MachineLimit, PersonLimit } from "../apps/machine-limit";
import { RoleDetails } from "../role-details";
import { Choose, EffectBlock, HINT, Labelled, TaskDialog, Text, Ticket, mayGo, useEffectOf, type Option } from "./parts";
import { GIVE_STEPS, giveBody, giveChange, giveSteps, machineKind, newDraft, openApps, stepProblems, type Draft, type HolderKind } from "./logic";

/**
 * Give access: who (a person, a group or a machine, never mixed), which role in which app, where, until when and under which
 * ticket; then who gains by it, from the decision code itself, before it is sent to a second admin.
 */

export const GROUPS_OFF = "Groups need an admin signed in with Entra directly: here Saros cannot tell which groups you are in yourself.";

type Read = { options: Option[] | null; failed: string | null };

/** The holders of one kind as options, read live; the asker is shown and cannot be chosen. */
export function useHolderOptions(kind: HolderKind): Read {
  const { session } = useSession();
  const [got, setGot] = useState<{ kind: HolderKind } & Read>({ kind, options: null, failed: null });
  const me = session?.userId ?? "";
  useEffect(() => {
    let live = true;
    const put = (options: Option[] | null, failed: string | null = null) => live && setGot({ kind, options: options && [...options].sort((a, b) => a.title.localeCompare(b.title)), failed });
    if (kind === "user")
      void readUsers({ state: "active" }).then((r) => put(r.state === "ok" ? r.data.map((u) => ({ key: `user:${u.id}`, title: u.name, sub: u.invite ? `${u.email} · not signed in yet` : (u.email ?? undefined), ...(u.id === me ? { off: SELF_LINE } : {}) })) : null, r.state === "ok" ? null : `The people could not be read: ${sentenceOf(r)}`));
    else if (kind === "group")
      void readGrants({ state: "all" }).then((r) => {
        if (r.state !== "ok") return put(null, `The groups could not be read: ${sentenceOf(r)}`);
        const seen = new Map<string, string>();
        for (const g of r.data) if (g.principal.kind === "group" && (!seen.has(g.principal.id) || g.principal.label !== g.principal.id)) seen.set(g.principal.id, g.principal.label);
        put([...seen].map(([id, label]) => ({ key: `group:${id}`, title: label === id ? "Unnamed group" : label, sub: id })));
      });
    else
      void Promise.all([readMachines(), getJson<{ keys?: { id: string; name: string; revoked_at?: string | null }[] }>("/api/keys").catch(() => null)]).then(([r, k]) => {
        if (r.state !== "ok") return put(null, `The machines could not be read: ${sentenceOf(r)}`);
        const known = new Set(r.data.filter((m) => m.kind === "api_key").map((m) => m.ref));
        const unused = (k?.keys ?? []).filter((x) => !x.revoked_at && !known.has(x.id)).map((x) => ({ key: `key:${x.id}`, title: x.name, sub: "API key · not used yet" }));
        put([...r.data.map((m) => ({ key: `machine:${m.id}`, title: m.name, sub: machineKind(m.kind) })), ...unused]);
      });
    return () => { live = false; };
  }, [kind, me]);
  return got.kind === kind ? got : { options: null, failed: null };
}

/** Everywhere (picked, never assumed), or the places it applies; how several places combine is said under them. */
export function WherePick({ scopes, failed, value, onChange, everywhere = true }: { scopes: Scopes | null; failed: string | null; value: Where | null; onChange: (w: Where | null) => void; everywhere?: boolean }) {
  const [mode, setMode] = useState<"" | "all" | "some">(!everywhere ? "some" : value === null ? "" : value === "everywhere" ? "all" : "some");
  const options = useMemo(() => scopeOptions(scopes), [scopes]);
  const picked = value === null || value === "everywhere" ? [] : value;
  return (
    <>
      {everywhere && (
        <RadioCards<"all" | "some"> label="Where it applies" value={mode} onPick={(m) => (setMode(m), onChange(m === "all" ? "everywhere" : null))}
          options={[{ id: "all", name: "Everywhere", gloss: "No limit: every place, now and later." }, { id: "some", name: "Only in some places", gloss: "There, and everything beneath." }]} />
      )}
      {mode === "some" && (
        <Labelled label="Places" hint={COMBINE_LINE}>
          <Choose label="Places" noun="places" many options={options} failed={failed} picked={picked} onPick={(k) => onChange(k.length ? k : null)} empty="No places yet: add them under Scopes." />
          {picked.length > 0 && <p style={{ ...HINT, color: "var(--ar-text)" }} data-where="">Applies to {whereText(picked, scopes)}</p>}
        </Labelled>
      )}
    </>
  );
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TO: { value: HolderKind; label: string }[] = [{ value: "user", label: "A person" }, { value: "group", label: "A group" }, { value: "machine", label: "A machine" }];

export function GiveAccess({ apps, start, onClose, onDone }: { apps: App[] | null; start?: { kind: HolderKind; who: string; label: string; app?: string }; onClose: () => void; onDone: (text: string) => void }) {
  const { session } = useSession();
  const [d, setD] = useState<Draft>(() => (start ? newDraft(start.kind, start.who, start.label, start.app) : newDraft()));
  const [at, setAt] = useState(start?.who ? 1 : 0);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [now] = useState(() => Date.now());
  const who = useHolderOptions(d.kind);
  const { scopes, failed } = useScopes();
  const approvers = useApprovers(d.who.startsWith("user:") ? d.who.slice(5) : null);
  /** A group not seen here before: its object id in Entra, and the name to show for it. */
  const [fresh, setFresh] = useState("");
  const steps = giveSteps(d);
  const step = GIVE_STEPS.indexOf(steps[at] as (typeof GIVE_STEPS)[number]);
  const last = at === steps.length - 1;
  const effect = useEffectOf(last ? giveChange(d) : null);
  const atOnce = effect.read?.state === "ok" && effect.read.data.atOnce === true;
  const set = (p: Partial<Draft>) => (setProblems([]), setD((x) => ({ ...x, ...p })));
  const app = apps?.find((a) => a.name === d.app);
  const role = app?.roles?.find((r) => r.name === d.role);
  const groupsOff = d.kind === "group" && !groupsOffered(session?.via);
  const next = async () => {
    const p = groupsOff && at === 0 ? [GROUPS_OFF] : at === 0 && d.kind === "group" && fresh && !GUID.test(fresh.trim()) ? ["The group's object id is the 36-character id in Entra."] : stepProblems(step, d, now);
    setProblems(p);
    if (p.length) return;
    if (!last) return setAt(at + 1);
    const body = giveBody(d);
    if (!body || d.where === null) return;
    setBusy(true);
    const r = await createGrant({ principal: body.principal as never, app: d.app, role: d.role, where: d.where, granted_via: d.ticket.trim(), reason: d.ticket.trim(), expires_at: body.expires_at as string | undefined, review_due_at: body.review_due_at as string | undefined });
    setBusy(false);
    if (r.state !== "ok") return setProblems([sentenceOf(r)]);
    onDone(`${d.label}: ${role?.label || words(d.role)} in ${appName(d.app, apps)}. ${sentLine("pending" in r.data || r.data.state === "pending", approvers)}`);
  };
  return (
    <TaskDialog title="Give access" steps={steps} at={at} busy={busy} problems={problems} onClose={onClose} onBack={() => (setProblems([]), setAt(at - 1))} go={last ? (atOnce ? "Give access" : "Send for approval") : "Next"} off={last && !mayGo(effect)} onGo={() => void next()}>
      {step === 0 && (
        <>
          <Segmented label="Who is it for" value={d.kind} onChange={(k) => set({ kind: k, who: "", label: "", where: whereOf(d.app, k === "machine") })} options={TO} size="filter" style={{ alignSelf: "flex-start" }} />
          {groupsOff ? <Callout>{GROUPS_OFF}</Callout> : (
            <Labelled label={TO.find((t) => t.value === d.kind)?.label.replace(/^A /, "") ?? "Who"}>
              <Choose label="Who" noun={d.kind === "user" ? "people" : d.kind === "group" ? "groups" : "machines"} options={who.options} failed={who.failed} picked={d.who ? [d.who] : []} onPick={([k]) => (setFresh(""), set({ who: k, label: who.options?.find((o) => o.key === k)?.title ?? "" }))}
                empty={d.kind === "user" ? "Nobody yet: add people first." : d.kind === "group" ? "No group holds access yet: name one below." : "No machine yet: make an API key first."} />
            </Labelled>
          )}
          {d.kind === "group" && !groupsOff && (
            <>
              <Text label="Or another group: its object id in Entra" mono value={fresh} onChange={(v) => (setFresh(v), set({ who: v.trim() ? `group:${v.trim().toLowerCase()}` : "", label: v.trim() ? d.label : "" }))} />
              {fresh.trim() && <Text label="Its name, as people know it" value={d.label} onChange={(v) => set({ label: v })} />}
            </>
          )}
        </>
      )}
      {step === 1 && (
        <>
          <Labelled label="App">
            <Choose label="App" noun="apps" options={apps ? openApps(apps).map((a) => ({ key: a.name, title: appName(a.name, apps), sub: a.name === SAROS_APP ? "This console" : undefined })) : null} picked={d.app ? [d.app] : []} onPick={([k]) => set({ app: k, role: "", where: whereOf(k, d.kind === "machine") })} />
          </Labelled>
          {app && (
            <Labelled label="Role">
              <Choose label="Role" noun="roles" options={(app.roles ?? []).filter((r) => !r.retired).map((r) => ({ key: r.name, title: r.label || words(r.name), sub: roleLine(app, r) }))} picked={d.role ? [d.role] : []} onPick={([k]) => set({ role: k })} empty="This app has no roles yet." />
              <RoleDetails app={app} />
            </Labelled>
          )}
          {d.kind === "machine" ? <MachineLimit app={app} role={role} /> : <PersonLimit app={app} role={role} />}
        </>
      )}
      {step === 2 && <WherePick scopes={scopes} failed={failed} value={d.where} onChange={(w) => set({ where: w })} />}
      {step === 3 && (
        <>
          <Text label="Ends (optional)" hint="Blank means it lasts until someone removes it." type="date" value={d.ends} onChange={(v) => set({ ends: v })} />
          <Text label="Review by (optional)" hint="When someone checks it is still needed." type="date" value={d.review} onChange={(v) => set({ review: v })} />
          <Ticket access value={d.ticket} onChange={(v) => set({ ticket: v })} />
        </>
      )}
      {last && (
        <>
          <KeyValue layout="rows" items={[
            { label: "Who", value: d.label }, { label: "Role", value: `${role?.label || words(d.role)} in ${appName(d.app, apps)}` }, { label: "Where", value: whereText(d.where, scopes) },
            { label: "Ends", value: d.ends || "When someone removes it" }, ...(d.review ? [{ label: "Review by", value: d.review }] : []), ...(d.ticket.trim() ? [{ label: "Ticket", value: d.ticket.trim() }] : []),
          ]} />
          {d.kind === "machine" ? <MachineLimit app={app} role={role} /> : <PersonLimit app={app} role={role} />}
          <EffectBlock of={effect} />
          <p style={HINT}>{atOnce ? ONLY_ADMIN_LINE : approvers === null ? "A second admin approves it before it applies." : approvers.length ? `A second admin approves it before it applies: ${approvers.join(", ")}.` : "A second admin approves it before it applies, and nobody else can yet."}</p>
        </>
      )}
    </TaskDialog>
  );
}
