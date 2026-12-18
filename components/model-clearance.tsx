"use client";

import { getJson } from "@/lib/api/shell";
import { useCallback, useEffect, useState } from "react";
import { DATA_CLASSES, type DataClass } from "@/lib/api/pending";
import { Button, Mono, TableScroll } from "./ui";
import { Checkbox } from "./forms";
import { Pick } from "./select";
import { announceConfig, useConfigChanges } from "./providers";
import { useSession } from "@/lib/use-session";
import { saveModelSettings, writeFailure, type ModelSettingsSaved, type SentForApproval } from "@/lib/api/security-ui";
import { SentForApprovalLine } from "./security/sent-for-approval";

/**
 * The classes of data each offered model may be sent, and the models its
 * calls fall back to, in order (agentfactory/modelconfig.py). Part of
 * Configuration's Models panel, under the offered list.
 *
 * Both are saved with the rest of the model settings (`POST /api/config`,
 * the whole list of models with each one's `cleared_for` and `fallbacks`).
 * The service keeps a model cleared for public and internal data when it is
 * given no class, so a model here always keeps at least one class ticked.
 * A model cannot fall back to itself and the fallbacks may not form a cycle:
 * the service refuses both and stores nothing, and the refusal is shown in
 * its words. A fallback naming a model no longer offered is not stored, and
 * the answer's `dropped` says so.
 */

export interface Model {
  id: string;
  label: string;
  cleared_for: DataClass[];
  fallbacks: string[];
  [key: string]: unknown;
}

type Rec = Record<string, unknown>;
type Said = { tone: "ok" | "warn" | "err"; text: string };
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * What a clearance save did, in the words the panel shows: applied (the models as stored now, and "Saved." or the fallbacks the
 * service left out), or sent for approval (202: nothing applied, no "Saved.", and the models stay as they were).
 */
export function clearanceOutcome(saved: ModelSettingsSaved): { models: unknown[] | null; said: Said | null; sent: SentForApproval | null } {
  if (saved.sent) return { models: null, said: null, sent: saved.sent };
  const d = saved.applied;
  const dropped = ((d.dropped as Rec | undefined)?.fallbacks ?? null) as Record<string, Record<string, string>> | null;
  const said: Said =
    dropped && Object.keys(dropped).length
      ? { tone: "warn", text: `Saved, except these fallbacks: ${Object.entries(dropped).flatMap(([m, fs]) => Object.values(fs).map((why) => `${m}: ${why}`)).join("; ")}.` }
      : { tone: "ok", text: "Saved." };
  return { models: d.models, said, sent: null };
}

/** The steps a clearance save takes with its outcome: the panel's own setters, passed in so the branch is tested as the panel runs it. */
export interface ClearanceSteps {
  setDraft: (models: Model[]) => void;
  setSent: (sent: SentForApproval) => void;
  adopt: (models: unknown) => void;
  setSaid: (said: Said | null) => void;
  announce: () => void;
  onSaved: () => void;
}

/**
 * What the panel does with a save's outcome. Sent for approval: the boxes go back to what is in force (`stored`), so no
 * clearance reads as set while it waits for a second person, and nothing is announced. Applied: the stored models, the line, and a re-read.
 */
export function applyClearanceOutcome(out: ReturnType<typeof clearanceOutcome>, stored: Model[] | null, to: ClearanceSteps): void {
  if (out.sent) {
    to.setDraft(stored ?? []);
    to.setSent(out.sent);
    return;
  }
  to.adopt(out.models);
  to.setSaid(out.said);
  to.announce();
  to.onSaved();
}

