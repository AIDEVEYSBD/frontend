"use client";

import { Suspense, useMemo, useState } from "react";
import { PageHeader } from "../section";
import { DrillModal } from "../drill";
import { Button, Card, CardHead, Chip, TextField } from "../kit/primitives";
import { KebabMenu } from "../kit/Menu";
import { Embedded, ViewSwitch, useView } from "../shell/views";
import { PickOne, PickSome } from "../pick/pick";
import { Part, RadioCards, ReviewRows, WizardModal } from "../pick/wizard";
import { NEW_KEY, type PickOption } from "../pick/logic";
import { useSession } from "@/lib/use-session";
import { changeRole, changeScope, createAction, createRole, createScope, createScopeType, readApps, readRoleSourceOf, readScopeTree, sentenceOf, type App, type Read, type Role, type RoleSource, type ScopeValue, type Scopes } from "@/lib/api/access-ui";
import { Answered, Notice, useRead } from "./parts";
import { flatten, scopeForest, scopePath } from "./logic";
import { SAROS_APP, appName, mayText, sentLine, words } from "./people-logic";
import { useApprovers } from "./use-approvers";
import { iamRoleOf } from "./role-source";
import { RoleSourceProblem } from "./role-source-parts";
import { OnboardWizard } from "../onboard/wizard";
import { TagDialog } from "./bind-and-tag";
import { EverywhereModal } from "./everywhere";

/**
 * Roles and permissions: each app's roles and what each may do, and the scope tree access can be limited to. New role,
 * Edit permissions, New app and Add scope values are wizards; Reorganise moves, renames or retires a scope value. Every
 * change waits for a second admin, and the sent line names who can approve it, read live.
 */
const VIEWS = [
  { value: "roles", label: "Roles" },
  { value: "scopes", label: "Scopes" },
] as const;
type View = (typeof VIEWS)[number]["value"];
const IDS = VIEWS.map((v) => v.value) as View[];

/** Why the platform's own administrator role cannot change, in one line. */
export const LOCKED_LINE = "Built in: the platform's own administrator role cannot be changed, so nobody can lock everyone out.";


/** A role's short name from the words typed ("Case reviewer" reads case_reviewer). */
export function roleKey(label: string): string {
  const s = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+/, "").replace(/_+$/, "").slice(0, 63);
  return s;
}

export function RolesPage() {
  return (
    <Suspense>
      <Body />
    </Suspense>
  );
}

type Open =
  | { kind: "role"; app?: string }
  | { kind: "edit"; app: App; role: Role }
  | { kind: "app" }
  | { kind: "values" }
  | { kind: "move"; value: ScopeValue }
  | { kind: "action"; app: App }
  | { kind: "tag" }
  | { kind: "everywhere" };

