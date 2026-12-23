"use client";

import { useState } from "react";
import { TextField } from "../kit/primitives";
import { PickOne } from "../pick/pick";
import type { PickOption } from "../pick/logic";
import { Part, ReviewRows, WizardModal } from "../pick/wizard";
import { createGrant, grantBody, sentenceOf, type App, type Where } from "@/lib/api/access-ui";
import { endOfDay } from "./logic";
import { SAROS_APP, appName, mayText, roleLine, giveLine, sentLine, whereOf, words } from "./people-logic";
import { WhereAccess, WhoPick, useScopes, whereText, useWhoOptions } from "./who-picker";
import { useApprovers } from "./use-approvers";
import { useEffectOf } from "./manage/parts";
import { PersonLimit } from "./apps/machine-limit";
import { RoleDetails } from "./role-details";

/**
 * Give access: who, then the app and role (each role says what it may do), then where it applies (Everywhere, or scope
 * values), then until when and under which ticket, then a review. It goes to a second admin, and the answer says so with
 * the names of the people who can approve it now, read live.
 */

export interface GiveDraft {
  who: string;
  app: string;
  role: string;
  /** Null until it is said: there is no default. */
  where: Where | null;
  ends: string;
  review: string;
  ticket: string;
}

export const emptyGive = (who = "", app = ""): GiveDraft => ({ who, app, role: "", where: whereOf(app), ends: "", review: "", ticket: "" });

/** What stops a step, in plain words. */
export function giveProblems(step: number, d: GiveDraft, now: number): string[] {
  if (step === 0 && !d.who) return ["Choose who gets access."];
  if (step === 1) return [...(!d.app ? ["Choose the app."] : []), ...(!d.role ? ["Choose the role."] : [])];
  if (step === 2 && d.where === null) return ["Choose Everywhere, or pick where it applies."];
  if (step === 3) {
    const out: string[] = [];
    const day = (v: string) => (v ? Date.parse(endOfDay(v) ?? v) : null);
    const ends = day(d.ends);
    const review = day(d.review);
    if (ends !== null && (Number.isNaN(ends) || ends <= now)) out.push("The end date must be in the future.");
    if (review !== null && (Number.isNaN(review) || review <= now)) out.push("The review date must be in the future.");
    if (d.ticket.trim().length > 120) out.push("The ticket is 120 characters at most.");
    return out;
  }
  return [];
}

const STEPS = ["Who", "App and role", "Where", "Until when", "Review"];

