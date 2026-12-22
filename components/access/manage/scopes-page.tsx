"use client";

import { useState } from "react";
import { PageHeader } from "../../section";
import { Button, Card, CardHead, Chip } from "../../kit/primitives";
import { KebabMenu } from "../../kit/Menu";
import { useToast } from "../../kit/Toast";
import { useSession } from "@/lib/use-session";
import { changeScope, changeScopeType, readScopeTree, removeScope, removeScopeType, sentenceOf, setUpScopes, type Change, type Read, type ScopeType, type ScopeValue, type Scopes } from "@/lib/api/access-ui";
import { flatten, scopeForest, scopePath } from "../logic";
import { sentLine } from "../people-logic";
import { useRead } from "../parts";
import { useApprovers } from "../use-approvers";
import { COMBINE_LINE } from "../who-picker";
import { beneath, placeProblems, placesOf, typeCode, typeName } from "./logic";
import { BODY, Choose, DangerDialog, EffectBlock, Empty, HINT, Labelled, ReadFailed, RowBones, TaskDialog, Text, Ticket, mayGo, useEffectOf } from "./parts";

/**
 * Scopes: the places access can be limited to. Types (Country, Region) and their places, in one tree; add many at once under one
 * approval, rename (names only: codes, and so access, stay), move, retire and delete, each with who gains and who loses.
 */

type Open = { kind: "type" } | { kind: "places"; type: string } | { kind: "rename" | "move" | "retire" | "delete" | "back"; value: ScopeValue } | { kind: "rename-type" | "delete-type" | "retire-type"; type: ScopeType };

export function ScopesPage() {
  const { can } = useSession();
  const may = can("iam");
  const toast = useToast();
  const { read, reload } = useRead(() => readScopeTree());
  const [open, setOpen] = useState<Open | null>(null);
  const [note, setNote] = useState("");
  const scopes = read?.state === "ok" ? read.data : null;
  const off = may ? undefined : "This needs the access admin permission.";
  const done = (text: string, waits: boolean) => {
    setOpen(null);
    if (waits) setNote(text);
    else toast.show(text);
    reload();
  };
  const props = { onClose: () => setOpen(null), onDone: done };
  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-3 px-4 py-6 sm:px-5">
      <PageHeader title="Scopes" action={<Button variant={may ? "primary" : "disabled"} h={32} disabled={!may} title={off} onClick={() => setOpen({ kind: "type" })}>Add a type</Button>}>
        The places access can be limited to, shared by every app.
      </PageHeader>
      {note && (
        <div role="status" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, padding: "10px 14px", background: "var(--ar-raised)", border: "1px solid var(--ar-line)", borderLeft: "3px solid var(--ar-accent)", borderRadius: 6 }}>
          <span style={{ ...BODY, flex: "1 1 260px", overflowWrap: "anywhere" }}>{note}</span>
          <Button variant="secondary" h={28} onClick={() => setNote("")}>Dismiss</Button>
        </div>
      )}
      <p style={HINT}>{COMBINE_LINE}</p>
      {!read && <Card><RowBones template="minmax(0,1fr)" cells={1} rows={6} /></Card>}
      {read && read.state !== "ok" && <Card><ReadFailed what="The scopes" read={read} onRetry={reload} /></Card>}
      {scopes && !scopes.types.length && <Card><Empty title="No types yet">Until you add one, such as Country, access can only be given everywhere.</Empty></Card>}
      {scopes?.types.map((t) => <TypeCard key={t.name} t={t} scopes={scopes} may={may} onOpen={setOpen} />)}
      {open?.kind === "type" && scopes && <AddType scopes={scopes} {...props} />}
      {open?.kind === "places" && scopes && <AddPlaces scopes={scopes} type={open.type} {...props} />}
      {open?.kind === "rename" && scopes && <RenamePlace value={open.value} {...props} />}
      {open?.kind === "move" && scopes && <MovePlace value={open.value} scopes={scopes} {...props} />}
      {(open?.kind === "retire" || open?.kind === "back") && <RetirePlace value={open.value} back={open.kind === "back"} {...props} />}
      {open?.kind === "delete" && <DeletePlace value={open.value} {...props} />}
      {open?.kind === "rename-type" && <RenameType type={open.type} {...props} />}
      {open?.kind === "retire-type" && <RetireType type={open.type} {...props} />}
      {open?.kind === "delete-type" && <DeleteType type={open.type} {...props} />}
    </div>
  );
}

