"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button, TextField } from "../kit/primitives";
import { PickOne, PickSome } from "../pick/pick";
import type { PickOption } from "../pick/logic";
import { Part, RadioCards, ReviewRows, WizardModal } from "../pick/wizard";
import { Guide } from "../access/app-wizard";
import { SELF_LINE, WhereAccess, WhoPick, useScopes, useWhoOptions, whereText } from "../access/who-picker";
import { OnboardingWizard } from "../onboarding/wizard";
import { STEP_LABEL, stepsOf } from "../onboarding/logic";
import { wizardKey } from "../onboarding/wizard-key";
import { useSession } from "@/lib/use-session";
import { useTwoPeople } from "@/lib/use-two-people";
import { readUsers, sentenceOf, setupApp, type AppSetupSent, type Scopes, type Where } from "@/lib/api/access-ui";
import { OLDER_OPTIONS, SIGNIN_STEPS, addressProblems, bundleKind, emptySignin, keyOf, lines, reviewLine, setupBody, shortName, signinProblems, stepsFor, type AccessPick, type SigninDraft, type What } from "./logic";

/**
 * Onboard: one wizard for everything Saros takes on. Step 1 asks what it is; only the steps that apply follow. A web app
 * that only signs people in through Saros goes through its name, sign-in addresses, actions and roles, and who gets
 * access, and is sent as ONE request (POST /api/authz/apps/setup) that a second admin approves whole. A chatbot, a
 * chatbot with documents, or an agent goes through the onboarding bundle, with every step pre-filled.
 */
export function OnboardWizard({ start, edit, onClose, onDone }: { start?: What; /** A waiting AI record to edit and resubmit. */ edit?: { id: string; kind: "agent" | "application" }; onClose: () => void; onDone: (text: string) => void }) {
  const [what, setWhat] = useState<What | "">(start ?? (edit ? (edit.kind === "agent" ? "agent" : "chatbot") : ""));
  const [going, setGoing] = useState<boolean>(Boolean(start) || Boolean(edit));
  const aiSteps = useMemo(() => (what && what !== "signin" ? stepsOf(bundleKind(what)).filter((s) => s !== "what").map((s) => STEP_LABEL[s]) : []), [what]);
  if (going && what === "signin") return <SigninWizard onBack={() => setGoing(false)} onClose={onClose} onDone={onDone} />;
  if (going && what && what !== "signin")
    return <OnboardingWizard key={`${what}:${wizardKey(edit?.id)}`} start={bundleKind(what)} edit={edit?.id} modal={{ what, onBack: () => setGoing(false), onClose, onDone }} />;
  return (
    <WizardModal
      title="Onboard"
      steps={stepsFor(what, aiSteps)}
      at={0}
      onClose={onClose}
      primary={{ label: "Next", onClick: () => what && setGoing(true), disabled: !what, title: what ? undefined : "Choose what it is first." }}
    >
      <Part label="What is it?">
        <RadioCards<What> label="What is it?" options={OLDER_OPTIONS} value={what} onPick={setWhat} />
      </Part>
    </WizardModal>
  );
}

/* ═══════════════════ the sign-in app ═══════════════════ */

const STEPS = [...SIGNIN_STEPS];

