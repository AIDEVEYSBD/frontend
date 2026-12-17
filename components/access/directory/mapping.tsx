"use client";

import { useState } from "react";
import { Button, Mono, Tag } from "../../ui";
import { Checkbox, Field, Input } from "../../forms";
import { Pick } from "../../select";
import { DrillModal } from "../../drill";
import {
  saveDirectoryMapping,
  sampleDirectoryCensus,
  unavailableText,
  type CensusItem,
  type DirectoryCensus,
  type DirectoryMapping,
  type MappingEntry,
  type Read,
} from "@/lib/api/access-ui";
import { whenText } from "@/lib/lifecycle";
import { Answered, Problem } from "../parts";
import { ReasonField, useReason } from "../editor/reason";

/**
 * Directory -> Attribute mapping (api/directory.md `GET|PUT /api/directory/mapping`, `GET /api/directory/attributes`,
 * `POST /api/directory/attributes/sample`): which Entra attribute fills each scope type, its parent type, and whether a change
 * flags a mover. Beside each row, how many synced users carry a value, as the service counted (unknown is "unknown", never 0).
 * The deployment's ENTRA_SYNC_MAP is a seed, not ABB's mapping (OQ21): the page says where the mapping in force came from.
 */
export function MappingCard({
  read,
  census,
  onSaved,
}: {
  read: Read<DirectoryMapping> | null;
  census: Read<DirectoryCensus> | null;
  onSaved: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const m = read?.state === "ok" ? read.data : null;
  const counted = census?.state === "ok" ? census.data : null;
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface px-5 py-4 elev-1" data-directory-mapping>
      <header className="flex flex-wrap items-center gap-3">
        <h2 className="text-[14px] font-semibold text-fg">Attribute mapping</h2>
        {m && <span className="text-[11.5px] text-faint" data-mapping-source>{sourceText(m)}</span>}
        <span className="grow" />
        <Button
          size="sm"
          variant="solid"
          tone="ink"
          permission="iam"
          disabled={!m}
          title={read?.state === "unavailable" ? unavailableText(read) : undefined}
          onClick={() => setEditing(true)}
        >
          Edit mapping
        </Button>
      </header>
      <Answered read={read} what="The attribute mapping could not be read" compact>
        {(d) => <MappingTable mapping={d.mapping} census={counted} />}
      </Answered>
      {census && census.state !== "ok" && (
        <span className="text-[12px] text-dim" data-census-unread>
          {census.state === "unavailable" ? unavailableText(census) : `Counts could not be read: ${census.message}`}
        </span>
      )}
      {editing && m && (
        <MappingDialog
          current={m}
          onClose={() => setEditing(false)}
          onSaved={(saved) => {
            setEditing(false);
            onSaved(`Mapping saved (version ${saved.version}). The next round refills each person's Entra attributes; nobody is flagged by the change.`);
          }}
        />
      )}
    </section>
  );
}

/** Where the mapping in force came from, in one short line. */
export function sourceText(m: DirectoryMapping): string {
  return m.source === "setting"
    ? "From the deployment's ENTRA_SYNC_MAP: a starting point; check the counts against your directory before relying on it."
    : `Saved here${m.saved_at ? ` ${whenText(m.saved_at)}` : ""} (version ${m.version}).`;
}

/** Users carrying a value at `path`: the count as answered, "unknown" when the census does not say. Never 0 for unknown. */
export function carryingText(census: DirectoryCensus | null, path: string): string {
  const item: CensusItem | undefined = census?.items.find((i) => i.path === path);
  if (!item || item.carrying === null) return "unknown";
  const of = census?.users === null || census?.users === undefined ? "" : ` of ${census.users}`;
  return `${item.carrying}${of}`;
}