export function GiveAccessWizard({ apps, who: start, app: startApp, onClose, onDone, onNewPerson }: { apps: App[] | null; who?: string; app?: string; onClose: () => void; onDone: (text: string) => void; onNewPerson?: () => void }) {
  const [d, setD] = useState<GiveDraft>(() => emptyGive(start ?? "", startApp ?? ""));
  const [at, setAt] = useState(start ? 1 : 0);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [now] = useState(() => Date.now());
  const who = useWhoOptions();
  const { scopes, failed } = useScopes();
  const approvers = useApprovers();
  const set = (p: Partial<GiveDraft>) => setD((x) => ({ ...x, ...p }));
  const app = apps?.find((a) => a.name === d.app);
  const appOptions: PickOption[] | null = apps ? apps.map((a) => ({ key: a.name, title: appName(a.name, apps), sub: a.name === SAROS_APP ? "The console itself" : undefined })) : null;
  const roleOptions: PickOption[] | null = app ? (app.roles ?? []).map((r) => ({ key: r.name, title: r.label || words(r.name), sub: roleLine(app, r) })) : null;
  const whoTitle = who.options?.find((o) => o.key === d.who)?.title ?? "";
  const where = whereText(d.where, scopes);
  // A Saros role applies everywhere, so the step that asks where is left out.
  const steps = whereOf(d.app) ? STEPS.filter((s) => s !== "Where") : STEPS;
  const step = STEPS.indexOf(steps[at]);
  const [kind, id] = [d.who.slice(0, d.who.indexOf(":")), d.who.slice(d.who.indexOf(":") + 1)];
  const last = at === steps.length - 1;
  const asked = d.where === null ? null : {
    principal: kind === "group" ? { group: id, label: whoTitle } : { user: id },
    app: d.app,
    role: d.role,
    where: d.where,
    granted_via: d.ticket.trim(),
    reason: d.ticket.trim(),
    ...(d.ends ? { expires_at: endOfDay(d.ends) ?? d.ends } : {}),
    ...(d.review ? { review_due_at: endOfDay(d.review) ?? d.review } : {}),
  };
  const effect = useEffectOf(last && asked ? { change: "give_access", body: grantBody(asked) } : null);
  const known = effect.read?.state === "ok" ? effect.read.data : null;
  const next = async () => {
    const p = giveProblems(step, d, now);
    setProblems(p);
    if (p.length) return;
    if (at < steps.length - 1) return setAt(at + 1);
    if (!asked) return;
    setBusy(true);
    const r = await createGrant(asked);
    setBusy(false);
    if (r.state !== "ok") return setProblems([sentenceOf(r)]);
    const pending = "pending" in r.data || r.data.state === "pending";
    onDone(`${whoTitle}: ${appName(d.app, apps)}, ${roleOptions?.find((o) => o.key === d.role)?.title ?? d.role}. ${sentLine(pending, approvers)}`);
  };
  return (
    <WizardModal title="Give access" steps={steps} at={at} busy={busy} problems={problems} onClose={onClose} onBack={() => (setProblems([]), setAt(at - 1))} primary={{ label: !last ? "Next" : known?.atOnce ? "Give access" : "Send for approval", onClick: () => void next() }}>
      {step === 0 && (
        <Part label="Who gets access" hint={who.groups ? undefined : "People appear here after they first sign in."}>
          <WhoPick who={who} value={d.who} onChange={(k) => set({ who: k })} newLabel={onNewPerson ? "New person…" : undefined} onNew={onNewPerson} />
        </Part>
      )}
      {step === 1 && (
        <>
          <Part label="App">
            <PickOne label="App" options={appOptions} value={d.app} onChange={(k) => set({ app: k, role: "", where: whereOf(k) })} moreTitle="Choose an app" />
          </Part>
          {d.app && (
            <Part label="Role">
              <PickOne label="Role" options={roleOptions} value={d.role} onChange={(k) => set({ role: k })} empty="This app has no roles yet." moreTitle="Choose a role" />
              {app && <RoleDetails app={app} />}
            </Part>
          )}
          <PersonLimit app={app} role={app?.roles?.find((r) => r.name === d.role)} />
        </>
      )}
      {step === 2 && (
        <Part label="Where it applies">
          <WhereAccess scopes={scopes} failed={failed} value={d.where} onChange={(v) => set({ where: v })} />
        </Part>
      )}
      {step === 3 && (
        <>
          <Part label="Ends (optional)" hint="Blank: it lasts until someone removes it.">
            <TextField type="date" value={d.ends} onChange={(e) => set({ ends: e.target.value })} h={34} aria-label="Ends" />
          </Part>
          <Part label="Review by (optional)" hint="When someone checks it is still needed.">
            <TextField type="date" value={d.review} onChange={(e) => set({ review: e.target.value })} h={34} aria-label="Review by" />
          </Part>
          <Part label="Ticket (optional)" hint="The request that asked for this access.">
            <TextField value={d.ticket} onChange={(e) => set({ ticket: e.target.value })} h={34} aria-label="Ticket" />
          </Part>
        </>
      )}
      {step === 4 && (
        <>
          <ReviewRows
            rows={[
              ["Who", whoTitle],
              ["App", appName(d.app, apps)],
              ["Role", roleOptions?.find((o) => o.key === d.role)?.title ?? d.role],
              ["May", app ? mayText(app, app.roles?.find((r) => r.name === d.role) ?? { actions: [] }) : ""],
              ["Applies to", where],
              ["Ends", d.ends || "When someone removes it"],
              ...(d.review ? [["Review by", d.review] as [string, string]] : []),
              ...(d.ticket.trim() ? [["Ticket", d.ticket.trim()] as [string, string]] : []),
            ]}
          />
          <p className="text-[12.5px] leading-[1.5] text-dim">
            {giveLine(known, approvers)}
          </p>
        </>
      )}
    </WizardModal>
  );
}