function SigninWizard({ onBack, onClose, onDone }: { onBack: () => void; onClose: () => void; onDone: (text: string) => void }) {
  const { session } = useSession();
  const [d, setD] = useState<SigninDraft>(() => emptySignin(""));
  const [at, setAt] = useState(1);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [sent, setSent] = useState<AppSetupSent | null>(null);
  // Someone picked on the access step and not yet put on the list: Next never leaves them behind unsaid.
  const [adding, setAdding] = useState<Adding | null>(NOBODY_YET);
  const { scopes } = useScopes();
  const waits = useTwoPeople("go_live");
  const set = (patch: Partial<SigninDraft>) => setD((x) => ({ ...x, ...patch }));
  const next = async () => {
    const p = [...signinProblems(at, d), ...(at === 4 && halfAdded(adding) ? [halfAdded(adding)] : [])];
    setProblems(p);
    if (p.length) return;
    if (at < STEPS.length - 1) return setAt(at + 1);
    setBusy(true);
    const r = await setupApp(setupBody(d), reason || d.ticket);
    setBusy(false);
    if (r.state !== "ok") return setProblems([sentenceOf(r)]);
    setSent(r.data);
  };
  if (sent)
    return (
      <Guide
        name={d.label.trim()}
        sent={sent}
        line={sent.requestId ? "Sent for approval: the app and its sign-in, together." : "The app and its sign-in are set up."}
        onClose={() => onDone(`${d.label.trim()} was ${sent.requestId ? "sent for approval" : "added"}.`)}
      />
    );
  return (
    <WizardModal
      title="Onboard a web app"
      steps={STEPS}
      at={at}
      busy={busy}
      problems={problems}
      onClose={onClose}
      onBack={() => {
        setProblems([]);
        if (at <= 1) onBack();
        else setAt(at - 1);
      }}
      primary={{ label: at === STEPS.length - 1 ? "Add the app" : "Next", onClick: () => void next() }}
    >
      {at === 1 && <NameStep d={d} set={set} me={session?.name || session?.email || ""} />}
      {at === 2 && <AddressStep d={d} set={set} shown={problems} />}
      {at === 3 && <ActionsStep d={d} set={set} />}
      {at === 4 && <AccessStep d={d} set={set} adding={adding} setAdding={setAdding} />}
      {at === 5 && (
        <>
          <ReviewRows
            rows={[
              ["App", `${d.label.trim()} (short name ${shortName(d.label)})`],
              ["Owner", d.owner.trim()],
              ["Keeps a secret", d.client === "secret" ? "Yes: it has a server" : "No: it runs in the browser or on a phone"],
              ["Signs people in at", lines(d.redirects).join(", ")],
              ...(d.backchannel.trim() ? [["Sign-out notices to", d.backchannel.trim()] as [string, string]] : []),
              ["People may", d.actions.filter((a) => a.name.trim()).map((a) => a.means.trim() || a.name).join(", ")],
              ["Roles", d.roles.filter((r) => r.name.trim()).map((r) => r.label.trim() || r.name).join(", ")],
              ["Access", d.access.length ? d.access.map((a) => `${a.label}: ${d.roles.find((r) => r.name === a.role)?.label || a.role}, ${whereText(a.where, scopes)}`).join("; ") : "Nobody yet"],
            ]}
          />
          {!d.access.length && (
            <Part label="Ticket or reason (optional)">
              <TextField value={reason} onChange={(e) => setReason(e.target.value)} h={34} aria-label="Ticket or reason" />
            </Part>
          )}
          <p className="text-[12.5px] leading-[1.5] text-dim">{reviewLine(d, waits)}</p>
        </>
      )}
    </WizardModal>
  );
}

export type SigninStepProps = { d: SigninDraft; set: (p: Partial<SigninDraft>) => void };

function NameStep({ d, set, me }: SigninStepProps & { me: string }) {
  const [people, setPeople] = useState<PickOption[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void readUsers().then((r) => {
      if (!live) return;
      if (r.state === "ok") setPeople(r.data.map((u) => ({ key: u.name || u.email || u.id, title: u.name || u.email || "Unnamed person", sub: u.email ?? undefined, also: u.email ?? undefined })));
      else setFailed(sentenceOf(r));
    });
    return () => {
      live = false;
    };
  }, []);
  // The owner starts as whoever is onboarding it.
  useEffect(() => {
    if (!d.owner && me) set({ owner: me });
  }, [d.owner, me, set]);
  return (
    <>
      <Part label="Name" hint="What people see, for example Case Desk.">
        <TextField value={d.label} onChange={(e) => set({ label: e.target.value })} h={34} aria-label="Name" autoFocus />
      </Part>
      <Part label="Owner" hint="Who people ask for access; Saros shows it to anyone it turns away.">
        {failed ? (
          <TextField value={d.owner} onChange={(e) => set({ owner: e.target.value })} h={34} aria-label="Owner" />
        ) : (
          <PickOne label="Owner" options={people} value={d.owner} onChange={(k) => set({ owner: k })} moreTitle="Choose the owner" />
        )}
      </Part>
      <ClientStep d={d} set={set} />
    </>
  );
}

export function ClientStep({ d, set }: SigninStepProps) {
  return (
    <Part label="How the app keeps its credentials">
      <RadioCards<"secret" | "public">
        label="How the app keeps its credentials"
        value={d.client}
        onPick={(v) => set({ client: v })}
        options={[
          { id: "secret", name: "It has a server", gloss: "A web app with a backend: Saros gives it a secret, shown once." },
          { id: "public", name: "Browser or phone only", gloss: "No server to keep a secret: it signs in with a one-time code check." },
        ]}
      />
    </Part>
  );
}

