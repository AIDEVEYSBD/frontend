"use client";

import { useEffect, useState } from "react";
import { Button, Mono } from "../../ui";
import { Field, Input } from "../../forms";
import { Pick } from "../../select";
import { DrillModal } from "../../drill";
import { ALL_ROWS_CAP, changeRow, createRow, deleteRow, pendingOf, readAllRows, sentenceOf, type EditorRow, type EditorTable, type Read } from "@/lib/api/access-ui";
import { Problem } from "../parts";
import { sentText } from "../logic";
import { may, refId, rowLabel } from "./logic";
import { ReasonField, ReasonInline, useReason } from "./reason";

/**
 * Roles × actions of one app, as checkboxes. A tick adds the role-action link, an untick removes it; "Add action"
 * adds a column and "Add role" a row. Built-in roles are locked. Everything is read and written through the same
 * table doors as the grids, so each change carries the reason and lands in the audit trail.
 */

const find = (tables: readonly EditorTable[], re: RegExp) => tables.find((t) => re.test(t.name)) ?? null;

interface Model {
  apps: EditorRow[];
  actions: EditorRow[];
  roles: EditorRow[];
  links: EditorRow[];
  /** False when a table held more rows than the console reads at once: ticks may then be missing. */
  complete: boolean;
}

/**
 * What a tick did: null when applied; the "sent for a second person" line when the write answered 202 `{request_id}`
 * (adding `iam` or `approve` to a role with second_person_admin on), so the cell is never shown as ticked by it.
 */
export function tickOutcome(body: unknown): string | null {
  const p = pendingOf(body);
  return p ? sentText(p) : null;
}

