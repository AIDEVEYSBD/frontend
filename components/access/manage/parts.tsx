"use client";

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Dialog, DialogFoot, DialogHead } from "../../kit/Dialog";
import { Bone, Button, CloseButton, Icon, RadioDot, TextField } from "../../kit/primitives";
import { MoreButton, SearchDialog, inlineKeys, matches } from "../../kit/SearchDialog";
import { previewChange, sentenceOf, type Change, type Effect, type EffectAct, type EffectCount, type Failed, type Read } from "@/lib/api/access-ui";

/**
 * What every screen of access management is built from, on the design system's kit alone: a task dialog with its steps, a
 * danger dialog, a field, a chooser (five in place, More opens a search dialog), the loading, empty and failed states, and
 * who gains and who loses by a change.
 */

const T = { text: "var(--ar-text)", dim: "var(--ar-text2)", hint: "var(--ar-text3)", err: "var(--ar-err)" } as const;
export const HINT: CSSProperties = { margin: 0, fontSize: 11.5, lineHeight: 1.5, color: T.hint };
export const BODY: CSSProperties = { margin: 0, fontSize: 12.5, lineHeight: 1.5, color: T.dim };
/** One line that is cut rather than pushing its neighbour. */
export const CUT: CSSProperties = { display: "block", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };

/* ═══════════════════ dialogs ═══════════════════ */

