"use client";

import { useState } from "react";
import { changeApp, createApp, sentenceOf, type Read } from "@/lib/api/access-ui";
import { endApp, linkApp, type ListedApp, type Registered } from "@/lib/api/access-apps";
import { RadioCard } from "../../kit/formParts";
import { Callout } from "../../kit/primitives";
import { BODY, Choose, DangerDialog, EffectBlock, Labelled, TaskDialog, Text, Ticket, mayGo, useEffectOf } from "../manage/parts";
import { sentLine } from "../people-logic";
import { useApprovers } from "../use-approvers";
import { APP_NAME_RULE, codeName, sameNamed } from "./logic";

/** The dialogs that change an app. Each sends its change for a second administrator and says what waits. */

/** A refusal because something still names it: the service's 409 with what is left. */
export const stillUsed = (r: Read<unknown> | null): boolean => r?.state === "error" && r.status === 409 && Boolean((r.body as { references?: unknown } | undefined)?.references);

/** The name belongs to a retired app: when it was retired ("" when only its agent was), or null for any other answer. */
export const nameRetired = (r: Read<unknown> | null): string | null => {
  const body = r?.state === "error" && r.status === 409 ? (r.body as { code?: unknown; retired_at?: unknown } | undefined) : undefined;
  return body?.code === "name_retired" ? (typeof body.retired_at === "string" ? body.retired_at : "") : null;
};

/** Sends one change and hands back the line that says it waits, or shows why it was refused. */
export function useSend(onDone: (text: string) => void) {
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const approvers = useApprovers();
  const send = async (what: string, go: () => Promise<Read<unknown>>, refused?: (r: Read<unknown>) => boolean) => {
    setBusy(true);
    setProblems([]);
    try {
      const r = await go();
      if (r.state === "ok") onDone(`${what} ${sentLine(true, approvers)}`);
      else if (!refused?.(r)) setProblems([sentenceOf(r)]);
    } catch (e) {
      setProblems([(e as Error)?.message || "The change could not be sent. Try again."]);
    } finally {
      setBusy(false);
    }
  };
  return { busy, problems, setProblems, send };
}

const SEND = "Send for approval";

type What = "registered" | "other";

export function AddAppDialog({ start, without, onClose, onDone }: { start: Registered | null; without: Registered[]; onClose: () => void; onDone: (text: string) => void }) {
  const [at, setAt] = useState(start ? 1 : 0);
  const [what, setWhat] = useState<What | null>(start ? "registered" : null);
  const [picked, setPicked] = useState(start?.id ?? "");
  const [label, setLabel] = useState(start?.name ?? "");
  const [typed, setTyped] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const { busy, problems, setProblems, send } = useSend(onDone);
  // The name a retired app still has, and what was chosen for it.
  const [taken, setTaken] = useState<{ name: string; at: string } | null>(null);
  const [again, setAgain] = useState<"same" | "new" | null>(null);
  const agent = what === "registered" ? (without.find((w) => w.id === picked) ?? null) : null;
  const name = typed ?? (agent && APP_NAME_RULE.test(agent.id) ? agent.id : codeName(label));
  const held = taken?.name === name ? taken : null;
  const twin = what === "other" ? sameNamed([label, name], without) : null;
  const next = () => {
    if (at === 0) {
      const p = !what ? ["Say what the app is."] : what === "registered" && !agent ? ["Choose the agent or application."] : [];
      setProblems(p);
      if (p.length) return;
      if (agent && !label) setLabel(agent.name);
      return setAt(1);
    }
    const p = [...(label.trim() ? [] : ["Give the app a name."]), ...(APP_NAME_RULE.test(name) ? [] : ["The name in code is 2 to 63 small letters, digits or dashes, and starts with a letter."])];
    if (held && !again) p.push("Say which app gets the name.");
    setProblems(p);
    if (p.length) return;
    if (held && again === "same") return void send(`Bringing back ${name} was sent.`, () => changeApp(name, { retired: false }, reason));
    void send(
      `${label.trim()} was sent.`,
      () => createApp({ name, label: label.trim(), ...(agent ? { workload_id: agent.id } : {}), ...(held ? { take_name: true } : {}) }, reason),
      (r) => {
        const at = nameRetired(r);
        if (at === null) return false;
        setTaken({ name, at });
        setAgain(at ? null : "new");
        return true;
      },
    );
  };
  return (
    <TaskDialog title="Add an app" sub="You add its roles and people once it is approved." steps={["What it is", "Name"]} at={at} go={at === 0 ? "Next" : SEND} onGo={next} onBack={() => (setProblems([]), setAt(0))} onClose={onClose} busy={busy} problems={problems}>
      {at === 0 && (
        <>
          <WhatCards value={what} onPick={(v) => (setWhat(v), setProblems([]))} />
          {what === "registered" && (
            <Labelled label="Agent or application" hint="Only those with no access set up yet are listed.">
              <Choose label="Agent or application" noun="agents and applications" picked={picked ? [picked] : []} onPick={(k) => (setPicked(k[0]), setLabel(without.find((w) => w.id === k[0])?.name ?? ""), setTyped(null))} options={without.map((w) => ({ key: w.id, title: w.name, sub: w.kind }))} empty="Every registered agent and application is set up already." />
            </Labelled>
          )}
        </>
      )}
      {at === 1 && (
        <>
          {agent && <p style={BODY}>{agent.kind}: {agent.name}</p>}
          <Text label="Name" hint="What people see." value={label} onChange={setLabel} autoFocus />
          <Text label="Name in code" hint="The app's own code uses this name. It cannot be changed later." value={name} onChange={setTyped} mono />
          {twin && <Callout>{twin.name} is already registered. If this is the same app, go back and choose it, so it stays one app.</Callout>}
          {held && <NameAgain name={name} back={Boolean(held.at)} value={again} onPick={(v) => (setAgain(v), setProblems([]))} />}
          <Ticket value={reason} onChange={setReason} />
        </>
      )}
    </TaskDialog>
  );
}

