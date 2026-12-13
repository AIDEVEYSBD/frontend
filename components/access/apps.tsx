"use client";

import { useState } from "react";
import { Button, Mono, Tag, useGate } from "../ui";
import { Checkbox, Field, Input } from "../forms";
import { Pick } from "../select";
import { ReasonField, useReason } from "./editor/reason";
import { ConfirmModal, DrillModal } from "../drill";
import { APP_NAME, bindClient, changeRole, createAction, createApp, createRole, readAppByName, readApps, unavailableText, unbindClient, type App, type Machine, type Read, type Role } from "@/lib/api/access-ui";
import { AccessPage, Answered, Notice, Problem, useRead, writeOutcome } from "./parts";

/**
 * Apps and roles: each app Saros authorizes (Saros itself, SAST, Pentest, future ones), its actions, and its roles
 * as sets of those actions. The matrix shows which role carries which action; a role's name opens it in a modal
 * where its actions are changed (built-in roles cannot be). The app's clients are the keys and services bound to it
 * for the external authorization doors. Every addition is a modal.
 */

type Dialog = { kind: "app" } | { kind: "role"; app: App } | { kind: "action"; app: App } | { kind: "edit"; app: App; role: Role } | { kind: "bind"; app: App } | { kind: "unbind"; app: App; client: Machine };

export function AppsView() {
  const { read, reload } = useRead(() => readApps());
  const [picked, setPicked] = useState("");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [tick, setTick] = useState(0);
  const done = (text: string) => {
    setNotice({ tone: "ok", text });
    setDialog(null);
    setTick((t) => t + 1);
    reload();
  };

  return (
    <AccessPage
      title="Apps and roles"
      line="Each app's actions, and its roles as sets of those actions."
      actions={
        <Button size="sm" variant="solid" tone="ink" permission="iam" disabled={read?.state !== "ok"} title={read?.state === "unavailable" ? unavailableText(read) : undefined} onClick={() => setDialog({ kind: "app" })}>
          Add app
        </Button>
      }
    >
      <Notice notice={notice} onDismiss={() => setNotice(null)} />
      <Answered read={read} what="The apps could not be read">
        {(apps) => {
          if (!apps.length) return <p className="text-[12px] text-dim">No app is registered.</p>;
          const app = apps.find((a) => a.name === picked) ?? apps[0];
          return (
            <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
              <nav className="flex flex-col self-start overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-label="Apps">
                {apps.map((a) => (
                  <button
                    key={a.name}
                    type="button"
                    onClick={() => setPicked(a.name)}
                    aria-current={a.name === app.name ? "true" : undefined}
                    className={`focusable flex cursor-pointer items-center gap-2 border-b border-line px-4 py-2 text-left last:border-0 ${a.name === app.name ? "bg-raise" : "hover:bg-raise/50"}`}
                  >
                    <span className="min-w-0 grow truncate text-[12.5px] text-fg">{a.label ?? a.name}</span>
                    {a.builtIn && <Tag>built in</Tag>}
                  </button>
                ))}
              </nav>
              <div className="flex min-w-0 flex-col gap-4">
                <AppMatrix app={app} onDialog={setDialog} />
                <Clients key={`${app.name}:${tick}`} app={app} onDialog={setDialog} />
              </div>
            </div>
          );
        }}
      </Answered>
      {dialog?.kind === "app" && <AppDialog onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === "role" && <RoleDialog app={dialog.app} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === "action" && <ActionDialog app={dialog.app} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === "edit" && <RoleActionsDialog app={dialog.app} role={dialog.role} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === "bind" && <BindDialog app={dialog.app} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === "unbind" && <UnbindDialog app={dialog.app} client={dialog.client} onClose={() => setDialog(null)} onDone={done} />}
    </AccessPage>
  );
}