export function RoleMatrix({ tables }: { tables: readonly EditorTable[] }) {
  const appsT = find(tables, /(^|_)apps$/);
  const actionsT = find(tables, /(^|_)(?<!role_)actions$/);
  const rolesT = find(tables, /(^|_)roles$/);
  const linksT = find(tables, /(^|_)role_actions$/);
  const [model, setModel] = useState<Read<Model> | null>(null);
  const [app, setApp] = useState("");
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const [adding, setAdding] = useState<"action" | "role" | null>(null);
  const { reason, used } = useReason();

  useEffect(() => {
    if (!appsT || !actionsT || !rolesT) return;
    let live = true;
    const all = (t: EditorTable | null) => (t ? readAllRows(t) : Promise.resolve(null));
    Promise.all([all(appsT), all(actionsT), all(rolesT), all(linksT)]).then(([a, b, c, d]) => {
      if (!live) return;
      for (const r of [a, b, c, d]) if (r && r.state !== "ok") return setModel(r);
      const ok = (r: typeof a) => (r && r.state === "ok" ? r.data.rows : []);
      const complete = [a, b, c, d].every((r) => !r || (r.state === "ok" && r.data.complete));
      setModel({ state: "ok", data: { apps: ok(a), actions: ok(b), roles: ok(c), links: ok(d), complete } });
    });
    return () => {
      live = false;
    };
  }, [appsT, actionsT, rolesT, linksT, tick]);

  if (!appsT || !actionsT || !rolesT) return <Problem message="The service lists no apps, actions or roles table, so the matrix cannot be drawn." />;
  const appCol = (t: EditorTable) => t.columns.find((c) => c.reference?.table === appsT.name)?.name ?? "app";
  const roleCol = linksT?.columns.find((c) => c.reference?.table === rolesT.name)?.name ?? "role";
  const actionCol = linksT?.columns.find((c) => c.reference?.table === actionsT.name)?.name ?? "action";
  const listCol = rolesT.columns.find((c) => c.name === "actions" && c.editable) ?? null;

  if (!model) return <p className="px-1 py-2 text-[12px] text-faint">Reading…</p>;
  if (model.state === "unavailable") return <Problem message={sentenceOf(model)} />;
  if (model.state === "error") return <Problem what="The matrix could not be read" message={model.message} />;
  const m = model.data;
  const chosen = app || m.apps[0]?.ref || "";
  const ofApp = (rows: EditorRow[], t: EditorTable) => rows.filter((r) => refId(r.values[appCol(t)]) === chosen);
  const actions = ofApp(m.actions, actionsT);
  const roles = ofApp(m.roles, rolesT);
  const nameOf = (r: EditorRow) => (typeof r.values.name === "string" ? r.values.name : r.id);
  const link = (role: EditorRow, action: EditorRow) => m.links.find((l) => refId(l.values[roleCol]) === role.ref && refId(l.values[actionCol]) === action.ref) ?? null;
  const holds = (role: EditorRow, action: EditorRow) => (linksT ? link(role, action) !== null : Array.isArray(role.values.actions) && (role.values.actions as unknown[]).includes(nameOf(action)));
  const canTick = linksT ? may(linksT, "create") && may(linksT, "delete") : Boolean(listCol) && may(rolesT, "update");

  const flip = async (role: EditorRow, action: EditorRow) => {
    const key = `${role.id}/${action.id}`;
    setBusy(key);
    setProblem("");
    let r: Read<unknown>;
    if (linksT) {
      const existing = link(role, action);
      r = existing
        ? await deleteRow(linksT.name, existing.id, { version: existing.version, reason })
        : await createRow(linksT.name, { values: { [roleCol]: role.ref, [actionCol]: action.ref }, reason });
    } else {
      const now = Array.isArray(role.values.actions) ? (role.values.actions as string[]) : [];
      const next = now.includes(nameOf(action)) ? now.filter((a) => a !== nameOf(action)) : [...now, nameOf(action)];
      r = await changeRow(rolesT.name, role.id, { values: { actions: next }, version: role.version, reason });
    }
    setBusy(null);
    if (r.state === "ok") {
      used();
      setSent(tickOutcome(r.data));
      setTick((t) => t + 1);
    } else setProblem(sentenceOf(r));
  };

  return (
    <div className="flex min-w-0 flex-col gap-3" data-matrix>
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-[220px]">
          <Pick size="md" value={chosen} onChange={setApp} options={m.apps.map((a) => ({ value: a.ref, label: rowLabel(a.values, a.ref) }))} aria-label="App" />
        </span>
        <span className="grow" />
        {canTick && <ReasonInline />}
        {may(actionsT, "create") && (
          <Button size="sm" variant="solid" tone="neutral" disabled={!chosen} onClick={() => setAdding("action")}>
            Add action
          </Button>
        )}
        {may(rolesT, "create") && (
          <Button size="sm" variant="solid" tone="ink" disabled={!chosen} onClick={() => setAdding("role")}>
            Add role
          </Button>
        )}
      </div>
      {!canTick && <p className="text-[11.5px] text-faint">Read only: changing roles needs the access admin permission.</p>}
      {!m.complete && <p className="text-[11.5px] text-err">Only the first {ALL_ROWS_CAP} rows of a table were read: some ticks may be missing.</p>}
      {problem && <Problem message={problem} />}
      {sent && (
        <p className="text-[12px] text-dim" role="status" data-sent>
          {sent}
        </p>
      )}
      <section className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface elev-1">
        {!m.apps.length ? (
          <p className="px-4 py-3 text-[12px] text-dim">There are no apps.</p>
        ) : !actions.length ? (
          <p className="px-4 py-3 text-[12px] text-dim">This app has no actions yet.</p>
        ) : (
          <div className="af-scroll-x">
            <table className="w-full border-collapse text-[12px]" aria-label="Roles and actions">
              <thead>
                <tr className="border-b border-line text-faint">
                  <th className="px-4 py-2 text-left text-[10.5px] font-medium">role</th>
                  {actions.map((a) => (
                    <th key={a.id} className="px-2 py-2 text-center font-medium" title={typeof a.values.means === "string" ? a.values.means : undefined}>
                      <Mono className="text-[11px] text-fg">{nameOf(a)}</Mono>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {!roles.length && (
                  <tr>
                    <td colSpan={actions.length + 1} className="px-4 py-3 text-[12px] text-dim">
                      This app has no roles yet.
                    </td>
                  </tr>
                )}
                {roles.map((role) => {
                  const locked = role.protectedReason;
                  return (
                    <tr key={role.id} className="border-b border-line last:border-0" data-role={nameOf(role)}>
                      <td className="px-4 py-1.5">
                        <span className="flex flex-col">
                          <span className="text-fg">{rowLabel(role.values, role.id)}</span>
                          {locked && <span className="text-[10.5px] text-faint">{locked}</span>}
                        </span>
                      </td>
                      {actions.map((a) => {
                        const on = holds(role, a);
                        return (
                          <td key={a.id} className="px-2 py-1.5 text-center">
                            <input
                              type="checkbox"
                              className="size-4 cursor-pointer accent-[var(--t-ok)] disabled:cursor-not-allowed"
                              aria-label={`${nameOf(role)} may ${nameOf(a)}`}
                              checked={on}
                              disabled={!canTick || Boolean(locked) || busy !== null}
                              onChange={() => flip(role, a)}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {adding && (
        <AddDialog
          kind={adding}
          onClose={() => setAdding(null)}
          onGo={async (name, extra) => {
            const t = adding === "action" ? actionsT : rolesT;
            const values: Record<string, unknown> = { [appCol(t)]: chosen, name };
            if (extra) values[adding === "action" ? "means" : "label"] = extra;
            if (adding === "role" && rolesT.columns.some((c) => c.name === "actions" && c.creatable)) values.actions = [];
            const r = await createRow(t.name, { values, reason });
            if (r.state === "ok") {
              used();
              setAdding(null);
              setSent(tickOutcome(r.data));
              setTick((x) => x + 1);
            }
            return r;
          }}
        />
      )}
    </div>
  );
}

function AddDialog({ kind, onClose, onGo }: { kind: "action" | "role"; onClose: () => void; onGo: (name: string, extra: string) => Promise<Read<unknown>> }) {
  const [name, setName] = useState("");
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  return (
    <DrillModal title={kind === "action" ? "Add action" : "Add role"} subtitle={kind === "action" ? "A new column of the matrix." : "A new row of the matrix."} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-dialog={`add-${kind}`}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input value={name} onChange={setName} placeholder={kind === "action" ? "export" : "reviewer"} mono aria-label={`${kind} name`} />
          </Field>
          <Field label={kind === "action" ? "What it allows" : "Label"}>
            <Input value={extra} onChange={setExtra} placeholder={kind === "action" ? "Export findings." : "Reviewer"} aria-label={kind === "action" ? "What it allows" : "Role label"} />
          </Field>
        </div>
        <ReasonField />
        {problem && <Problem message={problem} />}
        <span className="flex justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="solid"
            tone="ink"
            loading={busy}
            disabled={!name.trim()}
            onClick={async () => {
              setBusy(true);
              setProblem("");
              const r = await onGo(name.trim(), extra.trim());
              setBusy(false);
              if (r.state !== "ok") setProblem(sentenceOf(r));
            }}
          >
            {kind === "action" ? "Add action" : "Add role"}
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
