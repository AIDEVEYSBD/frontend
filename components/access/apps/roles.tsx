"use client";

import { useState } from "react";
import { changeAction, createAction, createRole, patchRole, readGrants, type Action, type App, type Read, type Role, type RoleSource } from "@/lib/api/access-ui";
import { endPart } from "@/lib/api/access-apps";
import { useSession } from "@/lib/use-session";
import { KebabMenu, type MenuEntry } from "../../kit/Menu";
import { MONO, Button, Callout, Card, CardHead, Chip } from "../../kit/primitives";
import { BODY, Choose, DangerDialog, EffectBlock, Empty, HINT, Labelled, TaskDialog, Text, Ticket, mayGo, useEffectOf } from "../manage/parts";
import { useRead } from "../parts";
import { SAROS_APP, appName, mayText, words } from "../people-logic";
import { iamRoleOf } from "../role-source";
import { RoleSourceProblem } from "../role-source-parts";
import { stillUsed, useSend } from "./dialogs";
import { keptFromMachines } from "./machine-limit";
import { ACTION_NAME_RULE, ROLE_NAME_RULE, holdersByRole, holdersText, partCode, roleTaken, rolesHolding } from "./logic";

/**
 * One app's roles and the actions they are made of: what each role may do and how many hold it. Each change is a dialog that shows who
 * gains and who loses before it is sent, and waits for a second administrator. Drawn on the app's Roles tab and on Roles and
 * permissions, so the two can never disagree.
 */

/** Why the platform's own administrator role cannot change, in one line. */
export const LOCKED_LINE = "Built in and locked, so nobody can lock everyone out.";

type Open =
  | { kind: "new-role" } | { kind: "edit-role" | "end-role" | "back-role"; role: Role }
  | { kind: "new-action" } | { kind: "edit-action" | "end-action" | "back-action"; action: Action };

const roleWords = (r: Role) => r.label || words(r.name);
const actionWords = (a: Action) => (a.means || words(a.name)).replace(/\.$/, "");
const ROW = { display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: "6px 14px", padding: "10px 18px", borderTop: "1px solid var(--ar-raised)" } as const;

