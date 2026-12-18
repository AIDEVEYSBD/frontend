"use client";

import { useState } from "react";
import { Button, Mono, Tag } from "../../ui";
import { Checkbox, Field, Input } from "../../forms";
import { DrillModal } from "../../drill";
import { changeField, deleteField, pendingOf, readFields, sentenceOf, type CustomField, type EditorTable } from "@/lib/api/access-ui";
import { sentText } from "../logic";
import { Answered, Problem, useRead } from "../parts";
import { AddColumnDialog } from "./dialogs";
import { choicesOf, fieldPatch } from "./logic";
import { ReasonField, ReasonInline, useReason } from "./reason";

/** Custom fields: admin-defined descriptive fields on users, apps, roles, scope values and grants. */

const TYPE_LABEL: Record<string, string> = { text: "Text", number: "Number", date: "Date", boolean: "Yes / no", choice: "Choice list" };

export function FieldsView({ tables, onNotice }: { tables: readonly EditorTable[]; onNotice: (text: string) => void }) {
  const fieldsTable = tables.find((t) => t.name === "fields") ?? null;
  const canCreate = Boolean(fieldsTable?.ops.includes("create"));
  const canUpdate = Boolean(fieldsTable?.ops.includes("update"));
  const canDelete = Boolean(fieldsTable?.ops.includes("delete"));
  const canWrite = canCreate || canUpdate || canDelete;
  const { read, reload } = useRead(() => readFields());
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<CustomField | null>(null);
  const [editing, setEditing] = useState<CustomField | null>(null);
  const done = (text: string) => {
    setAdding(false);
    setRemoving(null);
    setEditing(null);
    onNotice(text);
    reload();
  };
  const labelOf = (name: string) => tables.find((t) => t.name === name)?.label ?? name;
  return (
    <div className="flex min-w-0 flex-col gap-3" data-fields>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[11.5px] text-faint">Descriptive only: never used in an access decision.</p>
        <span className="grow" />
        {canWrite && <ReasonInline />}
        {canCreate && (
          <Button size="sm" variant="solid" tone="ink" onClick={() => setAdding(true)}>
            Add field
          </Button>
        )}
      </div>
      {!canWrite && <p className="text-[11.5px] text-faint">Read only: changing access data needs the access admin permission.</p>}
      <section className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface elev-1">
        <Answered read={read} what="The custom fields could not be read" compact>
          {(fields) =>
            !fields.length ? (
              <p className="px-4 py-3 text-[12px] text-dim">No custom field is defined.</p>
            ) : (
              <table className="w-full border-collapse text-[12px]" aria-label="Custom fields">
                <thead>
                  <tr className="border-b border-line text-left text-[10.5px] text-faint">
                    <th className="px-4 py-2 font-medium">Table</th>
                    <th className="px-4 py-2 font-medium">Name</th>
                    <th className="px-4 py-2 font-medium">Label</th>
                    <th className="px-4 py-2 font-medium">Type</th>
                    <th className="px-4 py-2 font-medium">Choices</th>
                    <th className="px-4 py-2 font-medium">Required</th>
                    <th className="px-4 py-2 font-medium">Rows with a value</th>
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {fields.map((f) => (
                    <tr key={f.id} className="border-b border-line last:border-0" data-field={`${f.table}.${f.name}`}>
                      <td className="px-4 py-1.5 text-fg">{labelOf(f.table)}</td>
                      <td className="px-4 py-1.5">
                        <Mono className="text-[11.5px]">{f.name}</Mono>
                      </td>
                      <td className="px-4 py-1.5 text-fg">{f.label}</td>
                      <td className="px-4 py-1.5 text-dim">{TYPE_LABEL[f.type] ?? f.type}</td>
                      <td className="px-4 py-1.5">
                        {f.choices?.length ? (
                          <span className="flex flex-wrap gap-1">
                            {f.choices.map((c) => (
                              <Tag key={c}>{c}</Tag>
                            ))}
                          </span>
                        ) : (
                          <span className="text-faint">none</span>
                        )}
                      </td>
                      <td className="px-4 py-1.5 text-dim">{f.required ? "yes" : "no"}</td>
                      <td className="tnum px-4 py-1.5 text-dim">{f.values ?? "unknown"}</td>
                      <td className="px-4 py-1.5 text-right">
                        {canWrite && (
                          <span className="inline-flex gap-1.5">
                            {canUpdate && (
                              <Button size="sm" variant="solid" tone="neutral" onClick={() => setEditing(f)}>
                                Edit
                              </Button>
                            )}
                            {canDelete && (
                              <Button size="sm" variant="solid" tone="err" onClick={() => setRemoving(f)}>
                                Delete
                              </Button>
                            )}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          }
        </Answered>
      </section>
      {adding && <AddColumnDialog tables={tables} current={null} kind="field" onClose={() => setAdding(false)} onDone={done} />}
      {removing && <RemoveField field={removing} onClose={() => setRemoving(null)} onDone={done} />}
      {editing && <EditField field={editing} onClose={() => setEditing(null)} onDone={done} />}
    </div>
  );
}

/** Delete a field. One that holds values is refused; dropping its values then is a second, explicit choice. */
function RemoveField({ field, onClose, onDone }: { field: CustomField; onClose: () => void; onDone: (text: string) => void }) {
  const { reason, used } = useReason();
  const [busy, setBusy] = useState(false);
  const [holds, setHolds] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async (dropValues: boolean) => {
    setBusy(true);
    setProblem("");
    const r = await deleteField(field.id, { dropValues, reason });
    setBusy(false);
    if (r.state === "ok") {
      used();
      const waiting = pendingOf(r.data);
      return onDone(waiting ? sentText(waiting) : `Deleted the field ${field.name}${dropValues ? " and its values" : ""}.`);
    }
    if (r.state === "error" && r.status === 409 && !dropValues) {
      setHolds(true);
      setProblem(sentenceOf(r));
    } else setProblem(sentenceOf(r));
  };
  return (
    <DrillModal title={`Delete the field ${field.label}?`} subtitle={field.table} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-dialog="delete-field">
        <ReasonField />
        {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          {holds ? (
            <Button size="sm" variant="solid" tone="err" loading={busy} onClick={() => go(true)}>
              Delete and drop its values
            </Button>
          ) : (
            <Button size="sm" variant="solid" tone="err" loading={busy} onClick={() => go(false)}>
              Delete
            </Button>
          )}
        </span>
      </div>
    </DrillModal>
  );
}

/** Change a field's label, required flag or choices. Its name and type are fixed; a choice still in use cannot be removed (the service says so). */
function EditField({ field, onClose, onDone }: { field: CustomField; onClose: () => void; onDone: (text: string) => void }) {
  const { reason, used } = useReason();
  const [label, setLabel] = useState(field.label);
  const [required, setRequired] = useState(field.required);
  const [choices, setChoices] = useState((field.choices ?? []).join(", "));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const patch = fieldPatch(field, { label, required, choices: field.type === "choice" ? choicesOf(choices) : null });
  const go = async () => {
    setBusy(true);
    setProblem("");
    const r = await changeField(field.id, { ...patch, version: field.version, reason });
    setBusy(false);
    if (r.state === "ok") {
      used();
      const waiting = pendingOf(r.data);
      return onDone(waiting ? sentText(waiting) : `Changed the field ${field.name}.`);
    }
    setProblem(sentenceOf(r));
  };
  return (
    <DrillModal title={`Edit the field ${field.name}`} subtitle={`${field.table} · ${TYPE_LABEL[field.type] ?? field.type}`} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-dialog="edit-field">
        <Field label="Label">
          <Input value={label} onChange={setLabel} aria-label="Field label" />
        </Field>
        {field.type === "choice" && (
          <Field label="Choices" hint="Separated by commas.">
            <Input value={choices} onChange={setChoices} aria-label="Field choices" />
          </Field>
        )}
        <Checkbox label="Required" checked={required} onChange={setRequired} />
        <ReasonField />
        {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" loading={busy} disabled={!Object.keys(patch).length || !label.trim()} onClick={go}>
            Save
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
