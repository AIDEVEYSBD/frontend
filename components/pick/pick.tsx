"use client";

import { useId, useState, type ReactNode } from "react";
import { DrillModal } from "../drill";
import { Button, Icon, RadioDot, TextField } from "../kit/primitives";
import { MoreButton } from "../kit/SearchDialog";
import { NEW_KEY, inPlace, searched, toggled, type PickOption } from "./logic";

/**
 * Pickers over what the system knows. Five choices in place (the picked ones kept among them), the rest behind More in a
 * search dialog; "New..." first in both when the list may grow from here. The list is the caller's live read: `null`
 * while it is read, and `failed` says why it could not be.
 */

interface Common {
  /** The group's accessible name ("Person", "Role"). */
  label: string;
  options: PickOption[] | null;
  /** Why the list could not be read, said in place of it. */
  failed?: string | null;
  /** Shown when the list read empty (and there is no "New..."). */
  empty?: string;
  /** "New team..." and what it does; the row sits first. */
  newLabel?: string;
  onNew?: () => void;
  /** The search dialog's title ("Choose a person"). */
  moreTitle?: string;
}

function Row({ o, on, multi, onPick, tabbable }: { o: PickOption; on: boolean; multi: boolean; onPick: () => void; tabbable: boolean }) {
  const isNew = o.key === NEW_KEY;
  const off = Boolean(o.off);
  return (
    <button
      type="button"
      role={multi && !isNew ? "checkbox" : "radio"}
      aria-checked={isNew ? false : on}
      aria-disabled={off || undefined}
      tabIndex={tabbable ? 0 : -1}
      data-pick-key={isNew ? "new" : o.key}
      onClick={() => !off && onPick()}
      className={off ? undefined : "ar-radio-row"}
      style={{
        display: "grid",
        gridTemplateColumns: "auto minmax(0,1fr)",
        gap: "0 12px",
        alignItems: "center",
        width: "100%",
        padding: "9px 12px",
        textAlign: "left",
        borderBottom: "1px solid var(--ar-raised)",
        background: on ? "var(--ar-selected)" : undefined,
        opacity: off ? 0.6 : 1,
        cursor: off ? "default" : "pointer",
      }}
    >
      {isNew ? (
        <span aria-hidden="true" style={{ display: "grid", placeItems: "center", width: 14, height: 14, color: "var(--ar-accent)" }}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M6 1.5v9M1.5 6h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </span>
      ) : multi ? (
        <span aria-hidden="true" style={{ display: "grid", placeItems: "center", width: 16, height: 16, borderRadius: 4, color: "var(--ar-accent-ink)", background: on ? "var(--ar-accent)" : "transparent", border: `1px solid ${on ? "var(--ar-accent)" : "var(--ar-line-strong)"}` }}>
          {on ? <Icon name="check" size={11} /> : null}
        </span>
      ) : (
        <RadioDot on={on} />
      )}
      <span style={{ minWidth: 0 }}>
        <span style={{ display: "block", fontSize: 13, fontWeight: isNew ? 500 : 400, color: isNew ? "var(--ar-accent)" : "var(--ar-text)", overflowWrap: "anywhere" }}>{o.title}</span>
        {(o.off || o.sub) && <span style={{ display: "block", fontSize: 11.5, color: "var(--ar-text3)", marginTop: 2, overflowWrap: "anywhere" }}>{o.off || o.sub}</span>}
      </span>
    </button>
  );
}

function Frame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} style={{ border: "1px solid var(--ar-line)", borderRadius: 8, overflow: "hidden", background: "var(--ar-surface)" }}>
      {children}
    </div>
  );
}

function Note({ children, tone }: { children: ReactNode; tone?: "err" }) {
  return <p style={{ margin: 0, padding: "10px 12px", fontSize: 12.5, color: tone === "err" ? "var(--ar-err)" : "var(--ar-text3)" }}>{children}</p>;
}

/** The search dialog behind More: the full list, "New..." first. */
function MoreDialog({ title, options, picked, multi, newLabel, onPick, onClose }: { title: string; options: PickOption[]; picked: string[]; multi: boolean; newLabel?: string; onPick: (key: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const id = useId();
  const rows = searched(options, q, newLabel);
  const matches = rows.filter((r) => r.key !== NEW_KEY).length;
  return (
    <DrillModal title={title} size="md" onClose={onClose} foot={<Button variant="secondary" h={32} onClick={onClose}>Done</Button>}>
      <div style={{ padding: "14px 22px 18px", display: "flex", flexDirection: "column", gap: 8 }}>
        <TextField type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label={`Search: ${title}`} aria-describedby={`${id}-n`} h={34} />
        <span id={`${id}-n`} role="status" aria-live="polite" style={{ fontSize: 11.5, color: "var(--ar-text3)" }}>
          {q.trim() ? `${matches} of ${options.length} match` : `${options.length} in all`}
        </span>
        <Frame label={title}>
          {rows.map((o) => (
            <Row key={o.key} o={o} on={picked.includes(o.key)} multi={multi} tabbable onPick={() => onPick(o.key)} />
          ))}
          {matches === 0 && <Note>Nothing matches.</Note>}
        </Frame>
      </div>
    </DrillModal>
  );
}

function Picker({ multi, picked, onPickKey, ...p }: Common & { multi: boolean; picked: string[]; onPickKey: (key: string, fromMore: boolean) => void }) {
  const [more, setMore] = useState(false);
  const newLabel = p.onNew ? p.newLabel : undefined;
  if (p.failed) return <Frame label={p.label}><Note tone="err">{p.failed}</Note></Frame>;
  if (!p.options) return <Frame label={p.label}><Note>Reading the list…</Note></Frame>;
  const { rows, more: hidden } = inPlace(p.options, picked, newLabel);
  const pick = (key: string, fromMore: boolean) => {
    if (key === NEW_KEY) {
      setMore(false);
      p.onNew?.();
      return;
    }
    onPickKey(key, fromMore);
    if (fromMore && !multi) setMore(false);
  };
  return (
    <>
      <Frame label={p.label}>
        {rows.map((o, i) => (
          <Row key={o.key} o={o} on={picked.includes(o.key)} multi={multi} tabbable={picked.length ? picked.includes(o.key) : i === 0} onPick={() => pick(o.key, false)} />
        ))}
        {!rows.length && <Note>{p.empty ?? "Nothing to choose from yet."}</Note>}
        {hidden > 0 && (
          <MoreButton onClick={() => setMore(true)} label={`More: ${hidden} more, ${p.options.length} in all`}>
            More ({hidden})
          </MoreButton>
        )}
      </Frame>
      {more && <MoreDialog title={p.moreTitle ?? p.label} options={p.options} picked={picked} multi={multi} newLabel={newLabel} onPick={(k) => pick(k, true)} onClose={() => setMore(false)} />}
    </>
  );
}

/** Pick one. */
export function PickOne({ value, onChange, ...p }: Common & { value: string; onChange: (key: string) => void }) {
  return <Picker {...p} multi={false} picked={value ? [value] : []} onPickKey={(k) => onChange(k)} />;
}

/** Pick any number. */
export function PickSome({ value, onChange, ...p }: Common & { value: string[]; onChange: (keys: string[]) => void }) {
  return <Picker {...p} multi picked={value} onPickKey={(k) => onChange(toggled(p.options ?? [], value, k))} />;
}