/** A retired app has the name: which one gets it. `back`: the retired one can come back. */
export function NameAgain({ name, back, value, onPick }: { name: string; back: boolean; value: "same" | "new" | null; onPick: (v: "same" | "new") => void }) {
  const cards: { id: "same" | "new"; label: string; gloss: string }[] = [
    ...(back ? [{ id: "same" as const, label: "Bring the retired one back", gloss: "Its people, roles and history return. It needs a new sign-in secret." }] : []),
    { id: "new", label: "Give the name to this new one", gloss: "It starts empty. The retired one keeps its records under a name that says it is retired." },
  ];
  const keys = (e: React.KeyboardEvent<HTMLElement>) => {
    const step = ["ArrowRight", "ArrowDown"].includes(e.key) ? 1 : ["ArrowLeft", "ArrowUp"].includes(e.key) ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const to = (all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length;
    all[to].focus();
    onPick(cards[to].id);
  };
  return (
    <Labelled label={`A retired app is named ${name}`}>
      <div role="radiogroup" aria-label={`Which app is named ${name}`} onKeyDown={keys} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {cards.map((c) => (
          <RadioCard key={c.id} on={value === c.id} label={c.label} gloss={c.gloss} onPick={() => onPick(c.id)} />
        ))}
      </div>
    </Labelled>
  );
}

function WhatCards({ value, onPick }: { value: What | null; onPick: (v: What) => void }) {
  const cards: { id: What; label: string; gloss: string }[] = [
    { id: "registered", label: "A registered agent or application", gloss: "It is under Apps and agents already. Access, team and key stay on one app." },
    { id: "other", label: "Another app people sign in to", gloss: "It runs elsewhere and is not registered in Saros." },
  ];
  const keys = (e: React.KeyboardEvent<HTMLElement>) => {
    const step = ["ArrowRight", "ArrowDown"].includes(e.key) ? 1 : ["ArrowLeft", "ArrowUp"].includes(e.key) ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const to = (all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length;
    all[to].focus();
    onPick(cards[to].id);
  };
  return (
    <Labelled label="What it is">
      <div role="radiogroup" aria-label="What it is" onKeyDown={keys} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(220px, 100%), 1fr))", gap: 10 }}>
        {cards.map((c) => (
          <RadioCard key={c.id} on={value === c.id} label={c.label} gloss={c.gloss} onPick={() => onPick(c.id)} />
        ))}
      </div>
    </Labelled>
  );
}

export function RenameAppDialog({ app, onClose, onDone }: { app: ListedApp; onClose: () => void; onDone: (text: string) => void }) {
  const [label, setLabel] = useState(app.label);
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  const same = !label.trim() || label.trim() === app.label;
  return (
    <TaskDialog title={`Rename ${app.label}`} sub="Only the name people see changes. The name in code stays." go={SEND} off={same} onGo={() => void send("The new name was sent.", () => changeApp(app.name, { label: label.trim() }, reason))} onClose={onClose} busy={busy} problems={problems} width={480}>
      <Text label="Name" value={label} onChange={setLabel} autoFocus />
      <Ticket value={reason} onChange={setReason} />
    </TaskDialog>
  );
}

const NONE = "none:";

