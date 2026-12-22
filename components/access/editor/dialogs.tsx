"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button, Mono, Tag } from "../../ui";
import { Checkbox, Field, Input } from "../../forms";
import { Pick } from "../../select";
import { DrillModal } from "../../drill";
import { CopyButton } from "../../code";
import {
  changeRow,
  createField,
  createRow,
  deleteRow,
  importOf,
  importRows,
  downloadWorkbookTemplate,
  sendWorkbook,
  workbookOf,
  type WorkbookResult,
  pendingOf,
  readRowHistory,
  referencesOf,
  sentenceOf,
  type EditorRow,
  type EditorTable,
  type HistoryEntry,
  type ImportResult,
  type Read,
  type References,
} from "@/lib/api/access-ui";
import { Answered, Problem } from "../parts";
import { sentText } from "../logic";
import { canApply, changedKeys, fieldTables, formatCell, importCounts, isGrantScopes, referencesLine, rowLabel, startKind, type ColumnKind } from "./logic";
import { ReasonField, useReason } from "./reason";
import { saveDownload } from "../sso/sheet";
import { Button as KitButton } from "../../kit/primitives";

export const TEMPLATE_FILE = "Saros - access and SSO template.xlsx";

/**
 * "Download template": the blank access workbook, fetched through the console's client so a refusal is said in words (next to
 * the button), never saved as the file.
 */
export function TemplateDownload({ disabled = false, variant = "secondary", h = 32, label = "Download template" }: {
  disabled?: boolean;
  variant?: "secondary" | "ghost";
  h?: 28 | 32;
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const get = async () => {
    setBusy(true);
    setProblem("");
    const r = await downloadWorkbookTemplate();
    setBusy(false);
    if (r.state === "ok") saveDownload(r.data, TEMPLATE_FILE);
    else setProblem(`The template could not be downloaded: ${sentenceOf(r)}`);
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <KitButton variant={variant} h={h} disabled={disabled || busy} onClick={get} data-action="download-template">
        {busy ? "Downloading…" : label}
      </KitButton>
      {problem && <span role="alert" className="text-[11.5px] text-err">{problem}</span>}
    </span>
  );
}

/** The blank workbook saved to the person's computer; answers what went wrong, or null. For a menu entry. */
export async function downloadTemplate(): Promise<string | null> {
  const r = await downloadWorkbookTemplate();
  if (r.state !== "ok") return `The template could not be downloaded: ${sentenceOf(r)}`;
  saveDownload(r.data, TEMPLATE_FILE);
  return null;
}

/** Cancel (secondary) and the dialog's action. */
function Footer({ busy, onClose, children }: { busy: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <span className="flex flex-wrap items-center justify-end gap-2">
      <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
        Cancel
      </Button>
      {children}
    </span>
  );
}

/** Run a write with the page's reason; on success remember the reason and hand the answer on. */
function useWrite() {
  const { reason, used } = useReason();
  const [busy, setBusy] = useState(false);
  const run = async <T,>(fn: (reason: string) => Promise<Read<T>>): Promise<Read<T>> => {
    setBusy(true);
    const r = await fn(reason);
    setBusy(false);
    if (r.state === "ok") used();
    return r;
  };
  return { busy, run };
}

/* ═══════════════════ delete, or retire when referenced ═══════════════════ */

/**
 * Delete a row. A row something still references is refused with the counts; the dialog then offers Retire: the row
 * leaves pickers and new grants, and grants that use it keep working until revoked.
 */
export function DeleteDialog({ table, row, onClose, onDone }: { table: EditorTable; row: EditorRow; onClose: () => void; onDone: (text: string) => void }) {
  const { busy, run } = useWrite();
  const [refs, setRefs] = useState<References | null>(null);
  const [problem, setProblem] = useState("");
  const name = rowLabel(row.values, row.id);
  const go = async (retire: boolean) => {
    setProblem("");
    const r = await run((reason) => deleteRow(table.name, row.id, { version: row.version, reason, retire }));
    if (r.state === "ok") {
      const waiting = pendingOf(r.data);
      return onDone(waiting ? sentText(waiting) : retire ? `Retired ${name}.` : `Deleted ${name}.`);
    }
    const counts = referencesOf(r);
    if (counts && !retire) setRefs(counts);
    else setProblem(sentenceOf(r));
  };
  return (
    <DrillModal title={refs ? `${name} is still in use` : `Delete ${name}?`} subtitle={table.label} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-dialog="delete">
        {refs ? (
          <>
            <p className="text-[12.5px] text-fg" data-references>
              Referenced by {referencesLine(refs) || "other rows"}.
            </p>
            <p className="text-[11.5px] text-faint">Retire hides it from pickers and new grants; grants that use it keep working until revoked.</p>
          </>
        ) : (
          <p className="text-[12.5px] text-dim">
            {isGrantScopes(table)
              ? "Deleting reissues the grant: the old one is revoked and a new one made without this scope."
              : "The row is removed. A row other records still use is refused, and can be retired instead."}
          </p>
        )}
        <ReasonField />
        {problem && <Problem message={problem} />}
        <Footer busy={busy} onClose={onClose}>
          {refs ? (
            <Button size="sm" variant="solid" tone="err" loading={busy} disabled={!table.ops.includes("retire")} title={table.ops.includes("retire") ? undefined : "The service does not let you retire rows here."} onClick={() => go(true)}>
              Retire
            </Button>
          ) : (
            <Button size="sm" variant="solid" tone="err" loading={busy} onClick={() => go(false)}>
              Delete
            </Button>
          )}
        </Footer>
      </div>
    </DrillModal>
  );
}

/** Revoke a grant (`revoked: true` with the write's reason): grants are never deleted, so their history stays. */
export function RevokeDialog({ table, row, onClose, onDone }: { table: EditorTable; row: EditorRow; onClose: () => void; onDone: (text: string) => void }) {
  const { reason } = useReason();
  const { busy, run } = useWrite();
  const [problem, setProblem] = useState("");
  return (
    <DrillModal title="Revoke this grant?" subtitle="It stops at once; the grant stays in the history." size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <ReasonField />
        {problem && <Problem message={problem} />}
        <Footer busy={busy} onClose={onClose}>
          <Button
            size="sm"
            variant="solid"
            tone="err"
            loading={busy}
            disabled={!reason.trim()}
            title={reason.trim() ? undefined : "A revocation needs a reason."}
            onClick={async () => {
              const r = await run((why) => changeRow(table.name, row.id, { values: { revoked: true }, version: row.version, reason: why }));
              if (r.state === "ok") onDone("Revoked the grant.");
              else setProblem(sentenceOf(r));
            }}
          >
            Revoke
          </Button>
        </Footer>
      </div>
    </DrillModal>
  );
}

/* ═══════════════════ history ═══════════════════ */

function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "\u2014";
  return typeof v === "object" ? JSON.stringify(v) : formatCell(v, "text");
}