export function RolesPanel({ app, retired = false, roleSource = null, onChanged }: { app: App; retired?: boolean; /** Saros only: where its roles come from. */ roleSource?: Read<RoleSource> | null; onChanged: (text: string) => void }) {
  const { can } = useSession();
  const may = can("iam") && !retired;
  const [open, setOpen] = useState<Open | null>(null);
  const grants = useRead(() => readGrants({ app: app.name }), [app.name]);
  const held = grants.read?.state === "ok" ? holdersByRole(grants.read.data) : null;
  const saros = app.name === SAROS_APP;
  const source = roleSource?.state === "ok" ? roleSource.data : null;
  const roles = app.roles ?? [], actions = app.actions ?? [];
  const live = roles.filter((r) => !r.retired).length;
  const done = (text: string) => (setOpen(null), grants.reload(), onChanged(text));
  const dialog = { app, onClose: () => setOpen(null), onDone: done };
  const count = (r: Role) => (held ? holdersText(held.get(r.name) ?? { people: 0, groups: 0, machines: 0 }) : grants.read ? "Who holds it could not be read" : "Reading who holds it");
  const roleMenu = (r: Role): MenuEntry[] => (r.retired ? [{ label: "Bring back", onSelect: () => setOpen({ kind: "back-role", role: r }) }] : [{ label: "Edit", onSelect: () => setOpen({ kind: "edit-role", role: r }) }, "divider", { label: "Remove", danger: true, onSelect: () => setOpen({ kind: "end-role", role: r }) }]);
  const actionMenu = (a: Action): MenuEntry[] => (a.retired ? [{ label: "Bring back", onSelect: () => setOpen({ kind: "back-action", action: a }) }] : [{ label: "Edit", onSelect: () => setOpen({ kind: "edit-action", action: a }) }, "divider", { label: "Remove", danger: true, onSelect: () => setOpen({ kind: "end-action", action: a }) }]);
  return (
    <>
      <Card as="section" data-roles-of={app.name}>
        <CardHead title={`Roles (${live})`} sub="What people are given. Each role is a set of actions." right={may && <Button variant="secondary" h={28} onClick={() => setOpen({ kind: "new-role" })}>Add role</Button>} />
        {roleSource && roleSource.state !== "ok" && <div style={{ padding: "10px 18px" }}><RoleSourceProblem read={roleSource} /></div>}
        {app.roles === null ? <p role="alert" style={{ ...BODY, padding: "12px 18px", color: "var(--ar-err)" }}>The service did not list this app&apos;s roles.</p>
          : !roles.length && <Empty title="No roles yet">{actions.length ? "Add a role, then give people access." : "Add an action first, then a role that holds it."}</Empty>}
        {roles.map((r) => (
          <div key={r.name} data-role={r.name} style={ROW}>
            <span style={{ flex: "1 1 220px", minWidth: 0 }}>
              <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px", fontSize: 13, fontWeight: 500, overflowWrap: "anywhere" }}>
                {roleWords(r)}
                {r.builtIn && <Chip>built in</Chip>}
                {r.retired && <Chip>retired</Chip>}
              </span>
              <span style={{ ...BODY, display: "block", overflowWrap: "anywhere" }}>May: {mayText(app, r)}</span>
              {keptFromMachines(app, r).never.length > 0 && <span style={{ ...HINT, display: "block" }} data-people-only="">A machine given this role {keptFromMachines(app, r).rest ? "gets only part of it" : "gets nothing from it"}: some actions are for people only.</span>}
              {r.builtIn && <span style={{ ...HINT, display: "block" }}>{LOCKED_LINE}</span>}
              {iamRoleOf(source, r.name) && <span data-iam-role={iamRoleOf(source, r.name)} style={{ ...HINT, display: "block", overflowWrap: "anywhere" }}>Given in Google Cloud IAM by the custom role <span style={{ fontFamily: MONO }}>{iamRoleOf(source, r.name)}</span></span>}
            </span>
            <span style={{ ...HINT, flex: "0 1 150px", minWidth: 0 }} data-held="">{count(r)}</span>
            {may && (r.builtIn ? <span aria-hidden="true" style={{ width: 30 }} /> : <KebabMenu label={`Actions for ${roleWords(r)}`} items={roleMenu(r)} />)}
          </div>
        ))}
      </Card>
      <Card as="section" data-actions-of={app.name}>
        <CardHead title={`Actions (${actions.filter((a) => !a.retired).length})`} sub={saros ? "Fixed: they are what Saros itself asks for." : "What people do in the app. The app's code checks each by its name."} right={may && !saros && <Button variant="secondary" h={28} onClick={() => setOpen({ kind: "new-action" })}>Add action</Button>} />
        {!actions.length && <Empty title="No actions yet">For example: Close a case.</Empty>}
        {actions.map((a) => {
          const holding = rolesHolding(app, a.name);
          return (
            <div key={a.name} data-action={a.name} style={ROW}>
              <span style={{ flex: "1 1 220px", minWidth: 0 }}>
                <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px", fontSize: 13, overflowWrap: "anywhere" }}>
                  {actionWords(a)}
                  {a.retired && <Chip>retired</Chip>}
                  {a.machineOnly && <Chip>keys and services only</Chip>}
                  {a.peopleOnly && <Chip>people only</Chip>}
                </span>
                {!saros && <span style={{ ...HINT, display: "block", overflowWrap: "anywhere" }}>Name in code: <span style={{ fontFamily: MONO }}>{a.name}</span></span>}
              </span>
              <span style={{ ...HINT, flex: "0 1 220px", minWidth: 0, overflowWrap: "anywhere" }}>{holding.length ? `In ${holding.join(", ")}` : "In no role"}</span>
              {may && !saros && <KebabMenu label={`Actions for ${actionWords(a)}`} items={actionMenu(a)} />}
            </div>
          );
        })}
      </Card>
      {open?.kind === "new-role" && <RoleDialog {...dialog} role={null} />}
      {open?.kind === "edit-role" && <RoleDialog {...dialog} role={open.role} />}
      {open?.kind === "end-role" && <EndRoleDialog {...dialog} role={open.role} held={held ? holdersText(held.get(open.role.name) ?? { people: 0, groups: 0, machines: 0 }) : null} />}
      {open?.kind === "back-role" && <BackDialog {...dialog} name={roleWords(open.role)} line="It can be given to people again." change={{ change: "change_role", app: app.name, role: open.role.name, body: { retired: false } }} go={(why) => patchRole(app.name, open.role.name, { retired: false }, why)} />}
      {open?.kind === "new-action" && <ActionDialog {...dialog} action={null} />}
      {open?.kind === "edit-action" && <ActionDialog {...dialog} action={open.action} />}
      {open?.kind === "end-action" && <EndActionDialog {...dialog} action={open.action} />}
      {open?.kind === "back-action" && <BackDialog {...dialog} name={actionWords(open.action)} line="It can be added to roles again." change={{ change: "change_action", app: app.name, action: open.action.name, body: { retired: false } }} go={(why) => changeAction(app.name, open.action.name, { retired: false }, why)} />}
    </>
  );
}