function Body() {
  const [view, setView] = useView<View>(IDS);
  const apps = useRead(() => readApps());
  const scopes = useRead(() => readScopeTree());
  // Under ROLE_SOURCE=iam each Saros role names the IAM custom role that gives it.
  const roleSource = useRead(() => readRoleSourceOf());
  const { can } = useSession();
  const may = can("iam");
  const [open, setOpen] = useState<Open | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const done = (text: string) => {
    setOpen(null);
    setNotice({ tone: "ok", text });
    apps.reload();
    scopes.reload();
  };
  const off = may ? undefined : "Changing roles needs the access admin permission.";
  const appList = apps.read?.state === "ok" ? apps.read.data : null;
  const tree = scopes.read?.state === "ok" ? scopes.read.data : null;
  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 px-5 py-7">
      <PageHeader
        title="Roles and permissions"
        action={
          view === "roles" ? (
            <>
              <Button variant="secondary" h={32} disabled={!may} title={off} onClick={() => setOpen({ kind: "app" })}>
                New app
              </Button>
              <Button variant={may && appList ? "primary" : "disabled"} h={32} disabled={!may || !appList} title={off} onClick={() => setOpen({ kind: "role" })}>
                New role
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" h={32} onClick={() => setOpen({ kind: "everywhere" })}>
                Access that applies everywhere
              </Button>
              <Button variant="secondary" h={32} disabled={!may} title={off} onClick={() => setOpen({ kind: "tag" })}>
                Tag a record
              </Button>
              <Button variant={may && tree ? "primary" : "disabled"} h={32} disabled={!may || !tree} title={off} onClick={() => setOpen({ kind: "values" })}>
                Add scope values
              </Button>
            </>
          )
        }
      >
        What each role may do, and the scopes access can be limited to.
      </PageHeader>
      <ViewSwitch label="Roles and permissions" views={[...VIEWS]} value={view} onChange={setView} />
      <Notice notice={notice} onDismiss={() => setNotice(null)} />
      {view === "roles" && (
        <Answered read={apps.read} what="The apps could not be read">
          {(list) => (
            <div className="flex flex-col gap-4">
              {list.map((a) => (
                <AppRoles key={a.name} app={a} may={may} roleSource={a.name === SAROS_APP ? roleSource.read : null} onNewRole={() => setOpen({ kind: "role", app: a.name })} onEdit={(r) => setOpen({ kind: "edit", app: a, role: r })} onAction={() => setOpen({ kind: "action", app: a })} />
              ))}
            </div>
          )}
        </Answered>
      )}
      {view === "scopes" && (
        <Answered read={scopes.read} what="The scopes could not be read">
          {(s) => <ScopeList scopes={s} may={may} onMove={(v) => setOpen({ kind: "move", value: v })} />}
        </Answered>
      )}
      {open?.kind === "role" && appList && <NewRoleWizard apps={appList} app={open.app} onClose={() => setOpen(null)} onDone={done} onNewApp={() => setOpen({ kind: "app" })} />}
      {open?.kind === "edit" && <EditPermissionsWizard app={open.app} role={open.role} onClose={() => setOpen(null)} onDone={done} />}
      {open?.kind === "app" && (
        <Embedded.Provider value={false}>
          <OnboardWizard start="signin" onClose={() => setOpen(null)} onDone={done} />
        </Embedded.Provider>
      )}
      {open?.kind === "values" && tree && <AddValuesWizard scopes={tree} onClose={() => setOpen(null)} onDone={done} />}
      {open?.kind === "tag" && <TagDialog onClose={() => setOpen(null)} onDone={done} />}
      {open?.kind === "everywhere" && <EverywhereModal apps={appList} onClose={() => setOpen(null)} onChanged={(text) => setNotice({ tone: "ok", text })} />}
      {open?.kind === "action" && <AddActionDialog app={open.app} onClose={() => setOpen(null)} onDone={done} />}
      {open?.kind === "move" && tree && <ReorganiseDialog scopes={tree} value={open.value} onClose={() => setOpen(null)} onDone={done} />}
    </div>
  );
}