const SHOWN = 12;

function TypeCard({ t, scopes, may, onOpen }: { t: ScopeType; scopes: Scopes; may: boolean; onOpen: (o: Open) => void }) {
  const [all, setAll] = useState(false);
  const name = typeName(scopes, t.name);
  const mine = scopes.values.filter((v) => v.type === t.name);
  // Each type's own tree: a place beneath one of another type sits at the top here, with where it belongs said beside it.
  const ids = new Set(mine.map((v) => v.id));
  const rows = flatten(scopeForest(mine.map((v) => (v.parentId && !ids.has(v.parentId) ? { ...v, parentId: null } : v))).roots);
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <Card data-type={t.name}>
      <CardHead title={<>{name} {t.retired && <Chip>Retired</Chip>}</>} sub={`${mine.length} ${mine.length === 1 ? "place" : "places"}. Apps send it as ${t.name}`} right={may && (
        <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {!t.retired && <Button variant="secondary" h={28} onClick={() => onOpen({ kind: "places", type: t.name })}>Add places</Button>}
          <KebabMenu label={`Actions for the type ${name}`} items={[{ label: "Rename", onSelect: () => onOpen({ kind: "rename-type", type: t }) }, { label: t.retired ? "Bring back" : "Retire", onSelect: () => onOpen({ kind: "retire-type", type: t }) }, "divider", { label: "Delete", danger: true, disabled: mine.length > 0, title: mine.length ? "Delete its places first." : undefined, onSelect: () => onOpen({ kind: "delete-type", type: t }) }]} />
        </span>
      )} />
      {!rows.length && <Empty title="No places yet">Add the first ones: one per line.</Empty>}
      {shown.map((n) => {
        const v = scopes.values.find((x) => x.id === n.value.id) ?? n.value;
        const under = v.parentId && !ids.has(v.parentId) ? scopePath(v.parentId, scopes.values).join(", ") : "";
        return (
          <div key={v.id} data-place={v.ref} style={{ display: "flex", alignItems: "center", gap: 10, padding: `7px 18px 7px ${18 + Math.min(n.depth, 6) * 18}px`, borderTop: "1px solid var(--ar-raised)", minWidth: 0 }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ fontSize: 13, overflowWrap: "anywhere" }}>{v.label || v.value}</span>
              {(v.label && v.label !== v.value) && <span style={{ ...HINT, marginLeft: 8, fontFamily: "var(--ar-mono)" }}>{v.value}</span>}
              {under && <span style={{ ...HINT, display: "block" }}>Under {under}</span>}
            </span>
            {may && <KebabMenu label={`Actions for ${v.label || v.value}`} items={[{ label: "Rename", onSelect: () => onOpen({ kind: "rename", value: v }) }, { label: "Move", onSelect: () => onOpen({ kind: "move", value: v }) }, { label: "Retire", onSelect: () => onOpen({ kind: "retire", value: v }) }, "divider", { label: "Delete", danger: true, onSelect: () => onOpen({ kind: "delete", value: v }) }]} />}
          </div>
        );
      })}
      {rows.length > shown.length && <div style={{ padding: "8px 18px", borderTop: "1px solid var(--ar-raised)" }}><Button variant="ghost" h={28} onClick={() => setAll(true)}>Show all {rows.length}</Button></div>}
    </Card>
  );
}

/* ═══════════════════ dialogs ═══════════════════ */

type DialogProps = { onClose: () => void; onDone: (text: string, waits: boolean) => void };

function useSend(onDone: DialogProps["onDone"]) {
  const approvers = useApprovers();
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [ticket, setTicket] = useState("");
  const send = async (make: (ticket: string) => Promise<Read<unknown>>, did: string) => {
    setBusy(true);
    setProblems([]);
    const r = await make(ticket);
    setBusy(false);
    if (r.state !== "ok") return setProblems([sentenceOf(r)]);
    onDone(`${did} ${sentLine(true, approvers)}`, true);
  };
  return { busy, problems, setProblems, send, field: <Ticket value={ticket} onChange={setTicket} /> };
}

const PLACES_HINT = "One per line. Write DE = Germany to give the code apps send and the name people read.";

function PlacesBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Labelled label="Places" hint={PLACES_HINT}>
      <textarea value={value} onChange={(e) => onChange(e.target.value)} rows={7} aria-label="Places" className="ar-input" style={{ width: "100%", height: "auto", padding: "8px 12px", fontSize: 13, lineHeight: 1.5, resize: "vertical" }} />
    </Labelled>
  );
}