const SEND = "Save";
type Props = { app: App; onClose: () => void; onDone: (text: string) => void };

function RoleDialog({ app, role, onClose, onDone }: Props & { role: Role | null }) {
  const [label, setLabel] = useState(role ? roleWords(role) : "");
  const [typed, setTyped] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>(role?.actions ?? []);
  const [reason, setReason] = useState("");
  const { busy, problems, setProblems, send } = useSend(onDone);
  const name = role?.name ?? typed ?? partCode(label);
  const sorted = (l: readonly string[]) => [...l].sort().join(" ");
  const newLabel = label.trim() !== (role ? roleWords(role) : ""), newActions = sorted(picked) !== sorted(role?.actions ?? []);
  const body = { ...(newLabel ? { label: label.trim() } : {}), ...(newActions ? { actions: picked } : {}) };
  const effect = useEffectOf(role && newActions ? { change: "change_role", app: app.name, role: role.name, body: { actions: picked } } : null);
  const options = (app.actions ?? []).filter((a) => !a.retired || picked.includes(a.name) || role?.actions.includes(a.name)).map((a) => ({ key: a.name, title: actionWords(a), ...(a.retired ? { sub: "Retired: once taken out it cannot be put back." } : a.machineOnly ? { sub: "Only a key or a service can hold this." } : {}) }));
  const go = () => {
    const p = [
      ...(!label.trim() ? ["Give the role a name."] : roleTaken(app, label, role?.name) ? ["The app has a role with this name already."] : []),
      ...(!role && label.trim() && !ROLE_NAME_RULE.test(name) ? ["The name in code is small letters, digits, _ or -, and starts with a letter."] : []),
      ...(!picked.length ? ["Tick at least one action."] : []),
    ];
    setProblems(p);
    if (p.length) return;
    void send(role ? `The change to ${label.trim()} was sent.` : `The role ${label.trim()} was sent.`, () => (role ? patchRole(app.name, role.name, body, reason) : createRole(app.name, { name, label: label.trim(), actions: picked }, reason)));
  };
  return (
    <TaskDialog title={role ? `Edit ${roleWords(role)}` : "Add a role"} sub={`In ${appName(app.name, [app])}.`} go={SEND} off={Boolean(role) && ((!newLabel && !newActions) || (newActions && !mayGo(effect)))} onGo={go} onClose={onClose} busy={busy} problems={problems}>
      <Text label="Name" hint={role ? undefined : "What people see, for example Case reviewer."} value={label} onChange={setLabel} autoFocus />
      {!role && <Text label="Name in code" hint="The app's own code may use this name. It cannot be changed later." value={name} onChange={setTyped} mono />}
      <Labelled label="What it may do">
        <Choose label="Actions" noun="actions" many options={options} picked={picked} onPick={(k) => (setPicked(k), setProblems([]))} empty="This app has no actions yet. Add one first." />
      </Labelled>
      {role && newActions && picked.length > 0 && <EffectBlock of={effect} />}
      <Ticket value={reason} onChange={setReason} />
    </TaskDialog>
  );
}

/** Remove a role: deleted when nobody ever had it; otherwise kept on record and closed to new people, said before it is sent. */
function EndRoleDialog({ app, role, held, onClose, onDone }: Props & { role: Role; held: string | null }) {
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  const trying = useEffectOf({ change: "remove_role", app: app.name, role: role.name, retire: false });
  const used = stillUsed(trying.read);
  const retiring = useEffectOf(used ? { change: "remove_role", app: app.name, role: role.name, retire: true } : null);
  const effect = used ? retiring : trying;
  const name = roleWords(role);
  return (
    <DangerDialog title={used ? `Retire ${name}?` : `Remove ${name}?`} go={used ? "Retire" : "Remove"} off={!mayGo(effect)} onGo={() => void send(`${used ? "Retiring" : "Removing"} ${name} was sent.`, () => endPart(app.name, { role: role.name }, used, reason))} onClose={onClose} busy={busy} problems={problems}>
      {used ? (
        <>
          <p style={BODY}>Somebody has this role or had it, so it stays on record. Nobody new can be given it.</p>
          {held !== "Nobody yet" && <Callout>{held ? `${held} ${/^1 \w+$/.test(held) ? "holds" : "hold"} it now and keep${/^1 \w+$/.test(held) ? "s" : ""} what it gives.` : "Those who hold it keep what it gives."} To take that away, remove their access under Who has access.</Callout>}
        </>
      ) : trying.read && <p style={BODY}>Nobody has ever been given it. It is deleted and cannot be brought back.</p>}
      <EffectBlock of={effect} />
      <Ticket value={reason} onChange={setReason} />
    </DangerDialog>
  );
}