export function MappingTable({ mapping, census }: { mapping: Record<string, MappingEntry>; census: DirectoryCensus | null }) {
  const rows = Object.entries(mapping);
  if (!rows.length) return <p className="text-[12.5px] text-dim">No attribute is mapped. Edit the mapping to fill scope types from Entra.</p>;
  return (
    <table className="w-full text-left text-[12.5px]" data-mapping-rows>
      <thead className="text-[11px] tracking-wide text-faint uppercase">
        <tr>
          <th className="py-1.5 pr-3 font-medium">Scope type</th>
          <th className="py-1.5 pr-3 font-medium">Entra attribute</th>
          <th className="py-1.5 pr-3 font-medium">Parent</th>
          <th className="py-1.5 pr-3 font-medium">Flags movers</th>
          <th className="py-1.5 font-medium">Users with a value</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([key, e]) => (
          <tr key={key} className="border-t border-line" data-mapping-row={key}>
            <td className="py-1.5 pr-3 font-medium text-fg">{key}</td>
            <td className="py-1.5 pr-3"><Mono className="text-[11.5px]">{e.from}</Mono></td>
            <td className="py-1.5 pr-3 text-dim">{e.parent ?? "—"}</td>
            <td className="py-1.5 pr-3">{e.move ? <Tag tone="warn">yes</Tag> : <span className="text-dim">no</span>}</td>
            <td className="py-1.5 font-mono text-[11.5px]" data-carrying={key}>{carryingText(census, e.from)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Row = { key: string; from: string; parent: string; move: boolean };

const rowsOf = (m: Record<string, MappingEntry>): Row[] => Object.entries(m).map(([key, e]) => ({ key, from: e.from, parent: e.parent ?? "", move: e.move }));

/** The rows as the service takes them; a row with neither key nor attribute is dropped, anything else is sent for the service to judge. */
export function mappingFromRows(rows: Row[]): Record<string, MappingEntry> {
  const out: Record<string, MappingEntry> = {};
  for (const r of rows) {
    if (!r.key.trim() && !r.from.trim()) continue;
    out[r.key.trim()] = { from: r.from.trim(), parent: r.parent || null, move: r.move };
  }
  return out;
}

/** Edit the mapping: rows, a sample read from Graph with the draft, and Save with a reason. The service's sentence is shown as it said it. */
export function MappingDialog({ current, onClose, onSaved }: { current: DirectoryMapping; onClose: () => void; onSaved: (m: DirectoryMapping) => void }) {
  const { reason, used } = useReason();
  const [rows, setRows] = useState<Row[]>(() => rowsOf(current.mapping));
  const [busy, setBusy] = useState<"" | "save" | "sample">("");
  const [problem, setProblem] = useState("");
  const [sample, setSample] = useState<DirectoryCensus | null>(null);
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const failed = (r: Exclude<Read<unknown>, { state: "ok" }>) => setProblem(r.state === "unavailable" ? unavailableText(r) : r.message);
  const save = async () => {
    setBusy("save");
    setProblem("");
    const r = await saveDirectoryMapping(mappingFromRows(rows), current.version, reason);
    setBusy("");
    if (r.state === "ok") {
      used();
      onSaved(r.data);
    } else failed(r);
  };
  const trySample = async () => {
    setBusy("sample");
    setProblem("");
    const r = await sampleDirectoryCensus(mappingFromRows(rows));
    setBusy("");
    if (r.state === "ok") setSample(r.data);
    else failed(r);
  };
  return (
    <DrillModal title="Edit the attribute mapping" subtitle="Scope type ← Entra attribute. The sync never changes grants." size="lg" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-[1fr_1.6fr_1fr_auto_auto] items-end gap-2" data-edit-row={i}>
            <Field label="Scope type">
              <Input value={r.key} onChange={(v) => set(i, { key: v })} mono aria-label={`Scope type ${i + 1}`} />
            </Field>
            <Field label="Entra attribute">
              <Input value={r.from} onChange={(v) => set(i, { from: v })} mono placeholder="usageLocation" aria-label={`Entra attribute ${i + 1}`} />
            </Field>
            <Field label="Parent">
              <Pick
                value={r.parent}
                onChange={(v) => set(i, { parent: v })}
                options={[{ value: "", label: "none" }, ...rows.filter((o, j) => j !== i && o.key.trim()).map((o) => ({ value: o.key.trim(), label: o.key.trim() }))]}
                aria-label={`Parent ${i + 1}`}
              />
            </Field>
            <span className="pb-2"><Checkbox label="Flags movers" checked={r.move} onChange={(on) => set(i, { move: on })} /></span>
            <Button size="sm" variant="solid" tone="err" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} aria-label={`Remove row ${i + 1}`}>
              Remove
            </Button>
          </div>
        ))}
        <span className="flex flex-wrap gap-2">
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setRows((rs) => [...rs, { key: "", from: "", parent: "", move: false }])}>
            Add row
          </Button>
          <Button size="sm" variant="solid" tone="neutral" permission="iam" loading={busy === "sample"} disabled={busy !== ""} onClick={trySample}>
            Try on a sample
          </Button>
        </span>
        {sample && (
          <div className="flex flex-col gap-1 rounded-md border border-line px-3 py-2 text-[12px]" data-sample>
            <span className="text-dim">A live sample of {sample.users ?? "unknown"} users from Entra:</span>
            {mappingEntries(rows).map(([key, from]) => (
              <span key={key} className="font-mono text-[11.5px]">
                {key} ← {from}: {carryingText(sample, from)}
              </span>
            ))}
          </div>
        )}
        <ReasonField />
        {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy !== ""} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="iam" loading={busy === "save"} disabled={busy !== ""} onClick={save}>
            Save mapping
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}

const mappingEntries = (rows: Row[]): [string, string][] => rows.filter((r) => r.key.trim() && r.from.trim()).map((r) => [r.key.trim(), r.from.trim()]);