function AddType({ scopes, onClose, onDone }: DialogProps & { scopes: Scopes }) {
  const [label, setLabel] = useState("");
  const [text, setText] = useState("");
  const { busy, problems, setProblems, send, field } = useSend(onDone);
  const code = typeCode(label);
  const places = placesOf(text);
  const go = () => {
    const p = [...(!label.trim() ? ["Name the type, for example Country."] : !code ? ["The name needs at least one letter."] : []), ...(scopes.types.some((t) => t.name === code || (t.label ?? "").toLowerCase() === label.trim().toLowerCase()) ? ["There is a type with this name already."] : []), ...(places.length ? placeProblems(places, code, scopes) : [])];
    if (p.length) return setProblems(p);
    void send((reason) => setUpScopes({ types: [{ name: code, label: label.trim() }], values: places.map((x) => ({ type: code, ...x })) }, reason), `${label.trim()}${places.length ? ` and ${places.length} place${places.length === 1 ? "" : "s"}` : ""} sent.`);
  };
  return (
    <TaskDialog title="Add a type" go="Send for approval" busy={busy} problems={problems} onGo={go} onClose={onClose} width={560}>
      <Text label="Name" hint={code ? `Apps send it as ${code}. That never changes; the name can.` : "For example Country, Region or Business area."} value={label} onChange={setLabel} autoFocus />
      <PlacesBox value={text} onChange={setText} />
      {field}
    </TaskDialog>
  );
}

function AddPlaces({ scopes, type, onClose, onDone }: DialogProps & { scopes: Scopes; type: string }) {
  const [text, setText] = useState("");
  const [parent, setParent] = useState("top");
  const { busy, problems, setProblems, send, field } = useSend(onDone);
  const places = placesOf(text);
  const go = () => {
    const p = placeProblems(places, type, scopes);
    if (p.length) return setProblems(p);
    void send((reason) => setUpScopes({ types: [], values: places.map((x) => ({ type, ...x, ...(parent !== "top" ? { parent } : {}) })) }, reason), `${places.length} place${places.length === 1 ? "" : "s"} sent.`);
  };
  return (
    <TaskDialog title={`Add places: ${typeName(scopes, type)}`} go="Send for approval" busy={busy} problems={problems} onGo={go} onClose={onClose} width={560}>
      <PlacesBox value={text} onChange={setText} />
      <Labelled label="Under" hint="Access given to a place covers everything under it.">
        <Choose label="Under" noun="places" options={parents(scopes, new Set())} picked={[parent]} onPick={([k]) => setParent(k)} />
      </Labelled>
      {field}
    </TaskDialog>
  );
}

const parents = (scopes: Scopes, not: Set<string>) => [{ key: "top", title: "Nothing: at the top" }, ...scopes.values.filter((v) => !not.has(v.id)).map((v) => ({ key: v.ref, title: scopePath(v.id, scopes.values).join(", "), sub: typeName(scopes, v.type) }))];

type PlaceProps = DialogProps & { value: ScopeValue };
const nameOf = (v: ScopeValue) => v.label || v.value;

function RenamePlace({ value: v, onClose, onDone }: PlaceProps) {
  const [label, setLabel] = useState(nameOf(v));
  const { busy, problems, setProblems, send, field } = useSend(onDone);
  return (
    <TaskDialog title={`Rename ${nameOf(v)}`} go="Send for approval" busy={busy} problems={problems} onClose={onClose} width={480} onGo={() => (label.trim() ? void send((r) => changeScope(v.ref, { label: label.trim() }, r), `The new name ${label.trim()} was sent.`) : setProblems(["Give a name."]))}>
      <Text label="Name" hint={`Nobody's access changes: apps go on sending ${v.value}.`} value={label} onChange={setLabel} autoFocus />
      {field}
    </TaskDialog>
  );
}

