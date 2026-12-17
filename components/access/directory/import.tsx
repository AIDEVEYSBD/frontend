"use client";

import { useState } from "react";
import { Button, Mono } from "../../ui";
import { Checkbox, Field, Input } from "../../forms";
import { Pick } from "../../select";
import { DrillModal } from "../../drill";
import {
  applyDirectoryImport,
  previewDirectoryImport,
  unavailableText,
  type ImportApplied,
  type ImportChoices,
  type ImportPreview,
  type Read,
} from "@/lib/api/access-ui";
import { Problem } from "../parts";
import { ReasonField, useReason } from "../editor/reason";

/**
 * Directory -> Import scope values (api/directory.md `POST /api/directory/import/preview`, `POST /api/directory/import/apply`):
 * three steps in one modal. 1. Preview: the dry run, which writes nothing: new types and values with their parents, values Entra
 * shows under more than one parent (the administrator chooses), texts that cannot be a key (given one, or left out), and moves
 * (applied only when ticked). 2. Apply, against the preview's digest, with a reason. 3. The result. Nothing is ever deleted:
 * values Entra no longer shows are listed for information only, and no delete is offered.
 */
export function ImportDialog({ onClose, onApplied }: { onClose: () => void; onApplied: (text: string) => void }) {
  const { reason, used } = useReason();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<ImportChoices>({ parents: {}, keys: {}, moves: [] });
  const [done, setDone] = useState<ImportApplied | null>(null);
  const [busy, setBusy] = useState<"" | "preview" | "apply">("");
  const [problem, setProblem] = useState("");
  const failed = (r: Exclude<Read<unknown>, { state: "ok" }>) => setProblem(r.state === "unavailable" ? unavailableText(r) : r.message);
  const ask = async () => {
    setBusy("preview");
    setProblem("");
    const r = await previewDirectoryImport();
    setBusy("");
    if (r.state === "ok") {
      setPreview(r.data);
      setChoices({ parents: {}, keys: {}, moves: [] });
    } else failed(r);
  };
  const apply = async () => {
    if (!preview) return;
    setBusy("apply");
    setProblem("");
    const r = await applyDirectoryImport(preview, cleaned(choices), reason);
    setBusy("");
    if (r.state === "ok") {
      used();
      setDone(r.data);
      onApplied(appliedText(r.data));
    } else failed(r);
  };
  const off = applyOff(preview, choices);
  return (
    <DrillModal title="Import scope values from Entra" subtitle={done ? "3 · Result" : preview ? "2 · Review and apply" : "1 · Preview (writes nothing)"} size="lg" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-import-step={done ? "result" : preview ? "apply" : "preview"}>
        {done ? (
          <AppliedView a={done} />
        ) : preview ? (
          <PreviewView p={preview} choices={choices} onChoices={setChoices} />
        ) : (
          <p className="text-[12.5px] text-dim">Saros reads the mapped attributes of everyone it has synced and shows what it would create. Nothing changes until you apply.</p>
        )}
        {!done && preview && <ReasonField />}
        {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy !== ""} onClick={onClose}>
            {done ? "Close" : "Cancel"}
          </Button>
          {!done && (
            <Button size="sm" variant="solid" tone="neutral" permission="iam" loading={busy === "preview"} disabled={busy !== ""} onClick={ask}>
              {preview ? "Preview again" : "Preview"}
            </Button>
          )}
          {!done && (
            <Button size="sm" variant="solid" tone="ink" permission="iam" loading={busy === "apply"} disabled={busy !== "" || off !== null} title={off ?? undefined} onClick={apply}>
              Apply
            </Button>
          )}
        </span>
      </div>
    </DrillModal>
  );
}

/** Why Apply is off, or null: no preview yet, a preview no longer open, or an ambiguous value without a chosen parent. */
export function applyOff(p: ImportPreview | null, c: ImportChoices): string | null {
  if (!p) return "Preview first: Apply acts on a preview.";
  if (!p.open) return "This preview is no longer open; preview again.";
  const missing = p.ambiguous.filter((a) => !c.parents[a.value]);
  if (missing.length) return `Choose a parent for ${missing.map((a) => a.value).join(", ")}.`;
  return null;
}

/** Choices as the service takes them: blank keys dropped (those texts are left out). */
export function cleaned(c: ImportChoices): ImportChoices {
  return { parents: c.parents, keys: Object.fromEntries(Object.entries(c.keys).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()])), moves: c.moves };
}