/** A row's changes from the audit trail: who, when, before and after, and the reason given. */
export function HistoryDialog({ table, row, onClose }: { table: EditorTable; row: EditorRow; onClose: () => void }) {
  const [read, setRead] = useState<Read<HistoryEntry[]> | null>(null);
  useEffect(() => {
    let live = true;
    readRowHistory(table.name, row.id).then((r) => live && setRead(r));
    return () => {
      live = false;
    };
  }, [table.name, row.id]);
  return (
    <DrillModal title={`History of ${rowLabel(row.values, row.id)}`} subtitle={`${table.label}, from the audit trail`} size="lg" count={read?.state === "ok" ? read.data.length : undefined} onClose={onClose}>
      <div className="p-4" data-dialog="history">
        <Answered read={read} what="The history could not be read" compact>
          {(entries) =>
            !entries.length ? (
              <p className="text-[12px] text-dim">No change of this row is in the audit trail.</p>
            ) : (
              <table className="w-full border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-line text-left text-[10.5px] text-faint">
                    <th className="py-1.5 pr-3 font-medium">When</th>
                    <th className="py-1.5 pr-3 font-medium">Who</th>
                    <th className="py-1.5 pr-3 font-medium">Change</th>
                    <th className="py-1.5 pr-3 font-medium">Before → after</th>
                    <th className="py-1.5 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e, i) => (
                    <tr key={i} className="border-b border-line align-top last:border-0">
                      <td className="tnum py-1.5 pr-3 whitespace-nowrap text-dim" title={e.at ?? undefined}>
                        {e.at ? new Date(e.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "unknown"}
                      </td>
                      <td className="py-1.5 pr-3 text-fg">{e.who ?? "unknown"}</td>
                      <td className="py-1.5 pr-3 text-fg">{e.action ?? "changed"}</td>
                      <td className="py-1.5 pr-3">
                        <span className="flex flex-col gap-0.5">
                          {changedKeys(e.before, e.after).map((k) => (
                            <span key={k} className="text-[11.5px]">
                              <Mono className="text-[11px] text-faint">{k}</Mono> <span className="text-dim">{show(e.before?.[k])}</span> → <span className="text-fg">{show(e.after?.[k])}</span>
                            </span>
                          ))}
                        </span>
                      </td>
                      <td className="py-1.5">{e.reason ? <Mono className="text-[11px]">{e.reason}</Mono> : <span className="text-[11px] text-faint">none given</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          }
        </Answered>
      </div>
    </DrillModal>
  );
}

/* ═══════════════════ the access and SSO workbook ═══════════════════ */

const WB_COLUMNS: { key: string; label: string }[] = [
  { key: "made", label: "New" },
  { key: "moved", label: "Moved" },
  { key: "retired", label: "Retired" },
  { key: "unchanged", label: "Already there" },
  { key: "not applied", label: "Not applied" },
];

/** Upload the access workbook, preview what it makes, then send it all for one second administrator's approval. */
export function WorkbookDialog({ onClose, onDone }: { onClose: () => void; onDone: (text: string) => void }) {
  const { busy, run } = useWrite();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<WorkbookResult | null>(null);
  const [sent, setSent] = useState<WorkbookResult | null>(null);
  const [problem, setProblem] = useState("");
  const send = async (dryRun: boolean) => {
    if (!file) return;
    setProblem("");
    const r = await run((reason) => sendWorkbook(file, { dryRun, reason }));
    if (r.state === "ok") {
      if (dryRun) return setPreview(r.data);
      if (r.data.nothing) return onDone("Nothing to import: everything in the workbook is already in Saros.");
      return setSent(r.data);
    }
    const refused = workbookOf(r);
    if (refused) setPreview(refused);
    setProblem(refused ? `Nothing was sent: ${refused.problems.length} row(s) to fix.` : sentenceOf(r));
  };
  if (sent) {
    return (
      <DrillModal title="Workbook sent for approval" subtitle="A second administrator approves it under Approvals." size="lg" onClose={() => onDone(sentText(sent.pending ?? "not named"))}>
        <div className="flex flex-col gap-3 p-4" data-dialog="workbook-sent">
          <p className="text-[12.5px]">{sentText(sent.pending ?? "not named")}</p>
          {sent.clients.some((c) => c.clientSecret) && (
            <section className="flex flex-col gap-2">
              <span className="text-[11.5px] font-medium">Sign-in client secrets: shown once, give each to its app team.</span>
              {sent.clients.map((c) => (
                <div key={c.clientId} className="flex flex-wrap items-center gap-2 rounded-md border border-line px-3 py-2 text-[11.5px]">
                  <span className="font-medium">{c.app}</span>
                  <Mono className="text-[11px]">{c.clientId}</Mono>
                  <CopyButton text={c.clientId} label="Copy id" />
                  {c.clientSecret && <CopyButton text={c.clientSecret} label="Copy secret" />}
                </div>
              ))}
            </section>
          )}
          <span className="flex justify-end">
            <Button size="sm" variant="solid" tone="ink" onClick={() => onDone(sentText(sent.pending ?? "not named"))}>
              Done
            </Button>
          </span>
        </div>
      </DrillModal>
    );
  }
  const sheets = preview ? Object.keys(preview.summary) : [];
  return (
    <DrillModal title="Import the access workbook" subtitle="Preview first; the import waits for a second administrator." size="lg" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-dialog="workbook">
        <div className="flex flex-wrap items-center gap-3">
          <label className="focusable inline-flex h-7 cursor-pointer items-center rounded-sm border border-transparent bg-raise px-2.5 text-[12px] font-medium text-fg hover:brightness-[1.08]">
            Choose the workbook
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              aria-label="Access workbook"
              onChange={(e) => {
                setPreview(null);
                setProblem("");
                setFile(e.target.files?.[0] ?? null);
              }}
            />
          </label>
          {file ? <Mono className="text-[11.5px]">{file.name}</Mono> : <span className="text-[11.5px] text-faint">No file chosen.</span>}
          <span className="ml-auto">
            <TemplateDownload variant="ghost" h={28} label="Download the blank template" />
          </span>
        </div>
        <ReasonField />
        {preview && (
          <section className="flex flex-col gap-2" data-workbook-preview>
            <span className="flex flex-wrap gap-2 text-[11.5px]">
              <Tag tone="ok">{preview.grants.rows} grants</Tag>
              <Tag tone={preview.grants.everywhere ? "run" : "neutral"}>{preview.grants.everywhere} everywhere</Tag>
              <Tag tone={preview.grants.sarosRoles ? "run" : "neutral"}>{preview.grants.sarosRoles} Saros roles</Tag>
              <Tag tone={preview.problems.length ? "err" : "neutral"}>{preview.problems.length} to fix</Tag>
            </span>
            {sheets.length > 0 && (
              <div className="overflow-auto rounded-md border border-line">
                <table className="w-full border-collapse text-[11.5px]">
                  <thead className="bg-surface">
                    <tr className="border-b border-line text-left text-[10.5px] text-faint">
                      <th className="px-3 py-1.5 font-medium">Sheet</th>
                      {WB_COLUMNS.map((c) => (
                        <th key={c.key} className="px-3 py-1.5 text-right font-medium">
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sheets.map((s) => (
                      <tr key={s} className="border-b border-line last:border-0">
                        <td className="px-3 py-1.5">{s}</td>
                        {WB_COLUMNS.map((c) => (
                          <td key={c.key} className="tnum px-3 py-1.5 text-right">
                            {preview.summary[s][c.key] ?? 0}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {preview.problems.length > 0 && (
              <div className="max-h-[240px] overflow-auto rounded-md border border-err/40" data-workbook-problems>
                <table className="w-full border-collapse text-[11.5px]">
                  <tbody>
                    {preview.problems.map((p, i) => (
                      <tr key={i} className="border-b border-line align-top last:border-0">
                        <td className="px-3 py-1.5 whitespace-nowrap">{p.sheet}</td>
                        <td className="tnum px-3 py-1.5 text-dim">{p.line ?? ""}</td>
                        <td className="px-3 py-1.5 text-err">{p.problem}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {preview.notes.map((n, i) => (
              <span key={i} className="text-[11.5px] text-dim">
                {n}.
              </span>
            ))}
            {preview.notApplied.length > 0 && (
              <span className="flex flex-col text-[11.5px] text-dim">
                {preview.notApplied.map((n, i) => (
                  <span key={i}>
                    Not applied: <Mono className="text-[11px]">{n.ref}</Mono> ({n.why})
                  </span>
                ))}
              </span>
            )}
          </section>
        )}
        {problem && <Problem message={problem} />}
        <Footer busy={busy} onClose={onClose}>
          <Button size="sm" variant="solid" tone="neutral" loading={busy && !preview} disabled={!file} onClick={() => send(true)}>
            Preview
          </Button>
          <Button size="sm" variant="solid" tone="ink" loading={busy && Boolean(preview)} disabled={!preview || preview.problems.length > 0} onClick={() => send(false)}>
            Send for approval
          </Button>
        </Footer>
      </div>
    </DrillModal>
  );
}

/* ═══════════════════ CSV import ═══════════════════ */

const OP_TONE: Record<string, "ok" | "run" | "neutral" | "err"> = { create: "ok", update: "run", unchanged: "neutral", error: "err" };

/** Upload a CSV, see the per-row diff from a dry run, then apply it all at once (or nothing, if any row fails). */
export function ImportDialog({ table, onClose, onDone }: { table: EditorTable; onClose: () => void; onDone: (text: string) => void }) {
  const { busy, run } = useWrite();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [problem, setProblem] = useState("");
  const dry = async () => {
    if (!file) return;
    setProblem("");
    const r = await run((reason) => importRows(table.name, file.text, { dryRun: true, reason }));
    if (r.state === "ok") setPreview(r.data);
    else setProblem(sentenceOf(r));
  };
  const apply = async () => {
    if (!file) return;
    setProblem("");
    const r = await run((reason) => importRows(table.name, file.text, { dryRun: false, reason }));
    if (r.state !== "ok") {
      const refused = importOf(r);
      if (refused) setPreview(refused);
      return setProblem(refused ? `Nothing was applied: ${sentenceOf(r)}` : sentenceOf(r));
    }
    const c = importCounts(r.data.lines);
    if (r.data.pending) return onDone(`${sentText(r.data.pending)} ${c.create} to create, ${c.update} to update in ${table.label}.`);
    if (r.data.applied === false) return setProblem("The service did not apply the change set.");
    onDone(`Imported into ${table.label}: ${c.create} created, ${c.update} updated.`);
  };
  const counts = preview ? importCounts(preview.lines) : null;
  return (
    <DrillModal title={`Import CSV into ${table.label}`} subtitle="A dry run first; applying is all or nothing." size="lg" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-dialog="import">
        <div className="flex flex-wrap items-center gap-3">
          <label className="focusable inline-flex h-7 cursor-pointer items-center rounded-sm border border-transparent bg-raise px-2.5 text-[12px] font-medium text-fg hover:brightness-[1.08]">
            Choose a CSV file
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              aria-label="CSV file"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                setPreview(null);
                setProblem("");
                setFile(f ? { name: f.name, text: await f.text() } : null);
              }}
            />
          </label>
          {file ? <Mono className="text-[11.5px]">{file.name}</Mono> : <span className="text-[11.5px] text-faint">No file chosen.</span>}
        </div>
        <ReasonField />
        {preview && counts && (
          <section className="flex flex-col gap-2" data-import-preview>
            <span className="flex flex-wrap gap-2 text-[11.5px]">
              <Tag tone="ok">{counts.create} to create</Tag>
              <Tag tone="run">{counts.update} to update</Tag>
              <Tag>{counts.unchanged} unchanged</Tag>
              <Tag tone={counts.error ? "err" : "neutral"}>{counts.error} in error</Tag>
            </span>
            <div className="max-h-[320px] overflow-auto rounded-md border border-line">
              <table className="w-full border-collapse text-[11.5px]">
                <thead className="sticky top-0 bg-surface">
                  <tr className="border-b border-line text-left text-[10.5px] text-faint">
                    <th className="px-3 py-1.5 font-medium">Line</th>
                    <th className="px-3 py-1.5 font-medium">Outcome</th>
                    <th className="px-3 py-1.5 font-medium">Row</th>
                    <th className="px-3 py-1.5 font-medium">Changes or errors</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.lines.map((l, i) => {
                    const bad = l.op === "error" || l.errors.length > 0;
                    return (
                      <tr key={i} className={`border-b border-line align-top last:border-0 ${bad ? "bg-err/10" : ""}`} data-op={bad ? "error" : l.op}>
                        <td className="tnum px-3 py-1.5 text-dim">{l.line ?? i + 1}</td>
                        <td className="px-3 py-1.5">
                          <Tag tone={OP_TONE[bad ? "error" : l.op] ?? "neutral"}>{bad ? "error" : l.op}</Tag>
                        </td>
                        <td className="px-3 py-1.5">{l.id && l.op !== "create" ? <Mono className="text-[11px]">{l.id}</Mono> : <span className="text-faint">new</span>}</td>
                        <td className="px-3 py-1.5">
                          {bad ? (
                            <span className="flex flex-col text-err">
                              {l.errors.map((e, j) => (
                                <span key={j}>{e}</span>
                              ))}
                            </span>
                          ) : (
                            <span className="flex flex-col">
                              {l.changes.map((c) => (
                                <span key={c.column}>
                                  <Mono className="text-[11px] text-faint">{c.column}</Mono> <span className="text-dim">{show(c.before)}</span> → {show(c.after)}
                                </span>
                              ))}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {counts.error > 0 && <p className="text-[11.5px] text-err">Nothing is applied while any row fails: fix those rows and preview again.</p>}
          </section>
        )}
        {problem && <Problem message={problem} />}
        <Footer busy={busy} onClose={onClose}>
          <Button size="sm" variant="solid" tone="neutral" loading={busy && !preview} disabled={!file} onClick={dry}>
            Preview
          </Button>
          <Button size="sm" variant="solid" tone="ink" loading={busy && Boolean(preview)} disabled={!preview || !canApply(preview.lines)} onClick={apply}>
            Apply
          </Button>
        </Footer>
      </div>
    </DrillModal>
  );
}

/* ═══════════════════ add a column ═══════════════════ */

const FIELD_TYPES = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "date", label: "Date" },
  { value: "boolean", label: "Yes / no" },
  { value: "choice", label: "Choice list" },
] as const;

/**
 * Add a column: a new scope type (a dimension of the scopes grid and of grant scoping: it changes access) or a new
 * custom field (descriptive only). No table's schema changes.
 */
export function AddColumnDialog({
  tables,
  current,
  kind: asked = null,
  onClose,
  onDone,
}: {
  tables: readonly EditorTable[];
  current: EditorTable | null;
  /** The kind the opening button asked for; without it the dialog starts from the current table. */
  kind?: ColumnKind | null;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const scopeTypes = tables.find((t) => /(^|_)scope_types$/.test(t.name)) ?? null;
  const takes = fieldTables(tables);
  const fieldsT = tables.find((t) => t.name === "fields") ?? null;
  const withFields = fieldsT && fieldsT.ops.includes("create") ? tables.filter((t) => takes.includes(t.name)) : [];
  const [kind, setKind] = useState<ColumnKind>(startKind(asked, current?.name ?? null, takes));
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [table, setTable] = useState(current && takes.includes(current.name) ? current.name : (withFields[0]?.name ?? ""));
  const [type, setType] = useState<string>("text");
  const [choices, setChoices] = useState("");
  const [required, setRequired] = useState(false);
  const [problem, setProblem] = useState("");
  const { busy, run } = useWrite();
  const go = async () => {
    setProblem("");
    const r =
      kind === "scope"
        ? await run((reason) => createRow((scopeTypes as EditorTable).name, { values: label.trim() ? { name: name.trim(), label: label.trim() } : { name: name.trim() }, reason }))
        : await run((reason) =>
            createField({
              table,
              name: name.trim(),
              ...(label.trim() ? { label: label.trim() } : {}),
              type,
              ...(type === "choice" ? { choices: choices.split(",").map((c) => c.trim()).filter(Boolean) } : {}),
              required,
              ...(reason.trim() ? { reason: reason.trim() } : {}),
            }),
          );
    if (r.state === "ok") {
      const waiting = pendingOf(r.data);
      onDone(waiting ? sentText(waiting) : kind === "scope" ? `Added the scope type ${name.trim()}.` : `Added the field ${name.trim()} to ${table}.`);
    }
    else setProblem(sentenceOf(r));
  };
  const blocked = kind === "scope" ? !scopeTypes || !scopeTypes.ops.includes("create") : !withFields.length;
  return (
    <DrillModal title="Add column" size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-dialog="add-column">
        <div role="radiogroup" aria-label="Kind of column" className="inline-flex w-fit items-center gap-px rounded-md border border-line bg-raise p-px">
          {(
            [
              ["scope", "New scope type"],
              ["field", "New custom field"],
            ] as const
          ).map(([k, text]) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => setKind(k)}
              className={`focusable cursor-pointer rounded-sm px-2.5 py-1 text-[12.5px] ${kind === k ? "bg-ink font-medium text-on-ink" : "bg-raise text-dim"}`}
            >
              {text}
            </button>
          ))}
        </div>
        <p className="text-[11.5px] text-faint">{kind === "scope" ? "A scope type changes who can see what." : "A custom field is descriptive only and never used in an access decision."}</p>
        {kind === "scope" && !scopeTypes && <Problem message="The service lists no scope type table." />}
        {kind === "field" && !withFields.length && <Problem message="No table here takes custom fields you may change." />}
        {kind === "field" && withFields.length > 0 && (
          <Field label="Table">
            <Pick size="md" value={table} onChange={setTable} options={withFields.map((t) => ({ value: t.name, label: t.label }))} aria-label="Table" />
          </Field>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input value={name} onChange={setName} placeholder={kind === "scope" ? "country" : "cost_centre"} mono aria-label="Column name" />
          </Field>
          <Field label="Label">
            <Input value={label} onChange={setLabel} placeholder={kind === "scope" ? "Country" : "Cost centre"} aria-label="Column label" />
          </Field>
        </div>
        {kind === "field" && (
          <div className="grid items-end gap-3 sm:grid-cols-2">
            <Field label="Type">
              <Pick size="md" value={type} onChange={setType} options={FIELD_TYPES.map((t) => ({ value: t.value, label: t.label }))} aria-label="Field type" />
            </Field>
            <Checkbox label="Required" checked={required} onChange={setRequired} />
            {type === "choice" && (
              <Field label="Choices" hint="Separated by commas.">
                <Input value={choices} onChange={setChoices} placeholder="low, medium, high" aria-label="Choices" />
              </Field>
            )}
          </div>
        )}
        <ReasonField />
        {problem && <Problem message={problem} />}
        <Footer busy={busy} onClose={onClose}>
          <Button size="sm" variant="solid" tone="ink" loading={busy} disabled={blocked || !name.trim() || (kind === "field" && type === "choice" && !choices.trim())} onClick={go}>
            Add column
          </Button>
        </Footer>
      </div>
    </DrillModal>
  );
}
