"use client";

import { useEffect, useState } from "react";
import { DrillModal } from "../drill";
import { Button, Chip, TextField } from "../kit/primitives";
import { PickOne, PickSome } from "../pick/pick";
import type { PickOption } from "../pick/logic";
import { Part, RadioCards } from "../pick/wizard";
import { bindClient, readAppByName, readApps, readMachines, readResourceScopes, sentenceOf, setResourceScopes, unbindClient, waitsOf, type App, type Machine } from "@/lib/api/access-ui";
import { listKeys } from "@/lib/api/l2";
import { getJson } from "@/lib/api/http";
import { REGISTER_PATH, registerOf } from "@/lib/api/onboarding";
import { useSession } from "@/lib/use-session";
import { appName } from "./people-logic";
import { scopeOptions, useScopes } from "./who-picker";
import { useApprovers } from "./use-approvers";
import { outcomeLine, sentLine } from "./people-logic";

/**
 * Two access chores the old Apps and Scopes pages held, on the pages they now belong to:
 *   Let a key ask about access: bind an API key or a service to an app, so it may ask the check doors about that app
 *     (the doors answer 403 "not_bound" until it is). From an app's record, or from a key's row.
 *   Its scopes: the scope values a record is tagged with, which decide which scoped access sees it. From a record, or from
 *     Roles and permissions > Scopes for any record.
 * Every pick comes from a live list; each change takes an optional ticket, and says whether it waits for a second admin.
 */

function Foot({ busy, label, onGo, onClose, off }: { busy: boolean; label: string; onGo: () => void; onClose: () => void; off?: boolean }) {
  return (
    <>
      <Button variant="secondary" h={32} disabled={busy} onClick={onClose}>
        Cancel
      </Button>
      <Button variant={off ? "disabled" : "primary"} h={32} disabled={busy || off} onClick={onGo}>
        {busy ? "Sending…" : label}
      </Button>
    </>
  );
}

function Ticket({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Part label="Ticket or reason (optional)">
      <TextField value={value} onChange={(e) => onChange(e.target.value)} h={34} aria-label="Ticket or reason" />
    </Part>
  );
}

/** The keys and services a binding may name: live API keys (by name) and the services that have called (by name). */
function useKeyOptions(): { options: PickOption[] | null; failed: string | null } {
  const [got, setGot] = useState<{ options: PickOption[] | null; failed: string | null }>({ options: null, failed: null });
  useEffect(() => {
    let live = true;
    void Promise.all([listKeys().then((k) => ({ ok: true as const, k }), (e: Error) => ({ ok: false as const, e })), readMachines()]).then(([k, m]) => {
      if (!live) return;
      if (!k.ok) return setGot({ options: null, failed: `The API keys could not be read: ${k.e.message}` });
      const keys = (k.k.keys ?? []).filter((x) => !x.revoked_at).map((x) => ({ key: `api_key:${x.id}`, title: x.name, sub: `API key, starts ${x.prefix}…` }));
      const services = m.state === "ok" ? m.data.filter((x) => x.kind === "service" && x.ref).map((x) => ({ key: `service:${x.ref}`, title: x.name, sub: "Service" })) : [];
      setGot({ options: [...keys, ...services], failed: null });
    });
    return () => {
      live = false;
    };
  }, []);
  return got;
}