function AppRoles({ app, may, roleSource = null, onNewRole, onEdit, onAction }: { app: App; may: boolean; /** Saros only: where its roles come from. */ roleSource?: Read<RoleSource> | null; onNewRole: () => void; onEdit: (r: Role) => void; onAction: () => void }) {
  const roles = app.roles ?? [];
  const source = roleSource?.state === "ok" ? roleSource.data : null;
  return (
    <Card>
      <CardHead
        title={appName(app.name, [app])}
        sub={`${app.name === SAROS_APP ? "The console itself · " : ""}${roles.length} role${roles.length === 1 ? "" : "s"}`}
        right={
          <span className="flex items-center gap-2">
            <Button variant="secondary" h={28} disabled={!may} onClick={onNewRole}>
              New role here
            </Button>
            {may && app.name !== SAROS_APP && <KebabMenu label={`More for ${appName(app.name, [app])}`} items={[{ label: "Add something people do…", onSelect: onAction }]} />}
          </span>
        }
      />
      {roleSource && roleSource.state !== "ok" && (
        <div className="px-[18px] pt-3">
          <RoleSourceProblem read={roleSource} />
        </div>
      )}
      {app.roles === null && <p className="px-[18px] py-3 text-[12.5px] text-faint">The service did not list this app&rsquo;s roles.</p>}
      {app.roles !== null && !roles.length && <p className="px-[18px] py-3 text-[12.5px] text-faint">No roles yet. People get into the app once it has one and they hold it.</p>}
      {roles.map((r) => (
        <div key={r.name} className="flex flex-wrap items-start gap-3 border-b border-[var(--ar-raised)] px-[18px] py-3 last:border-0" data-role={r.name}>
          <span className="flex min-w-0 grow basis-[320px] flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-[13.5px] font-medium text-fg">{r.label || words(r.name)}</span>
              {r.builtIn && <Chip>Built in</Chip>}
            </span>
            <span className="text-[12.5px] leading-[1.5] text-dim">May: {mayText(app, r)}</span>
            {r.builtIn && <span className="text-[11.5px] text-faint">{LOCKED_LINE}</span>}
            {iamRoleOf(source, r.name) && (
              <span className="text-[11.5px] text-faint" data-iam-role={iamRoleOf(source, r.name)}>
                Given in Google Cloud IAM by the custom role <span className="font-mono">{iamRoleOf(source, r.name)}</span>
              </span>
            )}
          </span>
          {!r.builtIn && (
            <Button variant="secondary" h={28} disabled={!may} onClick={() => onEdit(r)}>
              Edit permissions
            </Button>
          )}
        </div>
      ))}
    </Card>
  );
}

/** The app's actions as checklist options: what each lets a person do, in its own words. */
function actionOptions(app: App | undefined): PickOption[] | null {
  if (!app) return null;
  return (app.actions ?? []).map((a) => ({ key: a.name, title: a.means || words(a.name) }));
}

/** The line a sent catalogue change ends with. */
function useSent(): (r: Read<unknown>, what: string) => { ok: boolean; text: string } {
  const who = useApprovers();
  return (r, what) => (r.state === "ok" ? { ok: true, text: `${what} ${sentLine(true, who)}` } : { ok: false, text: sentenceOf(r) });
}

function NewRoleWizard({ apps, app: start, onClose, onDone, onNewApp }: { apps: App[]; app?: string; onClose: () => void; onDone: (t: string) => void; onNewApp: () => void }) {
  const steps = ["App", "Name", "Permissions", "Review"];
  const [at, setAt] = useState(start ? 1 : 0);
  const [app, setApp] = useState(start ?? "");
  const [label, setLabel] = useState("");
  const [actions, setActions] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const sent = useSent();
  const picked = apps.find((a) => a.name === app);
  const key = roleKey(label);
  const check = (): string[] => {
    if (at === 0 && !app) return ["Pick the app the role is for."];
    if (at === 1) {
      if (!label.trim()) return ["Name the role."];
      if (!key) return ["The name needs at least one letter."];
      if (picked?.roles?.some((r) => r.name === key || (r.label ?? "").toLowerCase() === label.trim().toLowerCase())) return ["The app already has a role with this name."];
    }
    if (at === 2 && !actions.length) return ["Tick at least one thing the role may do."];
    return [];
  };
  const next = async () => {
    const p = check();
    setProblems(p);
    if (p.length) return;
    if (at < steps.length - 1) return setAt(at + 1);
    setBusy(true);
    const r = await createRole(app, { name: key, label: label.trim(), actions }, reason);
    setBusy(false);
    const out = sent(r, `New role ${label.trim()} sent.`);
    if (out.ok) onDone(out.text);
    else setProblems([out.text]);
  };
  const appOptions = apps.map((a) => ({ key: a.name, title: appName(a.name, apps), sub: `${(a.roles ?? []).length} roles` }));
  return (
    <WizardModal title="New role" steps={steps} at={at} busy={busy} problems={problems} onClose={onClose} onBack={() => (setProblems([]), setAt(at - 1))} primary={{ label: at === steps.length - 1 ? "Send for approval" : "Next", onClick: () => void next() }}>
      {at === 0 && (
        <Part label="App">
          <PickOne label="App" options={appOptions} value={app} onChange={setApp} newLabel="New app…" onNew={onNewApp} moreTitle="Choose an app" />
        </Part>
      )}
      {at === 1 && (
        <Part label="Role name" hint="What people will see, for example Case reviewer.">
          <TextField value={label} onChange={(e) => setLabel(e.target.value)} h={34} aria-label="Role name" autoFocus />
        </Part>
      )}
      {at === 2 && (
        <Part label={`What ${label.trim() || "the role"} may do in ${picked ? appName(picked.name, apps) : "the app"}`}>
          <PickSome label="Permissions" options={actionOptions(picked)} value={actions} onChange={setActions} empty="This app has no actions yet." moreTitle="Permissions" />
        </Part>
      )}
      {at === 3 && (
        <>
          <ReviewRows rows={[["App", picked ? appName(picked.name, apps) : app], ["Role", label.trim()], ["May", picked ? mayText(picked, { actions }) : actions.join(", ")]]} />
          <Part label="Ticket or reason (optional)">
            <TextField value={reason} onChange={(e) => setReason(e.target.value)} h={34} aria-label="Ticket or reason" />
          </Part>
          <p className="text-[12.5px] text-dim">A second admin approves the new role before anyone can be given it.</p>
        </>
      )}
    </WizardModal>
  );
}