function ActionDialog({ app, action, onClose, onDone }: Props & { action: Action | null }) {
  const [means, setMeans] = useState(action ? actionWords(action) : "");
  const [typed, setTyped] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const { busy, problems, setProblems, send } = useSend(onDone);
  const name = action?.name ?? typed ?? partCode(means);
  const go = () => {
    const p = [...(means.trim() ? [] : ["Say what it lets a person do."]), ...(means.trim() && !ACTION_NAME_RULE.test(name) ? ["The name in code is small letters, digits or . _ : -, and starts with a letter."] : [])];
    setProblems(p);
    if (!p.length) void send(`${means.trim()} was sent.`, () => (action ? changeAction(app.name, action.name, { means: means.trim() }, reason) : createAction(app.name, { name, means: means.trim() }, reason)));
  };
  return (
    <TaskDialog title={action ? `Edit ${actionWords(action)}` : "Add an action"} sub={action ? "Only the words people see change." : `Something people do in ${appName(app.name, [app])}. It does nothing until a role holds it.`} go={SEND} off={Boolean(action) && means.trim() === actionWords(action as Action)} onGo={go} onClose={onClose} busy={busy} problems={problems} width={520}>
      <Text label="What it lets a person do" hint="For example: Close a case." value={means} onChange={setMeans} autoFocus />
      {!action && <Text label="Name in code" hint="The app's code checks this name. It cannot be changed later." value={name} onChange={setTyped} mono />}
      <Ticket value={reason} onChange={setReason} />
    </TaskDialog>
  );
}

/** Remove an action: deleted when no role holds it; otherwise the roles are named, and it can only be closed to more of them. */
function EndActionDialog({ app, action, onClose, onDone }: Props & { action: Action }) {
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  const holding = rolesHolding(app, action.name), used = holding.length > 0;
  const effect = useEffectOf({ change: "remove_action", app: app.name, action: action.name, retire: used });
  const name = actionWords(action);
  return (
    <DangerDialog title={used ? `Retire "${name}"?` : `Remove "${name}"?`} go={used ? "Retire" : "Remove"} off={!mayGo(effect)} onGo={() => void send(`${used ? "Retiring" : "Removing"} "${name}" was sent.`, () => endPart(app.name, { action: action.name }, used, reason))} onClose={onClose} busy={busy} problems={problems}>
      {used ? (
        <>
          <p style={BODY}>No other role can be given it.</p>
          <Callout>{holding.join(", ")} still {holding.length === 1 ? "holds" : "hold"} it, and the people with {holding.length === 1 ? "that role" : "those roles"} can still do it. To take it away from them, edit the {holding.length === 1 ? "role" : "roles"} first; then it can be removed.</Callout>
        </>
      ) : <p style={BODY}>No role holds it. It is deleted and cannot be brought back.</p>}
      <EffectBlock of={effect} />
      <Ticket value={reason} onChange={setReason} />
    </DangerDialog>
  );
}

function BackDialog({ name, line, change, go, onClose, onDone }: Props & { name: string; line: string; change: Parameters<typeof useEffectOf>[0]; go: (reason: string) => Promise<Read<unknown>> }) {
  const [reason, setReason] = useState("");
  const { busy, problems, send } = useSend(onDone);
  const effect = useEffectOf(change);
  return (
    <TaskDialog title={`Bring back ${name}`} sub={line} go={SEND} off={!mayGo(effect)} onGo={() => void send(`Bringing back ${name} was sent.`, () => go(reason))} onClose={onClose} busy={busy} problems={problems} width={520}>
      <EffectBlock of={effect} />
      <Ticket value={reason} onChange={setReason} />
    </TaskDialog>
  );
}