/** Bind a key or service to an app. `app` fixed (from its record) or picked (from a key's row, where `key` is fixed). */
export function BindDialog({ app: fixedApp, keyRef, keyName, onClose, onDone }: { app?: App; /** `api_key:<id>` when opened from a key's row. */ keyRef?: string; keyName?: string; onClose: () => void; onDone: (text: string) => void }) {
  const keys = useKeyOptions();
  const [apps, setApps] = useState<App[] | null>(null);
  const [appName_, setApp] = useState(fixedApp?.name ?? "");
  const [who, setWho] = useState(keyRef ?? "");
  const [ticket, setTicket] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const approvers = useApprovers();
  useEffect(() => {
    if (fixedApp) return;
    let live = true;
    void readApps().then((r) => live && setApps(r.state === "ok" ? r.data.filter((a) => a.name !== "saros") : []));
    return () => {
      live = false;
    };
  }, [fixedApp]);
  const go = async () => {
    if (!appName_ || !who) return setProblem(!appName_ ? "Choose the app." : "Choose the key or service.");
    const [kind, ref] = [who.slice(0, who.indexOf(":")), who.slice(who.indexOf(":") + 1)];
    setBusy(true);
    const r = await bindClient(appName_, { kind: kind === "service" ? "service" : "api_key", ref }, ticket);
    setBusy(false);
    if (r.state !== "ok") return setProblem(sentenceOf(r));
    onDone(`${keyName ?? keys.options?.find((o) => o.key === who)?.title ?? "The key"} may ask about ${fixedApp ? appName(fixedApp.name, [fixedApp]) : appName(appName_, apps)}${waitsOf(r.data) ? ` once approved. ${sentLine(true, approvers)}` : "."}`);
  };
  return (
    <DrillModal
      title="Let a key ask about access"
      subtitle="It may then ask Saros's access checks about this app only."
      size="md"
      onClose={() => !busy && onClose()}
      foot={<Foot busy={busy} label="Save" onGo={() => void go()} onClose={onClose} />}
    >
      <div className="flex flex-col gap-4 px-[22px] py-4">
        {!fixedApp && (
          <Part label="App">
            <PickOne label="App" options={apps ? apps.map((a) => ({ key: a.name, title: appName(a.name, apps) })) : null} value={appName_} onChange={setApp} moreTitle="Choose an app" />
          </Part>
        )}
        {!keyRef && (
          <Part label="Key or service">
            <PickOne label="Key or service" options={keys.options} failed={keys.failed} value={who} onChange={setWho} empty="No API key or service yet." moreTitle="Choose a key or service" />
          </Part>
        )}
        <Ticket value={ticket} onChange={setTicket} />
        {problem && <p role="alert" className="m-0 text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}

/** The keys and services bound to an app, each with Stop (unbind); and the button that binds another. */
export function BoundKeys({ app, onChanged }: { app: App; onChanged: (text: string) => void }) {
  const { can } = useSession();
  const may = can("iam");
  const [clients, setClients] = useState<{ list: Machine[] | null; error: string }>({ list: null, error: "" });
  const [tick, setTick] = useState(0);
  const [binding, setBinding] = useState(false);
  const [stopping, setStopping] = useState<Machine | null>(null);
  useEffect(() => {
    let live = true;
    void readAppByName(app.name).then((r) => live && setClients(r.state === "ok" ? { list: r.data.clients ?? [], error: "" } : { list: null, error: sentenceOf(r) }));
    return () => {
      live = false;
    };
  }, [app.name, tick]);
  const done = (text: string) => {
    setBinding(false);
    setStopping(null);
    setTick((t) => t + 1);
    onChanged(text);
  };
  return (
    <section className="flex flex-col gap-2">
      <span className="flex flex-wrap items-center gap-2">
        <h3 className="m-0 grow text-[13px] font-semibold">Keys that may ask about access</h3>
        <Button variant={may ? "secondary" : "disabled"} h={30} disabled={!may} onClick={() => setBinding(true)}>
          Let a key ask about access
        </Button>
      </span>
      {clients.error && <p className="m-0 text-[12.5px] text-err">They could not be read: {clients.error}</p>}
      {!clients.list && !clients.error && <p className="m-0 text-[12.5px] text-faint">Reading…</p>}
      {clients.list && !clients.list.length && <p className="m-0 text-[12.5px] text-faint">None: its access checks answer only for keys bound here.</p>}
      {clients.list?.map((c) => (
        <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line px-3 py-2 text-[12.5px]">
          <span className="min-w-0 grow">{c.name}</span>
          <Chip>{c.kind === "api_key" ? "API key" : "Service"}</Chip>
          {may && (
            <Button variant="secondary" h={28} onClick={() => setStopping(c)}>
              Stop
            </Button>
          )}
        </div>
      ))}
      {binding && <BindDialog app={app} onClose={() => setBinding(false)} onDone={done} />}
      {stopping && <UnbindDialog app={app} client={stopping} onClose={() => setStopping(null)} onDone={done} />}
    </section>
  );
}

function UnbindDialog({ app, client, onClose, onDone }: { app: App; client: Machine; onClose: () => void; onDone: (text: string) => void }) {
  const [ticket, setTicket] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    setBusy(true);
    const r = await unbindClient(app.name, client.id, ticket);
    setBusy(false);
    if (r.state !== "ok") return setProblem(sentenceOf(r));
    onDone(`${client.name} may no longer ask about ${appName(app.name, [app])}.`);
  };
  return (
    <DrillModal title={`Stop ${client.name} asking about ${appName(app.name, [app])}?`} size="md" onClose={() => !busy && onClose()} foot={<Foot busy={busy} label="Stop" onGo={() => void go()} onClose={onClose} />}>
      <div className="flex flex-col gap-3 px-[22px] py-4">
        <p className="m-0 text-[12.5px] text-dim">Its next access check for this app is refused. You can let it ask again later.</p>
        <Ticket value={ticket} onChange={setTicket} />
        {problem && <p role="alert" className="m-0 text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}

/* ═══════════════════ a record's scopes ═══════════════════ */

/** The record kinds Saros tags with scopes, in words (contracts/03 `resource_scopes`). */
export const TAG_KINDS: { id: string; name: string; gloss: string }[] = [
  { id: "workload", name: "An app or agent", gloss: "Something on Apps and agents." },
  { id: "use_case", name: "A use case", gloss: "A registered use case." },
  { id: "app", name: "An app's sign-in", gloss: "An app in Roles and permissions." },
  { id: "knowledge_store", name: "A knowledge store", gloss: "Documents an app answers from." },
];

/** The records of a kind, read live: workloads from the register, use cases, apps; knowledge stores are named as typed. */
function useRecords(kind: string): { options: PickOption[] | null; failed: string | null } {
  const [got, setGot] = useState<{ options: PickOption[] | null; failed: string | null }>({ options: null, failed: null });
  useEffect(() => {
    let live = true;
    const put = (options: PickOption[] | null, failed: string | null = null) => live && setGot({ options, failed });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new kind starts unread
    setGot({ options: null, failed: null });
    if (kind === "workload")
      getJson(REGISTER_PATH).then((b) => put(registerOf(b).map((w) => ({ key: w.id, title: w.name, sub: w.kind === "agent" ? "Agent" : w.kind === "application" ? "Chatbot" : "Workload" }))), (e: Error) => put(null, e.message));
    else if (kind === "use_case")
      getJson<{ use_cases?: { id: string; name: string }[] }>("/api/use-cases").then((b) => put((b.use_cases ?? []).map((u) => ({ key: u.id, title: u.name }))), (e: Error) => put(null, e.message));
    else if (kind === "app") void readApps().then((r) => put(r.state === "ok" ? r.data.map((a) => ({ key: a.name, title: appName(a.name, r.data) })) : null, r.state === "ok" ? null : sentenceOf(r)));
    else put([]);
    return () => {
      live = false;
    };
  }, [kind]);
  return got;
}

/**
 * A record's scopes. With `kind` and `id` given (a record's own button) it opens on that record; without, it asks which
 * record first (Roles and permissions > Scopes > Tag a record).
 */
export function TagDialog({ kind: fixedKind, id: fixedId, name, onClose, onDone }: { kind?: string; id?: string; name?: string; onClose: () => void; onDone: (text: string) => void }) {
  const [kind, setKind] = useState(fixedKind ?? "workload");
  const [id, setId] = useState(fixedId ?? "");
  const records = useRecords(fixedId ? "" : kind);
  const { scopes, failed } = useScopes();
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [ticket, setTicket] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const approvers = useApprovers();
  useEffect(() => {
    if (!id) return;
    let live = true;
    void readResourceScopes(kind, id).then((r) => live && setChosen(r.state === "ok" ? r.data.map((v) => v.ref) : []));
    return () => {
      live = false;
    };
  }, [kind, id]);
  const go = async () => {
    if (!id) return setProblem("Choose the record.");
    setBusy(true);
    const r = await setResourceScopes(kind, id, chosen ?? [], ticket);
    setBusy(false);
    if (r.state !== "ok") return setProblem(sentenceOf(r));
    onDone(outcomeLine(`New scopes for ${name ?? records.options?.find((o) => o.key === id)?.title ?? id} sent.`, waitsOf(r.data), approvers));
  };
  return (
    <DrillModal
      title={name ? `Scopes of ${name}` : "Tag a record with scopes"}
      subtitle="Its scopes decide which access limited to scopes can see it; with none, only access that applies everywhere does."
      size="md"
      onClose={() => !busy && onClose()}
      foot={<Foot busy={busy} label="Save" onGo={() => void go()} onClose={onClose} off={!id || chosen === null} />}
    >
      <div className="flex flex-col gap-4 px-[22px] py-4">
        {!fixedId && (
          <>
            <RadioCards label="What to tag" value={kind} onPick={(k) => (setKind(k), setId(""), setChosen(null))} options={TAG_KINDS} />
            <Part label="Which one">
              {kind === "knowledge_store" ? (
                <TextField value={id} onChange={(e) => (setId(e.target.value.trim()), setChosen(null))} h={34} aria-label="Knowledge store" placeholder="Its name" />
              ) : (
                <PickOne label="Record" options={records.options} failed={records.failed} value={id} onChange={(k) => (setId(k), setChosen(null))} moreTitle="Choose the record" />
              )}
            </Part>
          </>
        )}
        {id && chosen !== null && (
          <Part label="Scopes">
            <PickSome label="Scopes" options={scopeOptions(scopes)} failed={failed} value={chosen} onChange={setChosen} empty="No scope values yet." moreTitle="Choose scopes" />
          </Part>
        )}
        {id && chosen === null && <p className="m-0 text-[12.5px] text-faint">Reading its scopes…</p>}
        <Ticket value={ticket} onChange={setTicket} />
        {problem && <p role="alert" className="m-0 text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}