function EditPermissionsWizard({ app, role, onClose, onDone }: { app: App; role: Role; onClose: () => void; onDone: (t: string) => void }) {
  const steps = ["Permissions", "Review"];
  const [at, setAt] = useState(0);
  const [actions, setActions] = useState<string[]>(role.actions);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const sent = useSent();
  const name = role.label || words(role.name);
  const added = actions.filter((a) => !role.actions.includes(a));
  const removed = role.actions.filter((a) => !actions.includes(a));
  const next = async () => {
    if (at === 0) {
      const p = !actions.length ? ["Tick at least one thing the role may do."] : !added.length && !removed.length ? ["Nothing changed yet."] : [];
      setProblems(p);
      if (!p.length) setAt(1);
      return;
    }
    setBusy(true);
    const r = await changeRole(app.name, role.name, { ...(role.label ? { label: role.label } : {}), actions }, reason);
    setBusy(false);
    const out = sent(r, `New permissions for ${name} sent.`);
    if (out.ok) onDone(out.text);
    else setProblems([out.text]);
  };
  const said = (list: string[]) => mayText(app, { actions: list });
  return (
    <WizardModal title={`Edit permissions: ${name}`} steps={steps} at={at} busy={busy} problems={problems} onClose={onClose} onBack={() => (setProblems([]), setAt(0))} primary={{ label: at === 0 ? "Next" : "Send for approval", onClick: () => void next() }}>
      {at === 0 && (
        <Part label={`What ${name} may do in ${appName(app.name, [app])}`}>
          <PickSome label="Permissions" options={actionOptions(app)} value={actions} onChange={setActions} empty="This app has no actions yet." moreTitle="Permissions" />
        </Part>
      )}
      {at === 1 && (
        <>
          <ReviewRows rows={[["Role", name], ...(added.length ? [["Gains", said(added)] as [string, string]] : []), ...(removed.length ? [["Loses", said(removed)] as [string, string]] : [])]} />
          <Part label="Ticket or reason (optional)">
            <TextField value={reason} onChange={(e) => setReason(e.target.value)} h={34} aria-label="Ticket or reason" />
          </Part>
          <p className="text-[12.5px] text-dim">Everyone who holds {name} gets the change once a second admin approves it.</p>
        </>
      )}
    </WizardModal>
  );
}