export function appliedText(a: ImportApplied): string {
  const left = a.left_out.length ? `; ${a.left_out.length} left out` : "";
  return `Imported: ${a.created.length} values created, ${a.moved.length} moved${left}. Nothing was deleted.`;
}

export function PreviewView({ p, choices, onChoices }: { p: ImportPreview; choices: ImportChoices; onChoices: (c: ImportChoices) => void }) {
  const nothing = !p.values_new.length && !p.ambiguous.length && !p.not_importable.length && !p.moves.length;
  return (
    <div className="flex flex-col gap-3 text-[12.5px]" data-preview={p.id}>
      {nothing && <p className="text-dim">Entra shows nothing new: every mapped value is already a scope value.</p>}
      {p.types_new.length > 0 && <p>New scope types: {p.types_new.map((t) => <Mono key={t} className="mr-1 text-[11.5px]">{t}</Mono>)}</p>}
      {p.values_new.length > 0 && (
        <section data-values-new>
          <h3 className="mb-1 font-medium text-fg">New values ({p.values_new.length})</h3>
          <ul className="flex flex-col gap-0.5">
            {p.values_new.map((v) => (
              <li key={v.ref} className="font-mono text-[11.5px]">
                {v.ref}
                {v.parent ? ` under ${v.parent}` : ""} · {v.count} {v.count === 1 ? "person" : "people"}
              </li>
            ))}
          </ul>
        </section>
      )}
      {p.ambiguous.length > 0 && (
        <section data-ambiguous>
          <h3 className="mb-1 font-medium text-fg">Choose a parent</h3>
          {p.ambiguous.map((a) => (
            <Field key={a.ref} label={`${a.ref}: Entra shows it under more than one ${a.parent_type}`}>
              <Pick
                value={choices.parents[a.value] ?? ""}
                onChange={(v) => onChoices({ ...choices, parents: { ...choices.parents, [a.value]: v } })}
                options={[{ value: "", label: "Choose…" }, ...Object.entries(a.candidates).map(([value, n]) => ({ value, label: `${value} (${n} ${n === 1 ? "person" : "people"})` }))]}
                aria-label={`Parent of ${a.value}`}
              />
            </Field>
          ))}
        </section>
      )}
      {p.not_importable.length > 0 && (
        <section data-not-importable>
          <h3 className="mb-1 font-medium text-fg">Give a key, or leave out</h3>
          {p.not_importable.map((n) => (
            <Field key={`${n.type}:${n.text}`} label={`${n.type} “${n.text}” · ${n.reason}`}>
              <Input value={choices.keys[n.text] ?? ""} onChange={(v) => onChoices({ ...choices, keys: { ...choices.keys, [n.text]: v } })} mono placeholder="left out" aria-label={`Key for ${n.text}`} />
            </Field>
          ))}
        </section>
      )}
      {p.moves.length > 0 && (
        <section data-moves>
          <h3 className="mb-1 font-medium text-fg">Moves (only ticked ones move)</h3>
          {p.moves.map((m) => (
            <Checkbox
              key={m.ref}
              label={`${m.ref}: ${m.from ?? "no parent"} → ${m.to ?? "no parent"} (${m.count})`}
              checked={choices.moves.includes(m.ref)}
              onChange={(on) => onChoices({ ...choices, moves: on ? [...choices.moves, m.ref] : choices.moves.filter((x) => x !== m.ref) })}
            />
          ))}
        </section>
      )}
      {p.not_seen_in_entra.length > 0 && (
        <p className="text-dim" data-not-seen>
          {p.not_seen_in_entra.length} scope {p.not_seen_in_entra.length === 1 ? "value is" : "values are"} not seen in Entra; they stay as they are.
        </p>
      )}
    </div>
  );
}

function AppliedView({ a }: { a: ImportApplied }) {
  return (
    <div className="flex flex-col gap-2 text-[12.5px]" data-applied>
      <p className="font-medium text-fg">{appliedText(a)}</p>
      {a.created.length > 0 && <p className="font-mono text-[11.5px] text-dim">{a.created.join(", ")}</p>}
      {a.left_out.map((l) => (
        <p key={l.ref} className="text-dim">
          <Mono className="text-[11.5px]">{l.ref}</Mono> left out: {l.reason}
        </p>
      ))}
    </div>
  );
}