export function AddressStep({ d, set, shown }: SigninStepProps & { /** What the wizard's own problem box already says: not said twice. */ shown: string[] }) {
  // Said as soon as something is typed, before anything is sent.
  const said = (d.redirects.trim() || d.logouts.trim() || d.backchannel.trim() || d.home.trim() ? addressProblems(d) : []).filter((p) => !shown.includes(p));
  return (
    <>
      <Part label="Where people come back after signing in" hint="One address per line, exactly as the app sends it. https (plain http only for localhost).">
        <textarea value={d.redirects} onChange={(e) => set({ redirects: e.target.value })} rows={2} aria-label="Sign-in return addresses" className="ar-input" style={{ height: "auto", padding: "8px 12px", fontSize: 13, fontFamily: "var(--ar-mono)" }} />
      </Part>
      <Part label="Where people go after signing out (optional)">
        <textarea value={d.logouts} onChange={(e) => set({ logouts: e.target.value })} rows={2} aria-label="Sign-out return addresses" className="ar-input" style={{ height: "auto", padding: "8px 12px", fontSize: 13, fontFamily: "var(--ar-mono)" }} />
      </Part>
      <Part label="Sign-out notices (recommended)" hint="Saros tells the app here when someone is signed out or loses access. https only.">
        <TextField value={d.backchannel} onChange={(e) => set({ backchannel: e.target.value })} h={34} aria-label="Sign-out notice address" style={{ fontFamily: "var(--ar-mono)" }} />
      </Part>
      <Part label="App home page (optional)" hint="Where Saros sends people who were turned away and then given access. https only.">
        <TextField value={d.home} onChange={(e) => set({ home: e.target.value })} h={34} aria-label="App home page" style={{ fontFamily: "var(--ar-mono)" }} />
      </Part>
      {said.length > 0 && (
        <ul role="status" className="m-0 list-disc pl-5 text-[12.5px] leading-[1.5] text-warn">
          {said.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ActionsStep({ d, set }: SigninStepProps) {
  const names = d.actions.map((a) => a.name.trim()).filter(Boolean);
  const actionOptions: PickOption[] = d.actions.filter((a) => a.name.trim()).map((a) => ({ key: a.name.trim(), title: a.means.trim() || a.name }));
  const setAction = (i: number, patch: Partial<SigninDraft["actions"][number]>) => set({ actions: d.actions.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  const setRole = (i: number, patch: Partial<SigninDraft["roles"][number]>) => set({ roles: d.roles.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <>
      <Part label="What people do in the app" hint="Start from these examples and change them; the short name is what the app's code checks.">
        <div className="flex flex-col gap-2">
          {d.actions.map((a, i) => (
            <div key={i} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_180px_auto]">
              <TextField value={a.means} onChange={(e) => setAction(i, { means: e.target.value, ...(a.name === keyOf(a.means) || !a.name ? { name: keyOf(e.target.value) } : {}) })} h={32} aria-label={`Action ${i + 1}`} />
              <TextField value={a.name} onChange={(e) => setAction(i, { name: e.target.value })} h={32} aria-label={`Action ${i + 1} short name`} style={{ fontFamily: "var(--ar-mono)" }} />
              <Button variant="secondary" h={30} disabled={d.actions.length === 1} onClick={() => set({ actions: d.actions.filter((_, j) => j !== i), roles: d.roles.map((r) => ({ ...r, actions: r.actions.filter((x) => x !== a.name) })) })}>
                Remove
              </Button>
            </div>
          ))}
          <span>
            <Button variant="secondary" h={30} onClick={() => set({ actions: [...d.actions, { name: "", means: "" }] })}>
              Add an action
            </Button>
          </span>
        </div>
      </Part>
      <Part label="Roles" hint="Each role is a set of the actions above.">
        <div className="flex flex-col gap-3">
          {d.roles.map((r, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-lg border border-line p-3">
              <div className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_180px_auto]">
                <TextField value={r.label} onChange={(e) => setRole(i, { label: e.target.value, ...(r.name === keyOf(r.label).replace(/[.:]/g, "_") || !r.name ? { name: keyOf(e.target.value).replace(/[.:]/g, "_") } : {}) })} h={32} aria-label={`Role ${i + 1}`} />
                <TextField value={r.name} onChange={(e) => setRole(i, { name: e.target.value })} h={32} aria-label={`Role ${i + 1} short name`} style={{ fontFamily: "var(--ar-mono)" }} />
                <Button variant="secondary" h={30} disabled={d.roles.length === 1} onClick={() => set({ roles: d.roles.filter((_, j) => j !== i), access: d.access.filter((x) => x.role !== r.name) })}>
                  Remove
                </Button>
              </div>
              <PickSome label={`What ${r.label || "this role"} may do`} options={actionOptions} value={r.actions.filter((x) => names.includes(x))} onChange={(v) => setRole(i, { actions: v })} empty="Add an action above first." />
            </div>
          ))}
          <span>
            <Button variant="secondary" h={30} onClick={() => set({ roles: [...d.roles, { name: "", label: "", actions: [] }] })}>
              Add a role
            </Button>
          </span>
        </div>
      </Part>
    </>
  );
}

export type Adding = { principal: string; role: string; where: Where | null };
export const NOBODY_YET: Adding = { principal: "", role: "", where: null };

/** What is still missing before the person being added can go on the list, or "" when nothing was picked or nothing is missing. */
export function missingToAdd(a: Adding | null): string {
  if (!a || (!a.principal && !a.role && a.where === null)) return "";
  const missing = [a.principal ? "" : "who it is", a.role ? "" : "a role", a.where === null || (a.where !== "everywhere" && !a.where.length) ? "where it applies" : ""].filter(Boolean);
  return missing.length ? `Still to choose: ${missing.join(", ")}.` : "";
}

/** Why Next waits while someone is picked and not on the list, or "". */
export function halfAdded(a: Adding | null): string {
  if (!a || (!a.principal && !a.role && a.where === null)) return "";
  return `Someone is not on the list yet. ${missingToAdd(a) || "Press Add to the list."} Or clear it.`;
}

type AccessProps = SigninStepProps & { adding: Adding | null; setAdding: (a: Adding | null) => void };

function AccessStep(p: AccessProps) {
  const who = useWhoOptions();
  const { scopes, failed } = useScopes();
  return (
    <AccessForm
      {...p}
      scopes={scopes}
      failed={failed}
      labelOf={(key) => who.options?.find((o) => o.key === key)?.title ?? "Someone"}
      hint={who.groups ? undefined : "Directory groups are given access only by an admin signed in with Entra directly."}
      pick={(value, onPick) => <WhoPick who={who} value={value} onChange={onPick} />}
      ticket
      foot={SELF_LINE}
    />
  );
}

/** Who may use the app, with which role and where, over the people and places the caller read. */
export function AccessForm({ d, set, adding, setAdding, scopes, failed, labelOf, hint, pick: whoPick, ticket = false, foot }: AccessProps & { scopes: Scopes | null; failed: string | null; labelOf: (key: string) => string; hint?: string; pick: (value: string, onPick: (key: string) => void) => ReactNode; ticket?: boolean; foot?: string }) {
  const roles: PickOption[] = d.roles.filter((r) => r.name.trim()).map((r) => ({ key: r.name.trim(), title: r.label.trim() || r.name }));
  // Clearing starts the pickers afresh: "Only in some places" is the picker's own state.
  const [round, setRound] = useState(0);
  const add = () => {
    if (!adding?.principal || !adding.role || adding.where === null || missingToAdd(adding)) return;
    const pick: AccessPick = { principal: adding.principal, label: labelOf(adding.principal), role: adding.role, where: adding.where };
    set({ access: [...d.access.filter((a) => a.principal !== pick.principal || a.role !== pick.role), pick] });
    setAdding(null);
  };
  return (
    <>
      <p className="text-[12.5px] text-dim">Optional: who may use the app once it is approved. You can also give access later from Users and access.</p>
      {d.access.map((a, i) => (
        <div key={`${a.principal}:${a.role}`} className="flex flex-wrap items-center gap-3 rounded-lg border border-line px-3 py-2">
          <span className="min-w-0 grow text-[13px]">
            {a.label}: {d.roles.find((r) => r.name === a.role)?.label || a.role}
            <span className="text-faint"> · {whereText(a.where, scopes)}</span>
          </span>
          <Button variant="secondary" h={28} onClick={() => set({ access: d.access.filter((_, j) => j !== i) })}>
            Remove
          </Button>
        </div>
      ))}
      {adding ? (
        <div className="flex flex-col gap-3 rounded-lg border border-line p-3">
          <Part label="Who" hint={hint}>
            {whoPick(adding.principal, (k) => setAdding({ ...adding, principal: k }))}
          </Part>
          <Part label="Role">
            <PickOne label="Role" options={roles} value={adding.role} onChange={(k) => setAdding({ ...adding, role: k })} />
          </Part>
          <Part label="Where it applies">
            <WhereAccess key={round} scopes={scopes} failed={failed} value={adding.where} onChange={(v) => setAdding({ ...adding, where: v })} />
          </Part>
          <span className="flex flex-wrap items-center justify-end gap-2">
            {missingToAdd(adding) && <span className="mr-auto text-[12px] text-dim">{missingToAdd(adding)}</span>}
            {(d.access.length > 0 || halfAdded(adding)) && (
              <Button variant="secondary" h={30} onClick={() => (setRound(round + 1), setAdding(d.access.length ? null : NOBODY_YET))}>
                {d.access.length ? "Cancel" : "Clear"}
              </Button>
            )}
            <Button variant="secondary" h={30} disabled={!halfAdded(adding) || Boolean(missingToAdd(adding))} onClick={add}>
              Add to the list
            </Button>
          </span>
        </div>
      ) : (
        <span>
          <Button variant="secondary" h={30} onClick={() => setAdding(NOBODY_YET)}>
            Add someone
          </Button>
        </span>
      )}
      {ticket && d.access.length > 0 && (
        <Part label="Ticket (optional)">
          <TextField value={d.ticket} onChange={(e) => set({ ticket: e.target.value })} h={34} aria-label="Ticket" />
        </Part>
      )}
      {foot && <p className="text-[11.5px] text-faint">{foot}</p>}
    </>
  );
}