/** Add one thing people do in an app (an action): its words, and the short name the app's code checks. */
function AddActionDialog({ app, onClose, onDone }: { app: App; onClose: () => void; onDone: (t: string) => void }) {
  const [means, setMeans] = useState("");
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const sent = useSent();
  const key = name || roleKey(means);
  const go = async () => {
    if (!means.trim()) return setProblem("Say what it lets a person do.");
    if (!/^[a-z][a-z0-9_.:-]{0,62}$/.test(key)) return setProblem("The short name is lower case (letters, digits, . _ : -) and starts with a letter.");
    if (app.actions?.some((a) => a.name === key)) return setProblem("The app already has this action.");
    setBusy(true);
    const r = await createAction(app.name, { name: key, means: means.trim() }, reason);
    setBusy(false);
    const out = sent(r, `${means.trim()} was sent for ${appName(app.name, [app])}.`);
    if (out.ok) onDone(out.text);
    else setProblem(out.text);
  };
  return (
    <DrillModal
      title={`Add something people do in ${appName(app.name, [app])}`}
      size="md"
      onClose={() => !busy && onClose()}
      foot={
        <>
          <Button variant="secondary" h={32} disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" h={32} disabled={busy} onClick={() => void go()}>
            {busy ? "Sending…" : "Send for approval"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 px-[22px] py-4">
        <Part label="What it lets a person do" hint="For example: Close a case.">
          <TextField value={means} onChange={(e) => setMeans(e.target.value)} h={34} aria-label="What it lets a person do" autoFocus />
        </Part>
        <Part label="Short name" hint="What the app's code checks.">
          <TextField value={key} onChange={(e) => setName(e.target.value)} h={34} aria-label="Short name" style={{ fontFamily: "var(--ar-mono)" }} />
        </Part>
        <Part label="Ticket or reason (optional)">
          <TextField value={reason} onChange={(e) => setReason(e.target.value)} h={34} aria-label="Ticket or reason" />
        </Part>
        {problem && <p role="alert" className="m-0 text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}

/* ═══════════════════ scopes ═══════════════════ */

const typeLabel = (scopes: Scopes, type: string) => scopes.types.find((t) => t.name === type)?.label || words(type);

function ScopeList({ scopes, may, onMove }: { scopes: Scopes; may: boolean; onMove: (v: ScopeValue) => void }) {
  const { roots, broken } = scopeForest(scopes.values);
  const rows = flatten(roots);
  return (
    <Card>
      <CardHead title="Scope tree" sub={`${scopes.types.length} types: ${scopes.types.map((t) => t.label || words(t.name)).join(", ") || "none yet"}`} />
      {!rows.length && <p className="px-[18px] py-3 text-[12.5px] text-faint">No scope values yet: all access applies everywhere.</p>}
      {rows.map((n) => (
        <div key={n.value.id} className="flex items-center gap-2 border-b border-[var(--ar-raised)] py-2 pr-[18px] last:border-0" style={{ paddingLeft: 18 + n.depth * 22 }} data-scope={n.value.ref}>
          <span className="min-w-0 truncate text-[13px] text-fg">{n.value.label || n.value.value}</span>
          <Chip>{typeLabel(scopes, n.value.type)}</Chip>
          {broken.includes(n.value.id) && <Chip tone="err">its parent is missing</Chip>}
          <span className="grow" />
          {may && <KebabMenu label={`Actions for ${n.value.label || n.value.value}`} items={[{ label: "Reorganise…", onSelect: () => onMove(n.value) }]} />}
        </div>
      ))}
    </Card>
  );
}

/** A scope value's key from the words typed: the service's value rule (letters, digits, space, . _ -, up to 80). */
export function valueKey(line: string): string {
  return line.trim().replace(/[^A-Za-z0-9_. -]+/g, "").replace(/^[^A-Za-z0-9]+/, "").slice(0, 80).trim();
}

function AddValuesWizard({ scopes, onClose, onDone }: { scopes: Scopes; onClose: () => void; onDone: (t: string) => void }) {
  const [type, setType] = useState("");
  const [newType, setNewType] = useState<string | null>(null);
  const [parent, setParent] = useState("top");
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const sent = useSent();
  const steps = newType !== null ? ["Type", "Review"] : ["Type", "Under", "Values", "Review"];
  const values = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const parentOptions: PickOption[] = useMemo(
    () => [{ key: "top", title: "At the top of the tree" }, ...scopes.values.map((v) => ({ key: v.ref, title: scopePath(v.id, scopes.values).join(" › "), sub: typeLabel(scopes, v.type) }))],
    [scopes],
  );
  const typeOptions = scopes.types.map((t) => ({ key: t.name, title: t.label || words(t.name) }));
  const check = (): string[] => {
    if (at === 0) {
      if (newType !== null) return newType.trim() && roleKey(newType) ? [] : ["Name the new type, for example Country."];
      return type ? [] : ["Pick the type of the new values."];
    }
    if (newType === null && at === 2) {
      if (!values.length) return ["Write at least one value, one per line."];
      const bad = values.find((v) => !valueKey(v));
      if (bad) return [`"${bad}" needs a letter or a digit.`];
      const taken = values.find((v) => scopes.values.some((x) => x.type === type && x.value === valueKey(v)));
      if (taken) return [`${taken} already exists.`];
    }
    return [];
  };
  const next = async () => {
    const p = check();
    setProblems(p);
    if (p.length) return;
    if (at < steps.length - 1) return setAt(at + 1);
    setBusy(true);
    if (newType !== null) {
      const r = await createScopeType({ name: roleKey(newType), label: newType.trim() }, reason);
      setBusy(false);
      const out = sent(r, `The type ${newType.trim()} was sent. Add its values once it is approved.`);
      return out.ok ? onDone(out.text) : setProblems([out.text]);
    }
    const failed: string[] = [];
    for (const v of values) {
      const r = await createScope({ type, value: valueKey(v), label: v, ...(parent !== "top" ? { parent } : {}) }, reason);
      if (r.state !== "ok") failed.push(`${v}: ${sentenceOf(r)}`);
    }
    setBusy(false);
    const sentCount = values.length - failed.length;
    if (failed.length) return setProblems([`${sentCount} of ${values.length} sent.`, ...failed]);
    const out = sent({ state: "ok", data: null }, `${sentCount} value${sentCount === 1 ? "" : "s"} sent, each for its own approval.`);
    onDone(out.text);
  };
  return (
    <WizardModal title="Add scope values" steps={steps} at={at} busy={busy} problems={problems} onClose={onClose} onBack={() => (setProblems([]), setAt(at - 1))} primary={{ label: at === steps.length - 1 ? "Send for approval" : "Next", onClick: () => void next() }}>
      {at === 0 && (
        <>
          <Part label="Type">
            <PickOne label="Type" options={typeOptions} value={newType !== null ? "" : type} onChange={(k) => (setType(k), setNewType(null))} newLabel="New type…" onNew={() => setNewType("")} moreTitle="Choose a type" />
          </Part>
          {newType !== null && (
            <Part label="New type" hint="For example Country, Business area or Division.">
              <TextField value={newType} onChange={(e) => setNewType(e.target.value)} h={34} aria-label="New type" autoFocus />
            </Part>
          )}
        </>
      )}
      {newType === null && at === 1 && (
        <Part label="Under">
          <PickOne label="Under" options={parentOptions} value={parent} onChange={setParent} moreTitle="Choose where they go" />
        </Part>
      )}
      {newType === null && at === 2 && (
        <Part label={`New ${typeLabel(scopes, type)} values`} hint="One per line.">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} aria-label="Values" className="ar-input" style={{ height: "auto", padding: "8px 12px", fontSize: 13, lineHeight: 1.5 }} />
        </Part>
      )}
      {at === steps.length - 1 && (
        <>
          <ReviewRows
            rows={
              newType !== null
                ? [["New type", newType.trim()]]
                : [
                    ["Type", typeLabel(scopes, type)],
                    ["Under", parentOptions.find((o) => o.key === parent)?.title ?? "At the top of the tree"],
                    ["Values", values.join(", ")],
                  ]
            }
          />
          <Part label="Ticket or reason (optional)">
            <TextField value={reason} onChange={(e) => setReason(e.target.value)} h={34} aria-label="Ticket or reason" />
          </Part>
        </>
      )}
    </WizardModal>
  );
}

type Move = "move" | "rename" | "retire";

/** The ids beneath a scope value, at any depth. */
export function descendants(id: string, values: readonly ScopeValue[]): Set<string> {
  const out = new Set<string>();
  let wave = [id];
  while (wave.length) {
    const next = values.filter((v) => v.parentId && wave.includes(v.parentId) && !out.has(v.id) && v.id !== id).map((v) => v.id);
    next.forEach((n) => out.add(n));
    wave = next;
  }
  return out;
}

function ReorganiseDialog({ scopes, value, onClose, onDone }: { scopes: Scopes; value: ScopeValue; onClose: () => void; onDone: (t: string) => void }) {
  const [how, setHow] = useState<Move>("move");
  const [parent, setParent] = useState(value.parentId ? (scopes.values.find((v) => v.id === value.parentId)?.ref ?? "top") : "top");
  const [label, setLabel] = useState(value.label ?? value.value);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const sent = useSent();
  const name = value.label || value.value;
  // Not itself, and nothing beneath it: the service refuses a move that would loop.
  const below = descendants(value.id, scopes.values);
  const options: PickOption[] = [
    { key: "top", title: "At the top of the tree" },
    ...scopes.values.filter((v) => v.id !== value.id && !below.has(v.id)).map((v) => ({ key: v.ref, title: scopePath(v.id, scopes.values).join(" › "), sub: typeLabel(scopes, v.type) })),
  ];
  const go = async () => {
    setProblem("");
    if (how === "rename" && !label.trim()) return setProblem("Give the new name.");
    setBusy(true);
    const body = how === "move" ? { parent: parent === "top" ? null : parent } : how === "rename" ? { label: label.trim() } : { retired: true };
    const r = await changeScope(value.ref, body, reason);
    setBusy(false);
    const out = sent(r, how === "move" ? `Moving ${name} was sent.` : how === "rename" ? `Renaming ${name} was sent.` : `Retiring ${name} was sent.`);
    if (out.ok) onDone(out.text);
    else setProblem(out.text);
  };
  return (
    <DrillModal
      title={`Reorganise ${name}`}
      subtitle="Merging two values is not offered yet."
      size="md"
      onClose={() => !busy && onClose()}
      foot={
        <>
          <Button variant="secondary" h={32} disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" h={32} disabled={busy} onClick={() => void go()}>
            {busy ? "Sending…" : "Send for approval"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 px-[22px] py-4">
        <RadioCards<Move>
          label="What to do"
          value={how}
          onPick={setHow}
          options={[
            { id: "move", name: "Move", gloss: "Put it, and what is under it, somewhere else in the tree." },
            { id: "rename", name: "Rename", gloss: "Change the name people see; access stays as it is." },
            { id: "retire", name: "Retire", gloss: "No new access can name it; access already given keeps working." },
          ]}
        />
        {how === "move" && (
          <Part label="Under">
            <PickOne label="Under" options={options} value={parent} onChange={setParent} moreTitle="Choose where it goes" />
          </Part>
        )}
        {how === "rename" && (
          <Part label="New name">
            <TextField value={label} onChange={(e) => setLabel(e.target.value)} h={34} aria-label="New name" />
          </Part>
        )}
        <Part label="Ticket or reason (optional)">
          <TextField value={reason} onChange={(e) => setReason(e.target.value)} h={34} aria-label="Ticket or reason" />
        </Part>
        {problem && <p role="alert" className="text-[12.5px] text-err">{problem}</p>}
      </div>
    </DrillModal>
  );
}

/** For tests: the "New..." key, so a test can find the row. */
export { NEW_KEY };