function AppMatrix({ app, onDialog }: { app: App; onDialog: (d: Dialog) => void }) {
  const { actions, roles } = app;
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/40 px-4 py-2">
        <span className="text-[13px] font-semibold text-fg">{app.label ?? app.name}</span>
        <Mono className="text-[11px] text-faint">{app.name}</Mono>
        {app.workloadId && <span className="text-[11px] text-faint">workload {app.workloadId}</span>}
        <span className="grow" />
        <Button
          size="sm"
          variant="solid"
          tone="neutral"
          permission="iam"
          disabled={app.name === "saros"}
          title={app.name === "saros" ? "Saros's own actions are fixed." : undefined}
          onClick={() => onDialog({ kind: "action", app })}
        >
          Add action
        </Button>
        <Button size="sm" variant="solid" tone="neutral" permission="iam" onClick={() => onDialog({ kind: "role", app })}>
          Add role
        </Button>
      </div>
      {actions === null || roles === null ? (
        <p className="px-4 py-3 text-[12px] text-faint">The apps answer does not list this app&rsquo;s {actions === null ? "actions" : "roles"}.</p>
      ) : !actions.length ? (
        <p className="px-4 py-3 text-[12px] text-dim">This app has no actions yet.</p>
      ) : (
        <div className="af-scroll-x">
          <table className="w-full border-collapse text-[11.5px]">
            <thead>
              <tr className="border-b border-line text-faint">
                <th className="px-4 py-2 text-left font-medium">action</th>
                {roles.map((r) => (
                  <th key={r.name} className="px-2 py-2 text-center font-medium">
                    <button type="button" className="focusable cursor-pointer font-mono text-[11px] text-fg hover:underline" title={r.builtIn ? `${r.name} is built in` : `Change the actions of ${r.name}`} onClick={() => onDialog({ kind: "edit", app, role: r })}>
                      {r.label ?? r.name}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {actions.map((a) => (
                <tr key={a.name} className="border-b border-line last:border-0">
                  <td className="px-4 py-1.5">
                    <span className="flex flex-col">
                      <Mono className="text-[11.5px] text-fg">{a.name}</Mono>
                      {a.means && <span className="text-[10.5px] text-faint">{a.means}</span>}
                    </span>
                  </td>
                  {roles.map((r) => {
                    const has = r.actions.includes(a.name);
                    return (
                      <td key={r.name} className="px-2 py-1.5 text-center">
                        <span className={`inline-block size-3 rounded-[3px] ${has ? "bg-ok" : "bg-sunken"}`} title={`${r.name} ${has ? "may" : "may not"} ${a.name}`} />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {!roles.length && <p className="border-t border-line px-4 py-2 text-[12px] text-dim">This app has no roles yet.</p>}
        </div>
      )}
    </section>
  );
}

/** The keys and services bound to the app for the external doors, from the app's own read. */
function Clients({ app, onDialog }: { app: App; onDialog: (d: Dialog) => void }) {
  const { read } = useRead(() => readAppByName(app.name), [app.name]);
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/40 px-4 py-2">
        <span className="text-[12.5px] font-semibold text-fg">Clients</span>
        <span className="text-[11px] text-faint">keys and services that may ask about this app</span>
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" permission="iam" onClick={() => onDialog({ kind: "bind", app })}>
          Bind client
        </Button>
      </div>
      <div className={read?.state === "ok" ? "" : "p-3"}>
        <Answered read={read} what="The app's clients could not be read" compact>
          {(d) =>
            d.clients === null ? (
              <p className="px-4 py-3 text-[12px] text-faint">The answer does not list clients.</p>
            ) : !d.clients.length ? (
              <p className="px-4 py-3 text-[12px] text-dim">No client is bound.</p>
            ) : (
              d.clients.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 last:border-0">
                  <span className="text-[12.5px] text-fg">{c.name}</span>
                  <Tag>{c.kind}</Tag>
                  {c.ref && <Mono className="text-[11px] text-faint">{c.ref}</Mono>}
                  <span className="grow" />
                  <Button size="sm" variant="solid" tone="err" permission="iam" onClick={() => onDialog({ kind: "unbind", app, client: c })}>
                    Unbind
                  </Button>
                </div>
              ))
            )
          }
        </Answered>
      </div>
    </section>
  );
}

/* ═══════════════════ dialogs ═══════════════════ */

function useSend(onDone: (text: string) => void) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const { reason, used } = useReason();
  const send = async (fn: () => Promise<Read<unknown>>, ok: string) => {
    setBusy(true);
    setProblem("");
    const out = writeOutcome(await fn(), ok);
    if (out.tone === "ok") used();
    setBusy(false);
    if (out.tone === "ok") onDone(out.text);
    else setProblem(out.text);
  };
  return { busy, problem, send, reason };
}

function Footer({ busy, onClose, onGo, go, disabled }: { busy: boolean; onClose: () => void; onGo: () => void; go: string; disabled?: boolean }) {
  return (
    <>
    <ReasonField />
    <span className="flex flex-wrap justify-end gap-2">
      <Button size="sm" variant="solid" tone="err" disabled={busy} onClick={onClose}>
        Cancel
      </Button>
      <Button size="sm" variant="solid" tone="ink" permission="iam" loading={busy} disabled={disabled} onClick={onGo}>
        {go}
      </Button>
    </span>
    </>
  );
}

const opt = (s: string) => (s.trim() ? s.trim() : undefined);

function AppDialog({ onClose, onDone }: { onClose: () => void; onDone: (text: string) => void }) {
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [workload, setWorkload] = useState("");
  const { busy, problem, send, reason } = useSend(onDone);
  const bad = name !== "" && !APP_NAME.test(name);
  return (
    <DrillModal title="Add app" size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" hint="Lower case, digits and dashes." error={bad ? "Starts with a letter; 2 to 63 of a-z, 0-9 and -." : undefined}>
            <Input value={name} onChange={setName} placeholder="code-review" mono />
          </Field>
          <Field label="Label">
            <Input value={label} onChange={setLabel} placeholder="Code review" />
          </Field>
        </div>
        <Field label="Workload id" hint="The governed workload this app is, if any.">
          <Input value={workload} onChange={setWorkload} mono />
        </Field>
        {problem && <Problem message={problem} />}
        <Footer busy={busy} onClose={onClose} go="Add app" disabled={!name || bad} onGo={() => send(() => createApp({ name, label: opt(label), workload_id: opt(workload) }, reason), `Added ${name}.`)} />
      </div>
    </DrillModal>
  );
}

function ActionDialog({ app, onClose, onDone }: { app: App; onClose: () => void; onDone: (text: string) => void }) {
  const [name, setName] = useState("");
  const [means, setMeans] = useState("");
  const { busy, problem, send, reason } = useSend(onDone);
  return (
    <DrillModal title={`Add an action to ${app.label ?? app.name}`} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <Field label="Name">
          <Input value={name} onChange={setName} placeholder="run_scan" mono />
        </Field>
        <Field label="What it lets a person do">
          <Input value={means} onChange={setMeans} />
        </Field>
        {problem && <Problem message={problem} />}
        <Footer busy={busy} onClose={onClose} go="Add action" disabled={!name.trim()} onGo={() => send(() => createAction(app.name, { name: name.trim(), means: opt(means) }, reason), `Added ${name.trim()} to ${app.name}.`)} />
      </div>
    </DrillModal>
  );
}

/** A role's action boxes. Built-in roles are locked; without `iam` every box is read-only, with the reason (QJ-F12, W3-access-ui-17). */
function ActionChecks({ app, chosen, setChosen, locked }: { app: App; chosen: string[]; setChosen: (v: string[]) => void; locked?: boolean }) {
  const gate = useGate("iam");
  if (!app.actions?.length) return <span className="text-[12px] text-dim">This app has no actions yet.</span>;
  return (
    <div className="flex flex-col gap-2">
      <div className="grid gap-2 sm:grid-cols-2">
        {app.actions.map((a) => (
          <Checkbox key={a.name} label={a.name} disabled={locked || gate.off} checked={chosen.includes(a.name)} onChange={(on) => setChosen(on ? [...chosen, a.name] : chosen.filter((x) => x !== a.name))} />
        ))}
      </div>
      {!locked && gate.off && (
        <span className="text-[11.5px] text-faint" data-read-only>
          {gate.why}
        </span>
      )}
    </div>
  );
}

function RoleDialog({ app, onClose, onDone }: { app: App; onClose: () => void; onDone: (text: string) => void }) {
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const { busy, problem, send, reason } = useSend(onDone);
  return (
    <DrillModal title={`Add a role to ${app.label ?? app.name}`} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input value={name} onChange={setName} placeholder="analyst" mono />
          </Field>
          <Field label="Label">
            <Input value={label} onChange={setLabel} placeholder="Analyst" />
          </Field>
        </div>
        <Field label="Actions">
          <ActionChecks app={app} chosen={chosen} setChosen={setChosen} />
        </Field>
        {problem && <Problem message={problem} />}
        <Footer busy={busy} onClose={onClose} go="Add role" disabled={!name.trim()} onGo={() => send(() => createRole(app.name, { name: name.trim(), label: opt(label), actions: chosen }, reason), `Added ${name.trim()} to ${app.name}.`)} />
      </div>
    </DrillModal>
  );
}

export function RoleActionsDialog({ app, role, onClose, onDone }: { app: App; role: Role; onClose: () => void; onDone: (text: string) => void }) {
  const [chosen, setChosen] = useState<string[]>(role.actions);
  const { busy, problem, send, reason } = useSend(onDone);
  // Without `iam` the role is read like a built-in one: the boxes say why they are off, and no Save or reason is offered.
  const gate = useGate("iam");
  return (
    <DrillModal title={`${role.label ?? role.name} on ${app.label ?? app.name}`} subtitle={role.builtIn ? "Built in: its actions are fixed." : undefined} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <ActionChecks app={app} chosen={chosen} setChosen={setChosen} locked={role.builtIn} />
        {problem && <Problem message={problem} />}
        {role.builtIn || gate.off ? (
          <span className="flex justify-end">
            <Button size="sm" variant="solid" tone="err" onClick={onClose}>
              Close
            </Button>
          </span>
        ) : (
          <Footer busy={busy} onClose={onClose} go="Save actions" onGo={() => send(() => changeRole(app.name, role.name, { actions: chosen }, reason), `${role.name} now carries ${chosen.length} action${chosen.length === 1 ? "" : "s"}.`)} />
        )}
      </div>
    </DrillModal>
  );
}

function BindDialog({ app, onClose, onDone }: { app: App; onClose: () => void; onDone: (text: string) => void }) {
  const [kind, setKind] = useState<"api_key" | "service">("api_key");
  const [ref, setRef] = useState("");
  const { busy, problem, send, reason } = useSend(onDone);
  return (
    <DrillModal title={`Bind a client to ${app.label ?? app.name}`} subtitle="It may then ask the external doors about this app only." size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <div className="grid gap-3 sm:grid-cols-[150px_1fr]">
          <Field label="Kind">
            <Pick
              size="md"
              value={kind}
              onChange={setKind}
              options={[
                { value: "api_key", label: "API key" },
                { value: "service", label: "Service" },
              ]}
            />
          </Field>
          <Field label={kind === "api_key" ? "Key id" : "Service id"}>
            <Input value={ref} onChange={setRef} mono />
          </Field>
        </div>
        {problem && <Problem message={problem} />}
        <Footer busy={busy} onClose={onClose} go="Bind" disabled={!ref.trim()} onGo={() => send(() => bindClient(app.name, { kind, ref: ref.trim() }, reason), `Bound ${ref.trim()} to ${app.name}.`)} />
      </div>
    </DrillModal>
  );
}

function UnbindDialog({ app, client, onClose, onDone }: { app: App; client: Machine; onClose: () => void; onDone: (text: string) => void }) {
  const { busy, problem, send, reason } = useSend(onDone);
  return (
    <ConfirmModal title={`Unbind ${client.name} from ${app.label ?? app.name}?`} go="Unbind now" loading={busy} permission="iam" onClose={onClose} onGo={() => send(() => unbindClient(app.name, client.id, reason), `Unbound ${client.name} from ${app.name}.`)}>
      <p className="text-[12.5px] text-dim">Its checks against this app are refused from then on.</p>
      <ReasonField />
      {problem && <Problem message={problem} />}
    </ConfirmModal>
  );
}
