"use client";

import { useState } from "react";
import { Button, Mono, Tag } from "../ui";
import { Field, Input } from "../forms";
import { Pick, PickMany } from "../select";
import { ReasonField, useReason } from "./editor/reason";
import { DrillModal } from "../drill";
import { createScope, createScopeType, readResourceScopes, readScopeTree, sentenceOf, setResourceScopes, type Read, type ScopeValue, type Scopes } from "@/lib/api/access-ui";
import { AccessPage, Answered, NotAvailable, Notice, Problem, useRead, writeOutcome } from "./parts";
import { flatten, scopeForest, scopePath } from "./logic";

/**
 * Scopes: the business scopes grants are limited to (region, country, domain, ...), as a tree. A grant at a value
 * holds at every value under it; a resource tagged with values is seen by grants covering them, and by global grants.
 * A value's parent is set when it is added; moving it is done in IAM › Access data. Additions and resource tags are modals.
 */

/** Record kinds people tag most (contracts/03 `resource_scopes`; `app` scopes an app's identity readers). The service takes any lower-case kind. */
const RESOURCE_KINDS = ["workload", "use_case", "app", "knowledge_store", "tool_server"] as const;

type Dialog = { kind: "type" } | { kind: "value"; parent: ScopeValue | null } | { kind: "tag" };

/** The disabled buttons' hover while the tree is not read: the one sentence every screen shows (door and status). */
export function offTitle(read: Read<unknown> | null): string | undefined {
  return read && read.state !== "ok" ? sentenceOf(read) : undefined;
}

export function ScopesView() {
  const { read, reload } = useRead(() => readScopeTree());
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const done = (text: string) => {
    setNotice({ tone: "ok", text });
    setDialog(null);
    reload();
  };
  const ready = read?.state === "ok";
  const off = offTitle(read);
  return (
    <AccessPage
      title="Scopes"
      line="A grant at a scope holds at every scope under it."
      actions={
        <>
          <Button size="sm" variant="solid" tone="neutral" permission="iam" disabled={!ready} title={off} onClick={() => setDialog({ kind: "tag" })}>
            Tag a resource
          </Button>
          <Button size="sm" variant="solid" tone="neutral" permission="iam" disabled={!ready} title={off} onClick={() => setDialog({ kind: "type" })}>
            Add scope type
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="iam" disabled={!ready || !read.data.types.length} title={ready && !read.data.types.length ? "Add a scope type first." : off} onClick={() => setDialog({ kind: "value", parent: null })}>
            Add scope
          </Button>
        </>
      }
    >
      <Notice notice={notice} onDismiss={() => setNotice(null)} />
      <Answered read={read} what="The scopes could not be read">
        {(s) => <ScopeTree scopes={s} onAddUnder={(parent) => setDialog({ kind: "value", parent })} />}
      </Answered>
      {ready && dialog?.kind === "type" && <TypeDialog onClose={() => setDialog(null)} onDone={done} />}
      {ready && dialog?.kind === "value" && <ValueDialog scopes={read.data} parent={dialog.parent} onClose={() => setDialog(null)} onDone={done} />}
      {ready && dialog?.kind === "tag" && <TagDialog scopes={read.data} onClose={() => setDialog(null)} onDone={done} />}
    </AccessPage>
  );
}

export function ScopeTree({ scopes, onAddUnder }: { scopes: Scopes; onAddUnder: (v: ScopeValue) => void }) {
  const { roots, broken } = scopeForest(scopes.values);
  const rows = flatten(roots);
  return (
    <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/40 px-4 py-2 text-[11px] text-faint">
        <span>Types:</span>
        {scopes.types.length ? scopes.types.map((t) => <Tag key={t.name}>{t.label ?? t.name}</Tag>) : <span>none yet</span>}
        <span className="grow" />
        <span>
          {scopes.values.length} value{scopes.values.length === 1 ? "" : "s"}
        </span>
      </div>
      {!rows.length && <p className="px-4 py-3 text-[12px] text-dim">No scope value is defined: every grant is global.</p>}
      {rows.map((n) => (
        <div key={n.value.id} className="flex items-center gap-2 border-b border-line py-1.5 pr-3 last:border-0" style={{ paddingLeft: 16 + n.depth * 20 }}>
          {n.depth > 0 && <span className="text-faint">└</span>}
          <span className="text-[12.5px] text-fg">{n.value.label ?? n.value.value}</span>
          <Mono className="text-[11px] text-faint">{n.value.ref}</Mono>
          {broken.includes(n.value.id) && <Tag tone="err">parent not in the list</Tag>}
          <span className="grow" />
          <Button size="sm" variant="solid" tone="neutral" permission="iam" onClick={() => onAddUnder(n.value)}>
            Add under
          </Button>
        </div>
      ))}
    </section>
  );
}