/** A task: its title, the steps across the top when there are several, the step's content, and one primary at the end. */
export function TaskDialog({ title, sub, steps, at = 0, go, onGo, onBack, onClose, busy = false, off = false, problems = [], children, width = 640 }: {
  title: string; sub?: ReactNode; steps?: readonly string[]; at?: number;
  /** The primary's words; none for a dialog that only shows something. */
  go?: string; onGo?: () => void; onBack?: () => void; onClose: () => void; busy?: boolean; off?: boolean; problems?: string[]; children: ReactNode; width?: number;
}) {
  const id = useId();
  const close = () => !busy && onClose();
  return (
    <Dialog onClose={close} labelledBy={`${id}-t`} width={width} scroll>
      <DialogHead id={`${id}-t`} title={title} sub={sub} right={<CloseButton onClick={close} label={`Close: ${title}`} />} />
      {steps && steps.length > 1 && (
        <ol aria-label="Steps" style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", margin: 0, padding: "12px 22px 0", listStyle: "none" }}>
          {steps.map((s, i) => (
            <li key={s} aria-current={i === at ? "step" : undefined} style={{ fontSize: 11.5, fontWeight: i === at ? 600 : 400, color: i === at ? T.text : T.hint }}>
              {i + 1}. {s}
            </li>
          ))}
        </ol>
      )}
      <div style={{ padding: "16px 22px 0", display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
        {children}
        <Problems list={problems} />
      </div>
      <DialogFoot>
        <Button variant="secondary" h={32} disabled={busy} onClick={close}>{go ? "Cancel" : "Close"}</Button>
        {onBack && at > 0 && <Button variant="secondary" h={32} disabled={busy} onClick={onBack}>Back</Button>}
        {go && <Button variant={off ? "disabled" : "primary"} h={32} disabled={busy || off} onClick={onGo} data-go="">{busy ? "Working…" : go}</Button>}
      </DialogFoot>
    </Dialog>
  );
}

/** Taking something away: the danger dialog, naming what is lost. */
export function DangerDialog({ title, go, onGo, onClose, busy = false, off = false, problems = [], children }: { title: string; go: string; onGo: () => void; onClose: () => void; busy?: boolean; off?: boolean; problems?: string[]; children: ReactNode }) {
  const id = useId();
  const close = () => !busy && onClose();
  return (
    <Dialog onClose={close} labelledBy={`${id}-t`} width={520} danger scroll>
      <DialogHead id={`${id}-t`} title={title} />
      <div style={{ padding: "12px 22px 0", display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
        {children}
        <Problems list={problems} />
      </div>
      <DialogFoot>
        <Button variant="secondary" h={32} disabled={busy} onClick={close}>Cancel</Button>
        <Button variant={off ? "disabled" : "danger"} h={32} disabled={busy || off} onClick={onGo} data-go="">{busy ? "Working…" : go}</Button>
      </DialogFoot>
    </Dialog>
  );
}

export function Problems({ list }: { list: string[] }) {
  if (!list.length) return null;
  return (
    <div role="alert" style={{ padding: "8px 12px", border: "1px solid var(--ar-err-line)", background: "var(--ar-err-bg)", borderRadius: 6, color: T.err, fontSize: 12.5, lineHeight: 1.5, overflowWrap: "anywhere" }}>
      {list.map((p) => <div key={p}>{p}</div>)}
    </div>
  );
}

/* ═══════════════════ fields ═══════════════════ */

/** A field label (upper case, 11px), its control and at most one hint. */
export function Labelled({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
      <span style={{ fontSize: 11, fontWeight: 500, color: T.dim, letterSpacing: ".04em", textTransform: "uppercase" }}>{label}</span>
      {children}
      {hint && <p style={HINT}>{hint}</p>}
    </div>
  );
}

/**
 * Puts the cursor in a dialog's first field. Not the browser's own autoFocus: that moves the cursor before the dialog has noted which
 * button opened it, and closing would then have nowhere to go back to.
 */
export function useFirstField<T extends HTMLElement>(on = true) {
  const field = useRef<T>(null);
  useEffect(() => {
    if (!on) return;
    const soon = requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(soon);
  }, [on]);
  return field;
}

export function Text({ label, hint, value, onChange, type = "text", mono = false, autoFocus = false }: { label: string; hint?: ReactNode; value: string; onChange: (v: string) => void; type?: string; mono?: boolean; autoFocus?: boolean }) {
  const first = useFirstField<HTMLInputElement>(autoFocus);
  return (
    <Labelled label={label} hint={hint}>
      <TextField ref={first} type={type} value={value} onChange={(e) => onChange(e.target.value)} h={34} aria-label={label} style={mono ? { fontFamily: "var(--ar-mono)" } : undefined} />
    </Labelled>
  );
}

/** The ticket or reason a change is made under, kept on the audit trail. */
export const Ticket = ({ value, onChange, access = false }: { value: string; onChange: (v: string) => void; /** The ticket access is given under. */ access?: boolean }) => (
  <Text label={access ? "Ticket (optional)" : "Ticket or reason (optional)"} hint={access ? "The request that asked for this access." : undefined} value={value} onChange={onChange} />
);

/* ═══════════════════ choosing ═══════════════════ */

export interface Option {
  key: string;
  title: string;
  sub?: string;
  /** Why it cannot be chosen, on the row. */
  off?: string;
}

function OptionRow({ o, on, many, onPick, first }: { o: Option; on: boolean; many: boolean; onPick: () => void; first: boolean }) {
  return (
    <button type="button" role={many ? "checkbox" : "radio"} aria-checked={on} aria-disabled={o.off ? true : undefined} tabIndex={on || first ? 0 : -1} data-search-row="" data-option={o.key}
      onClick={() => !o.off && onPick()} className={o.off ? undefined : "ar-radio-row"}
      style={{ display: "grid", gridTemplateColumns: "16px minmax(0,1fr)", gap: "0 12px", alignItems: "center", width: "100%", padding: "9px 12px", textAlign: "left", borderBottom: "1px solid var(--ar-raised)", background: on ? "var(--ar-selected)" : undefined, cursor: o.off ? "default" : "pointer" }}>
      {many ? (
        <span aria-hidden="true" style={{ display: "grid", placeItems: "center", width: 16, height: 16, borderRadius: 4, color: "var(--ar-accent-ink)", background: on ? "var(--ar-accent)" : "transparent", border: `1px solid ${on ? "var(--ar-accent)" : "var(--ar-line-strong)"}` }}>
          {on ? <Icon name="check" size={11} /> : null}
        </span>
      ) : <RadioDot on={on} />}
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontSize: 13, color: o.off ? T.hint : T.text, overflowWrap: "anywhere" }}>{o.title}</span>
        {(o.off || o.sub) && <span style={{ ...HINT, display: "block", marginTop: 1, overflowWrap: "anywhere" }}>{o.off || o.sub}</span>}
      </span>
    </button>
  );
}

const BOX: CSSProperties = { border: "1px solid var(--ar-line)", borderRadius: 8, overflow: "hidden", background: "var(--ar-surface)" };

/** Arrow keys move among the rows of a chooser; Space or Enter picks. */
function onArrows(e: React.KeyboardEvent<HTMLElement>) {
  const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-option]")];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  rows[(at + step + rows.length) % rows.length].focus();
}

/** Choose one, or several with `many`, from a live list. `null` while it is read; `failed` says why it could not be. */
export function Choose({ label, options, picked, onPick, many = false, failed, empty = "Nothing to choose from yet.", noun = "choices" }: {
  label: string; options: Option[] | null; picked: string[]; onPick: (keys: string[]) => void; many?: boolean; failed?: string | null; empty?: string; noun?: string;
}) {
  const [more, setMore] = useState(false);
  if (failed) return <Problems list={[failed]} />;
  if (!options) return <div style={{ ...BOX, padding: "4px 12px" }} aria-busy="true">{[70, 45, 60].map((w, i) => <Bone key={w} size={13} lineHeight="34px" width={`${w}%`} delay={i} />)}</div>;
  if (!options.length) return <p style={{ ...BOX, ...HINT, padding: "10px 12px" }}>{empty}</p>;
  const pick = (key: string) => onPick(many ? options.map((o) => o.key).filter((k) => (k === key ? !picked.includes(k) : picked.includes(k))) : [key]);
  const shown = many ? options.filter((o) => picked.includes(o.key) || inlineKeys(options.map((x) => x.key), null).includes(o.key)).slice(0, Math.max(5, picked.length)) : options.filter((o) => inlineKeys(options.map((x) => x.key), picked[0] ?? null).includes(o.key));
  const found = (q: string) => options.filter((o) => matches(q, o.title, o.sub));
  const rows = (list: Option[], after?: () => void) => list.map((o, i) => <OptionRow key={o.key} o={o} on={picked.includes(o.key)} many={many} first={i === 0 && !list.some((x) => picked.includes(x.key))} onPick={() => (pick(o.key), !many && after?.())} />);
  return (
    <>
      <div role={many ? "group" : "radiogroup"} aria-label={label} style={BOX} onKeyDown={onArrows}>
        {rows(shown)}
        {options.length > shown.length && <MoreButton onClick={() => setMore(true)} label={`More ${noun}: ${options.length - shown.length} more, ${options.length} in all`}>More {noun} ({options.length - shown.length})</MoreButton>}
      </div>
      {more && (
        <SearchDialog title={`Choose: ${label.toLowerCase()}`} label={`Search ${noun}`} placeholder={`Search ${noun}`} count={(q) => ({ shown: found(q).length, total: options.length })} onClose={() => setMore(false)}
          onEnter={(q) => { const hit = found(q).find((o) => !o.off); if (hit) { pick(hit.key); if (!many) setMore(false); } }}>
          {(q) => <div role={many ? "group" : "radiogroup"} aria-label={label} onKeyDown={onArrows}>{rows(found(q), () => setMore(false))}</div>}
        </SearchDialog>
      )}
    </>
  );
}

/* ═══════════════════ loading, empty, failed ═══════════════════ */

/** Rows of bones laid out as the table's own rows. */
export function RowBones({ template, cells, rows = 4 }: { template: string; cells: number; rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} style={{ display: "grid", gridTemplateColumns: template, gap: "0 14px", padding: "9px 16px", borderBottom: "1px solid var(--ar-raised)" }}>
          {Array.from({ length: cells }, (_, c) => <Bone key={c} size={13} lineHeight={1.6} width={`${c ? 55 : 75}%`} delay={r + c} />)}
        </div>
      ))}
    </div>
  );
}