export function ModelClearance({ onSaved }: { /** A save went through: the page reads the model settings again. */ onSaved: () => void }) {
  const [stored, setStored] = useState<Model[] | null>(null);
  const [draft, setDraft] = useState<Model[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [sent, setSent] = useState<SentForApproval | null>(null);

  const adopt = useCallback((models: unknown) => {
    const list = (Array.isArray(models) ? models : []).map((m) => {
      const r = m as Rec;
      return { ...r, id: String(r.id), label: String(r.label || r.id), cleared_for: (Array.isArray(r.cleared_for) ? r.cleared_for : []) as DataClass[], fallbacks: (Array.isArray(r.fallbacks) ? r.fallbacks : []) as string[] };
    });
    setStored(list);
    setDraft(list);
  }, []);

  const reload = useCallback(() => {
    getJson<Rec | null>("/api/config")
      .then((d) => {
        if (!d || !Array.isArray(d.models)) throw new Error("GET /api/config answered without the model settings.");
        return d;
      })
      .then((d) => {
        setError("");
        adopt(d.models);
      })
      .catch((e: Error) => setError(e.message));
  }, [adopt]);
  useEffect(reload, [reload]);
  // Another panel saved the model settings (an offered model, a price): read them again, so this list is never stale when it posts.
  useConfigChanges(reload);

  const dirty = stored !== null && draft.some((m, i) => !same(m.cleared_for, stored[i]?.cleared_for ?? []) || !same(m.fallbacks, stored[i]?.fallbacks ?? []));
  const edit = (id: string, change: (m: Model) => Partial<Model>) => setDraft((ms) => ms.map((m) => (m.id === id ? { ...m, ...change(m) } : m)));

  const save = async () => {
    setBusy(true);
    setSaid(null);
    setSent(null);
    try {
      applyClearanceOutcome(clearanceOutcome(await saveModelSettings({ models: draft })), stored, { setDraft, setSent, adopt, setSaid, announce: announceConfig, onSaved });
    } catch (e) {
      setSaid({ tone: "err", text: writeFailure(e) });
    } finally {
      setBusy(false);
    }
  };

  if (error && stored === null) return <p className="border-t border-line px-4 py-2.5 text-[11.5px] leading-[1.5] text-err"><span className="font-medium">The clearances and fallbacks could not be read.</span> {error}</p>;
  if (stored === null) return <p className="border-t border-line px-4 py-3 text-[11.5px] text-faint">Reading the clearances and fallbacks…</p>;
  if (!stored.length) return null;

  return <ClearanceView draft={draft} dirty={dirty} busy={busy} said={said} sent={sent} onDiscard={() => setDraft(stored)} onSave={save} edit={edit} />;
}

/**
 * The clearance table and its actions (W-security-ui-44): for a person without configure every checkbox, fallback
 * pick and button is disabled, and the buttons say which permission they need.
 */
export function ClearanceView({
  draft,
  dirty,
  busy,
  said,
  sent = null,
  onDiscard,
  onSave,
  edit,
}: {
  draft: Model[];
  dirty: boolean;
  busy: boolean;
  said: Said | null;
  /** The last save was sent for approval (202): shown instead of any "Saved.". */
  sent?: SentForApproval | null;
  onDiscard: () => void;
  onSave: () => void;
  edit: (id: string, change: (m: Model) => Partial<Model>) => void;
}) {
  // Who may change clearances and fallbacks: configure. Without it every control is shown disabled (the service refuses the save regardless).
  const { session, loaded } = useSession();
  const readOnly = Boolean(loaded && session && !session.permissions.includes("configure"));
  return (
    <div className="flex flex-col border-t border-line">
      <div className="flex flex-wrap items-start gap-3 border-b border-line bg-raise/40 px-4 py-2">
        <span className="flex min-w-0 grow flex-col gap-0.5">
          <span className="text-[12px] font-semibold text-fg">Clearance and fallbacks</span>
          <span className="max-w-[110ch] text-[11px] leading-[1.55] text-faint">
            A model gets only the data classes it is cleared for.
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {dirty && (
            <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onDiscard}>
              Discard
            </Button>
          )}
          <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={!dirty} title={dirty ? undefined : "Nothing changed yet"} onClick={onSave}>
            Save clearances and fallbacks
          </Button>
        </span>
      </div>
      {sent && (
        <div className="border-b border-line px-4 py-2">
          <SentForApprovalLine sent={sent} what="The clearance and fallback change" />
        </div>
      )}
      {said && <p className={`border-b border-line px-4 py-2 text-[11.5px] leading-[1.5] ${said.tone === "ok" ? "text-ok" : said.tone === "warn" ? "text-warn" : "text-err"}`} role={said.tone === "err" ? "alert" : undefined}>{said.tone === "err" ? <><span className="font-medium">Not saved.</span> {said.text}</> : said.text}</p>}
      <TableScroll stack stickyFirst>
        <table className="w-full min-w-[760px] border-collapse text-[11.5px]">
          <thead>
            <tr className="border-b border-line text-left text-[10.5px] text-faint">
              <th className="px-4 py-2 font-medium">Model</th>
              <th className="px-3 py-2 font-medium">Cleared for</th>
              <th className="px-3 py-2 font-medium">Falls back to, in order</th>
            </tr>
          </thead>
          <tbody>
            {draft.map((m) => {
              const others = draft.filter((o) => o.id !== m.id && !m.fallbacks.includes(o.id));
              return (
                <tr key={m.id} className="border-b border-line align-top last:border-0">
                  <td data-label="" className="px-4 py-2">
                    <span className="block text-[12px] text-fg">{m.label}</span>
                    <Mono className="text-[10px] text-faint">{m.id}</Mono>
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap gap-x-4 gap-y-1.5">
                      {DATA_CLASSES.map((c) => {
                        const on = m.cleared_for.includes(c);
                        const last = on && m.cleared_for.length === 1;
                        return (
                          <Checkbox
                            key={c}
                            label={c}
                            checked={on}
                            disabled={last || readOnly}
                            aria-label={`${m.id} cleared for ${c}`}
                            onChange={() => edit(m.id, (x) => ({ cleared_for: on ? x.cleared_for.filter((y) => y !== c) : DATA_CLASSES.filter((y) => y === c || x.cleared_for.includes(y)) }))}
                          />
                        );
                      })}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex flex-wrap items-center gap-1.5">
                      {m.fallbacks.map((f, i) => (
                        <span key={f} className="inline-flex items-center gap-1 rounded-sm border border-line bg-canvas py-0.5 pr-0.5 pl-1.5">
                          <span className="tnum text-[10px] text-faint">{i + 1}</span>
                          <Mono className="text-[10.5px]">{f}</Mono>
                          {i > 0 && (
                            <Button size="sm" variant="quiet" permission="configure" onClick={() => edit(m.id, (x) => ({ fallbacks: [...x.fallbacks.slice(0, i - 1), f, x.fallbacks[i - 1], ...x.fallbacks.slice(i + 1)] }))}>
                              Earlier
                            </Button>
                          )}
                          <Button size="sm" variant="solid" tone="err" permission="configure" onClick={() => edit(m.id, (x) => ({ fallbacks: x.fallbacks.filter((y) => y !== f) }))}>
                            Remove
                          </Button>
                        </span>
                      ))}
                      {!m.fallbacks.length && <span className="text-[11px] text-faint">None</span>}
                      {others.length > 0 && (
                        <span className="w-44">
                          <Pick value="" onChange={(v) => v && edit(m.id, (x) => ({ fallbacks: [...x.fallbacks, v] }))} options={[{ value: "", label: "add a fallback" }, ...others.map((o) => ({ value: o.id, label: o.label }))]} aria-label={`Add a fallback for ${m.id}`} disabled={readOnly} />
                        </span>
                      )}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}