/** Say which registered agent or application an app is, or that it is none. */
export function LinkAppDialog({ app, without, onClose, onDone }: { app: ListedApp; without: Registered[]; onClose: () => void; onDone: (text: string) => void }) {
  const now = app.belongsTo && app.belongsTo !== "hidden" ? app.belongsTo : null;
  const [picked, setPicked] = useState(now?.id ?? app.maybe?.id ?? NONE);
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  const to = picked === NONE ? null : picked;
  const changed = to !== (now?.id ?? null);
  const effect = useEffectOf(changed ? { change: "change_app", app: app.name, body: { workload_id: to } } : null);
  const list = [...(now ? [now] : []), ...without];
  return (
    <TaskDialog title={`What ${app.label} is`} sub="Choose the registered agent or application it belongs to." go={SEND} off={!changed || !mayGo(effect)} onGo={() => void send("The change was sent.", () => linkApp(app.name, to, reason))} onClose={onClose} busy={busy} problems={problems}>
      <Labelled label="Agent or application">
        <Choose label="Agent or application" noun="agents and applications" picked={[picked]} onPick={(k) => setPicked(k[0])} options={[{ key: NONE, title: "None", sub: "It is not registered in Saros." }, ...list.map((w) => ({ key: w.id, title: w.name, sub: w.kind }))]} />
      </Labelled>
      {changed && (
        <>
          <Callout>{to ? "The app's team is then the team of what you choose, and its own key may ask Saros who has access here." : "Its key can then no longer ask Saros who has access here, and its team is kept apart from the agent's."}</Callout>
          <EffectBlock of={effect} />
        </>
      )}
      <Ticket value={reason} onChange={setReason} />
    </TaskDialog>
  );
}

/** Retire an app, or delete one that has nothing in it yet. */
export function EndAppDialog({ app, onClose, onDone }: { app: ListedApp; onClose: () => void; onDone: (text: string) => void }) {
  const held = app.holders ? app.holders.people + app.holders.groups + app.holders.machines : null;
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  const effect = useEffectOf({ change: "remove_app", app: app.name, retire: true });
  return (
    <DangerDialog title={`Retire ${app.label}?`} go={SEND} off={!mayGo(effect)} onGo={() => void send(`Retiring ${app.label} was sent.`, () => endApp(app.name, true, reason))} onClose={onClose} busy={busy} problems={problems}>
      <ul style={{ ...BODY, margin: 0, paddingLeft: 18, listStyle: "disc", display: "flex", flexDirection: "column", gap: 4 }}>
        <li>Nobody can sign in to it through Saros.</li>
        <li>Nobody new can be given access to it.</li>
        {held !== 0 && <li>Access already given stays on record. If the app still asks Saros with its own key, those people are still let in: remove their access first to stop that.</li>}
        <li>You can bring it back later.</li>
      </ul>
      <EffectBlock of={effect} />
      <Ticket value={reason} onChange={setReason} />
    </DangerDialog>
  );
}

export function DeleteAppDialog({ app, onClose, onDone }: { app: ListedApp; onClose: () => void; onDone: (text: string) => void }) {
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  const effect = useEffectOf({ change: "remove_app", app: app.name, retire: false });
  return (
    <DangerDialog title={`Delete ${app.label}?`} go={SEND} off={!mayGo(effect)} onGo={() => void send(`Deleting ${app.label} was sent.`, () => endApp(app.name, false, reason))} onClose={onClose} busy={busy} problems={problems}>
      {stillUsed(effect.read) ? (
        <Callout>Something still belongs to {app.label}, such as a sign-in set-up or a key. Retire it instead.</Callout>
      ) : (
        <>
          <p style={BODY}>It cannot be brought back. It has no roles, and nobody has access to it. A registered agent or application it belongs to stays registered.</p>
          <EffectBlock of={effect} />
        </>
      )}
      <Ticket value={reason} onChange={setReason} />
    </DangerDialog>
  );
}

export function BringBackDialog({ app, onClose, onDone }: { app: ListedApp; onClose: () => void; onDone: (text: string) => void }) {
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  const effect = useEffectOf({ change: "change_app", app: app.name, body: { retired: false } });
  return (
    <TaskDialog title={`Bring back ${app.label}`} sub="People who still have access can sign in once it has a new secret. The old one never works again." go={SEND} off={!mayGo(effect)} onGo={() => void send(`Bringing back ${app.label} was sent.`, () => changeApp(app.name, { retired: false }, reason))} onClose={onClose} busy={busy} problems={problems} width={520}>
      <EffectBlock of={effect} />
      <Ticket value={reason} onChange={setReason} />
    </TaskDialog>
  );
}