/** Nothing yet: what would fill it. */
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div style={{ padding: "28px 18px", textAlign: "center" }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: T.text }}>{title}</div>
      {children && <p style={{ ...BODY, marginTop: 4 }}>{children}</p>}
    </div>
  );
}

/** What could not be read, why, and a way to ask again. */
export function ReadFailed({ what, read, onRetry }: { what: string; read: Failed; onRetry?: () => void }) {
  return (
    <div role="alert" style={{ padding: "14px 18px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
      <span style={{ ...BODY, color: T.err, flex: "1 1 240px", overflowWrap: "anywhere" }}>{what} could not be read: {sentenceOf(read)}</span>
      {onRetry && <Button variant="secondary" h={28} onClick={onRetry}>Try again</Button>}
    </div>
  );
}

/* ═══════════════════ who gains, who loses ═══════════════════ */

const words = (c: EffectCount): string =>
  ([[c.people, "person", "people"], [c.groups, "group", "groups"], [c.machines, "machine", "machines"]] as const)
    .filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(", ");

/** "3 people gain access; 1 machine loses access", or that nobody's access changes: never where not everything could be checked. */
export function effectLine(e: Pick<Effect, "gains" | "loses" | "complete">): string {
  const g = words(e.gains), l = words(e.loses);
  const single = (c: EffectCount) => c.people + c.groups + c.machines === 1;
  const part = e.complete === false;
  if (!g && !l) return part ? "Somebody may gain or lose access: this could not be checked in full." : "Nobody gains or loses access by this.";
  return [g && `${g} ${single(e.gains) ? "gains" : "gain"} access`, l && `${l} ${single(e.loses) ? "loses" : "lose"} access`].filter(Boolean).join("; ") + "." + (part ? " This list is not complete." : "");
}

const PLACES_SAID = 10;
const placesText = (where: string[]) => (where.length > PLACES_SAID ? `${where.slice(0, PLACES_SAID).join(", ")} and more places` : where.join(", "));

/** What an act list says: "Run scan at Germany, France; View everywhere". */
export function actsText(acts: EffectAct[]): string {
  return acts.map((a) => `${(a.means || a.action).replace(/\.$/, "")} ${a.where.length === 1 && a.where[0] === "Everywhere" ? (a.action === "enter" ? "" : "everywhere") : `at ${placesText(a.where)}`}`.trim()).join("; ");
}

const KIND: Record<string, string> = { user: "Person", group: "Group", machine: "Machine" };

/** The preview's state for the change now described; `key` null while there is nothing to preview. */
export function useEffectOf(change: Change | null): { read: Read<Effect> | null; retry: () => void } {
  const [got, setGot] = useState<{ key: string; read: Read<Effect> } | null>(null);
  const [turn, setTurn] = useState(0);
  const key = change ? `${turn} ${JSON.stringify(change)}` : "";
  const asked = useRef("");
  useEffect(() => {
    if (!key || !change) return;
    asked.current = key;
    void previewChange(change).then((read) => asked.current === key && setGot({ key, read }));
    // `key` stands for `change`: the object is made anew on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { read: got && got.key === key ? got.read : null, retry: () => setTurn((n) => n + 1) };
}

/** Whether a change may be sent: only once its effect was read. A refused preview is what saving would answer. */
export const mayGo = (e: { read: Read<Effect> | null }): boolean => e.read?.state === "ok";

export function EffectBlock({ of: e }: { of: { read: Read<Effect> | null; retry: () => void } }) {
  const [all, setAll] = useState(false);
  const read = e.read;
  return (
    <Labelled label="Who gains and who loses">
      {!read && <div style={{ ...BOX, padding: "10px 12px" }} aria-busy="true"><Bone size={12.5} lineHeight={1.6} width="60%" /><Bone size={12.5} lineHeight={1.6} width="80%" delay={1} /></div>}
      {read && read.state !== "ok" && <Problems list={[`This cannot be saved: ${sentenceOf(read)}`]} />}
      {read?.state === "ok" && (
        <div style={BOX} data-effect="">
          {read.data.why && <p style={{ ...BODY, padding: "10px 12px", borderBottom: "1px solid var(--ar-raised)" }}>{read.data.why}</p>}
          <p role="status" style={{ ...BODY, padding: "10px 12px", color: T.text, fontWeight: 500 }}>{effectLine(read.data)}</p>
          {read.data.rows.slice(0, all ? undefined : 5).map((r) => (
            <div key={`${r.principal.kind}:${r.principal.id}:${r.app}`} style={{ padding: "8px 12px", borderTop: "1px solid var(--ar-raised)", minWidth: 0 }}>
              <div style={{ fontSize: 13, color: T.text, overflowWrap: "anywhere" }}>{r.principal.label} <span style={{ color: T.hint, fontSize: 11.5 }}>{KIND[r.principal.kind] ?? ""} · {r.appLabel || r.app}</span></div>
              {r.gains.length > 0 && <div style={{ ...BODY, overflowWrap: "anywhere" }}><b style={{ color: "var(--ar-ok)", fontWeight: 600 }}>Gains</b> {actsText(r.gains)}</div>}
              {r.loses.length > 0 && <div style={{ ...BODY, overflowWrap: "anywhere" }}><b style={{ color: T.err, fontWeight: 600 }}>Loses</b> {actsText(r.loses)}</div>}
            </div>
          ))}
          {!all && read.data.rows.length > 5 && <MoreButton onClick={() => setAll(true)} label={`Show all ${read.data.rows.length}`}>Show all ({read.data.rows.length})</MoreButton>}
          {all && read.data.more > 0 && <p style={{ ...HINT, padding: "8px 12px" }}>And {read.data.more.toLocaleString("en-GB")} more.</p>}
          {read.data.notes.map((n) => <p key={n} style={{ ...HINT, padding: "8px 12px", borderTop: "1px solid var(--ar-raised)" }}>{n}</p>)}
        </div>
      )}
    </Labelled>
  );
}