function MovePlace({ value: v, scopes, onClose, onDone }: PlaceProps & { scopes: Scopes }) {
  const was = v.parentId ? (scopes.values.find((x) => x.id === v.parentId)?.ref ?? "top") : "top";
  const [parent, setParent] = useState(was);
  const { busy, problems, send, field } = useSend(onDone);
  const change: Change | null = parent === was ? null : { change: "change_scope", scope: v.ref, body: { parent: parent === "top" ? null : parent } };
  const effect = useEffectOf(change);
  return (
    <TaskDialog title={`Move ${nameOf(v)}`} sub="What is under it moves with it." go="Send for approval" busy={busy} off={!mayGo(effect)} problems={problems} onClose={onClose} onGo={() => void send((r) => changeScope(v.ref, { parent: parent === "top" ? null : parent }, r), `Moving ${nameOf(v)} was sent.`)}>
      <Labelled label="Under"><Choose label="Under" noun="places" options={parents(scopes, new Set([v.id, ...beneath(v.id, scopes.values)]))} picked={[parent]} onPick={([k]) => setParent(k)} /></Labelled>
      {change && <EffectBlock of={effect} />}
      {field}
    </TaskDialog>
  );
}

function RetirePlace({ value: v, back, onClose, onDone }: PlaceProps & { back: boolean }) {
  const { busy, problems, send, field } = useSend(onDone);
  const effect = useEffectOf({ change: "change_scope", scope: v.ref, body: { retired: !back } });
  return (
    <TaskDialog title={`${back ? "Bring back" : "Retire"} ${nameOf(v)}?`} go="Send for approval" busy={busy} off={!mayGo(effect)} problems={problems} onClose={onClose} width={520} onGo={() => void send((r) => changeScope(v.ref, { retired: !back }, r), `${back ? "Bringing back" : "Retiring"} ${nameOf(v)} was sent.`)}>
      <p style={BODY}>{back ? "New access can name it again." : "No new access can name it. Access given there already keeps working."}</p>
      <EffectBlock of={effect} />
      {field}
    </TaskDialog>
  );
}

function DeletePlace({ value: v, onClose, onDone }: PlaceProps) {
  const { busy, problems, send, field } = useSend(onDone);
  const effect = useEffectOf({ change: "remove_scope", scope: v.ref });
  return (
    <DangerDialog title={`Delete ${nameOf(v)}?`} go="Delete" busy={busy} off={!mayGo(effect)} problems={problems} onClose={onClose} onGo={() => void send((r) => removeScope(v.ref, r), `Deleting ${nameOf(v)} was sent.`)}>
      <p style={BODY}>Only a place nothing uses can be deleted. One that access or records name is retired instead.</p>
      <EffectBlock of={effect} />
      {field}
    </DangerDialog>
  );
}

type TypeProps = DialogProps & { type: ScopeType };
const typeLabel = (t: ScopeType) => t.label || t.name;

function RenameType({ type: t, onClose, onDone }: TypeProps) {
  const [label, setLabel] = useState(typeLabel(t));
  const { busy, problems, setProblems, send, field } = useSend(onDone);
  return (
    <TaskDialog title={`Rename ${typeLabel(t)}`} go="Send for approval" busy={busy} problems={problems} onClose={onClose} width={480} onGo={() => (label.trim() ? void send((r) => changeScopeType(t.name, { label: label.trim() }, r), `The new name ${label.trim()} was sent.`) : setProblems(["Give a name."]))}>
      <Text label="Name" hint={`Nobody's access changes: apps go on sending ${t.name}.`} value={label} onChange={setLabel} autoFocus />
      {field}
    </TaskDialog>
  );
}

function RetireType({ type: t, onClose, onDone }: TypeProps) {
  const { busy, problems, send, field } = useSend(onDone);
  const verb = t.retired ? "Bring back" : "Retire";
  return (
    <TaskDialog title={`${verb} ${typeLabel(t)}?`} go="Send for approval" busy={busy} problems={problems} onClose={onClose} width={480} onGo={() => void send((r) => changeScopeType(t.name, { retired: !t.retired }, r), `${t.retired ? "Bringing back" : "Retiring"} ${typeLabel(t)} was sent.`)}>
      <p style={BODY}>{t.retired ? "Places can be added to it again." : "No place can be added to it. Its places, and access given there, keep working."}</p>
      {field}
    </TaskDialog>
  );
}

function DeleteType({ type: t, onClose, onDone }: TypeProps) {
  const { busy, problems, send, field } = useSend(onDone);
  return (
    <DangerDialog title={`Delete the type ${typeLabel(t)}?`} go="Delete" busy={busy} problems={problems} onClose={onClose} onGo={() => void send((r) => removeScopeType(t.name, r), `Deleting ${typeLabel(t)} was sent.`)}>
      <p style={BODY}>It has no places, so no access or record names it.</p>
      {field}
    </DangerDialog>
  );
}
