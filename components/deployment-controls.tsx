"use client";

import { useEffect, useMemo, useState } from "react";
import { readDeploymentControls, saveDeploymentControls, type ControlValue, type DeploymentControl, type DeploymentControls as Answer } from "@/lib/api/connections";
import { whenText } from "@/lib/lifecycle";
import { Button, Tag } from "./ui";
import { Input } from "./forms";
import { Failure } from "./pending";

/**
 * The body of Configuration's Controls panel (components/configuration.tsx, id "controls"): how strictly the
 * platform holds, one row per control, drawn from the service's own list (`GET /api/controls/settings`).
 * A save posts only the keys that changed and is applied at once (`POST /api/controls/settings`, configure);
 * it is written to the audit trail and needs no second person, since one of the controls is the second person.
 */

/** What the row holds while it is edited: a choice's value, or a number as typed. */
type Draft = Record<string, string>;

const draftOf = (a: Answer): Draft => Object.fromEntries(a.controls.map((c) => [c.key, String(c.value)]));

/** The draft as the value it would save, or null when a number is not one the control takes. */
function parsed(c: DeploymentControl, raw: string): ControlValue | null {
  if (c.kind === "choice") return c.options.some((o) => o.value === raw) ? raw : null;
  if (c.kind === "list") {
    const names = raw.split(",").map((n) => n.trim().toLowerCase()).filter(Boolean);
    return names.every((n) => /^[a-z][a-z0-9-]{0,40}[a-z0-9]$/.test(n)) ? Array.from(new Set(names)).join(", ") : null;
  }
  if (raw.trim() === "") return null;
  const n = Number(raw);
  if (!Number.isInteger(n)) return null;
  if ((c.min !== null && n < c.min) || (c.max !== null && n > c.max)) return null;
  return n;
}

const range = (c: DeploymentControl) => [c.min !== null && c.max !== null ? `${c.min}–${c.max}` : c.min !== null ? `${c.min} or more` : c.max !== null ? `up to ${c.max}` : "", c.unit].filter(Boolean).join(" ");

export function DeploymentControls() {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [unread, setUnread] = useState("");
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refused, setRefused] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    readDeploymentControls()
      .then((a) => live && (setAnswer(a), setDraft(draftOf(a)), setUnread("")))
      .catch((e) => live && setUnread((e as Error).message));
    return () => {
      live = false;
    };
  }, []);

  const controls = useMemo(() => answer?.controls ?? [], [answer]);
  /** Only what differs from the value as stored. */
  const changed = useMemo(() => {
    const out: Record<string, ControlValue> = {};
    for (const c of controls) {
      const v = parsed(c, draft[c.key] ?? String(c.value));
      if (v !== null && v !== c.value) out[c.key] = v;
    }
    return out;
  }, [controls, draft]);
  const invalid = controls.filter((c) => parsed(c, draft[c.key] ?? String(c.value)) === null);
  const dirty = controls.some((c) => (draft[c.key] ?? String(c.value)) !== String(c.value));

  const set = (key: string, raw: string) => {
    setSaved(false);
    setRefused("");
    setDraft((d) => ({ ...d, [key]: raw }));
  };
  const undo = () => {
    if (answer) setDraft(draftOf(answer));
    setError("");
    setRefused("");
  };

  const save = async () => {
    setBusy(true);
    setError("");
    setRefused("");
    setSaved(false);
    try {
      const a = await saveDeploymentControls(changed);
      setAnswer(a);
      setDraft(draftOf(a));
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
      setRefused((e as Error & { field?: string }).field ?? "");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col">
      {unread && (
        <div className="px-4 py-2.5">
          <Failure inline what="The controls could not be read" message={unread} />
        </div>
      )}
      {!answer && !unread && <span className="px-4 py-2.5 text-[11.5px] text-faint">Reading the controls&hellip;</span>}
      {answer && controls.length === 0 && <span className="px-4 py-2.5 text-[11.5px] text-dim">The service lists no control.</span>}
      {controls.map((c) => {
        const raw = draft[c.key] ?? String(c.value);
        const v = parsed(c, raw);
        const fromDefault = String(v ?? raw) !== String(c.default);
        const bad = v === null || refused === c.key;
        return (
          <div key={c.key} className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line px-4 py-2 first:border-t-0 ${refused === c.key ? "bg-err/5" : ""}`}>
            <span className="flex min-w-0 grow basis-[16rem] flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2 text-[12px] text-fg">
                {c.label}
                {fromDefault && (
                  <span title={`Default: ${c.kind === "choice" ? (c.options.find((o) => o.value === c.default)?.label ?? c.default) : c.kind === "list" ? c.default || "any" : `${c.default}${c.unit ? ` ${c.unit}` : ""}`}`}>
                    <Tag tone="warn">changed</Tag>
                  </span>
                )}
              </span>
              {c.about && <span className="text-[10.5px] leading-[1.45] text-faint">{c.about}</span>}
            </span>
            {c.kind === "choice" ? (
              <span role="radiogroup" aria-label={c.label} className="inline-flex max-w-full shrink-0 flex-wrap gap-px rounded-md border border-line bg-raise p-px">
                {c.options.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={raw === o.value}
                    disabled={busy}
                    onClick={() => set(c.key, o.value)}
                    className={`focusable cursor-pointer rounded-sm px-2.5 py-0.5 text-[11.5px] font-medium disabled:cursor-not-allowed ${raw === o.value ? (o.value === c.default ? "bg-ink text-on-ink" : "bg-warn text-on-solid") : "bg-surface text-dim hover:text-fg"}`}
                  >
                    {o.label}
                  </button>
                ))}
              </span>
            ) : c.kind === "list" ? (
              <span className="block w-[260px] max-w-full shrink-0">
                <Input value={raw} onChange={(x) => set(c.key, x)} invalid={bad} disabled={busy} aria-label={c.label} autoComplete="off" placeholder="Any" />
              </span>
            ) : (
              <span className="flex shrink-0 items-center gap-2">
                <span className="block w-[92px]">
                  <Input type="number" value={raw} onChange={(x) => set(c.key, x)} invalid={bad} disabled={busy} aria-label={c.label} autoComplete="off" />
                </span>
                {range(c) && <span className="tnum text-[11px] text-faint">{range(c)}</span>}
              </span>
            )}
          </div>
        );
      })}
      {error && (
        <div className="border-t border-line px-4 py-2">
          <Failure inline message={error} />
        </div>
      )}
      {answer && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
          {invalid.length > 0 ? (
            <span className="min-w-0 grow text-[11px] text-err">{invalid[0].kind === "choice" ? `${invalid[0].label}: pick one.` : invalid[0].kind === "list" ? `${invalid[0].label}: names in lower case, separated by commas.` : `${invalid[0].label} takes a whole number${range(invalid[0]) ? `, ${range(invalid[0])}` : ""}.`}</span>
          ) : (
            <span className="min-w-0 grow text-[10.5px] text-faint">{answer.updated_at ? `Last changed ${whenText(answer.updated_at)}${answer.updated_by ? ` by ${answer.updated_by}` : ""}` : "As the platform ships."}</span>
          )}
          {saved && <span className="text-[11px] text-ok">Saved.</span>}
          {dirty && (
            <Button size="sm" variant="solid" tone="err" disabled={busy} onClick={undo}>
              Undo
            </Button>
          )}
          <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={Object.keys(changed).length === 0 || invalid.length > 0} onClick={save}>
            Save
          </Button>
        </div>
      )}
    </div>
  );
}