function Footer({ busy, onClose, onGo, go, disabled }: { busy: boolean; onClose: () => void; onGo: () => void; go: string; disabled?: boolean }) {
  return (
    <>
    <ReasonField />
    <span className="flex flex-wrap justify-end gap-2">
      <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
        Cancel
      </Button>
      <Button size="sm" variant="solid" tone="ink" permission="iam" loading={busy} disabled={disabled} onClick={onGo}>
        {go}
      </Button>
    </span>
    </>
  );
}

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

function TypeDialog({ onClose, onDone }: { onClose: () => void; onDone: (text: string) => void }) {
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const { busy, problem, send, reason } = useSend(onDone);
  return (
    <DrillModal title="Add scope type" size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input value={name} onChange={setName} placeholder="country" mono />
          </Field>
          <Field label="Label">
            <Input value={label} onChange={setLabel} placeholder="Country" />
          </Field>
        </div>
        {problem && <Problem message={problem} />}
        <Footer busy={busy} onClose={onClose} go="Add type" disabled={!name.trim()} onGo={() => send(() => createScopeType(label.trim() ? { name: name.trim(), label: label.trim() } : { name: name.trim() }, reason), `Added the scope type ${name.trim()}.`)} />
      </div>
    </DrillModal>
  );
}

function ValueDialog({ scopes, parent, onClose, onDone }: { scopes: Scopes; parent: ScopeValue | null; onClose: () => void; onDone: (text: string) => void }) {
  const [type, setType] = useState(scopes.types[0]?.name ?? "");
  const [value, setValue] = useState("");
  const [label, setLabel] = useState("");
  const { busy, problem, send, reason } = useSend(onDone);
  const body = () => {
    const b: { type: string; value: string; label?: string; parent?: string } = { type, value: value.trim() };
    if (label.trim()) b.label = label.trim();
    if (parent) b.parent = parent.id;
    return b;
  };
  return (
    <DrillModal title="Add scope" subtitle={parent ? `under ${scopePath(parent.id, scopes.values).join(" › ")}` : "at the top of the tree"} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Type">
            <Pick size="md" value={type} onChange={setType} options={scopes.types.map((t) => ({ value: t.name, label: t.label ?? t.name }))} />
          </Field>
          <Field label="Value">
            <Input value={value} onChange={setValue} placeholder="DE" mono />
          </Field>
          <Field label="Label">
            <Input value={label} onChange={setLabel} placeholder="Germany" />
          </Field>
        </div>
        {problem && <Problem message={problem} />}
        <Footer busy={busy} onClose={onClose} go="Add scope" disabled={!type || !value.trim()} onGo={() => send(() => createScope(body(), reason), `Added ${type}:${value.trim()}.`)} />
      </div>
    </DrillModal>
  );
}

/** Read a resource's scope values, then replace them. */
function TagDialog({ scopes, onClose, onDone }: { scopes: Scopes; onClose: () => void; onDone: (text: string) => void }) {
  const [kind, setKind] = useState<string>(RESOURCE_KINDS[0]);
  const [id, setId] = useState("");
  const [current, setCurrent] = useState<Read<ScopeValue[]> | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [looking, setLooking] = useState(false);
  const { busy, problem, send, reason } = useSend(onDone);
  const look = async () => {
    setLooking(true);
    const r = await readResourceScopes(kind, id.trim());
    setCurrent(r);
    if (r.state === "ok") setChosen(r.data.map((v) => v.ref));
    setLooking(false);
  };
  const options = flatten(scopeForest(scopes.values).roots).map((n) => ({ value: n.value.ref, label: `${"· ".repeat(n.depth)}${n.value.ref}` }));
  return (
    <DrillModal title="Tag a resource" subtitle="Its scopes decide which scoped grants can see it." size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <div className="grid items-end gap-3 sm:grid-cols-[170px_1fr_auto]">
          <Field label="Kind">
            <Pick
              size="md"
              value={kind}
              onChange={(v) => {
                setKind(v);
                setCurrent(null);
              }}
              options={RESOURCE_KINDS.map((k) => ({ value: k, label: k.replace("_", " ") }))}
            />
          </Field>
          <Field label="Id">
            <Input
              value={id}
              onChange={(v) => {
                setId(v);
                setCurrent(null);
              }}
              mono
            />
          </Field>
          <Button size="sm" variant="solid" tone="neutral" loading={looking} disabled={!id.trim()} onClick={look}>
            Read its scopes
          </Button>
        </div>
        {current?.state === "unavailable" && <NotAvailable read={current} compact />}
        {current?.state === "error" && <Problem message={current.message} />}
        {current?.state === "ok" && (
          <>
            <Field label="Scopes" hint="None: seen by global grants only.">
              <PickMany size="md" values={chosen} onChange={setChosen} options={options} placeholder="None" />
            </Field>
            {problem && <Problem message={problem} />}
            <Footer busy={busy} onClose={onClose} go="Save scopes" onGo={() => send(() => setResourceScopes(kind, id.trim(), chosen, reason), `${kind} ${id.trim()} now carries ${chosen.length} scope${chosen.length === 1 ? "" : "s"}.`)} />
          </>
        )}
      </div>
    </DrillModal>
  );
}
