"use client";

import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { useWaits, waitsWords } from "@/lib/use-waits";
import Link from "next/link";
import { useState } from "react";
import { LIMIT_ACTIONS, LIMIT_METRIC_LABEL, limitFigure, limitPatch, limitScope, limitsOf, readOr, type LimitView, type PolicyLimit } from "@/lib/api/security-ui";
import { recordHref } from "@/lib/agent-link";
import { ApiError, sendJson } from "@/lib/api/shell";
import { useResource } from "@/components/shell/resource";
import { movedTo, nowOf } from "@/lib/limits-page";
import { DrillModal } from "../drill";
import { Checkbox, Field, Input } from "../forms";
import { Pick } from "../select";
import { Button, Mono, Tag } from "../ui";
import { ReadState } from "./area";
import { waits } from "@/components/inbox/waiting";

/**
 * Run limits (`/guardian`): every limit on the one limits table (pipeline, `GET /api/limits`, contracts/05 §2.4 and
 * contracts/16 §4) with its standing. A use the service could not count reads "unknown", never 0. A tool budget is a
 * limit that names its tool. An edit opens a modal and sends only what changed (`PATCH /api/limits/{id}`, configure);
 * a person without "configure" sees the edit disabled, with the reason. Limits an app's own policy holds are listed too
 * (`in_policies`), with a link to that policy: changing them is a policy change there.
 */

export const readLimits = readOr(limitsOf, "GET /api/limits", "a list of limits");

export function LimitsPanel() {
  const r = useResource("/api/limits", readLimits);
  const [editing, setEditing] = useState<LimitView | null>(null);
  return (
    <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface" aria-label="Limits">
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-4 py-2.5">
        <span className="text-[15px] font-semibold">All limits</span>
        <span className="text-[11px] text-faint">every limit on the deployment and what it has used</span>
      </div>
      {r.status !== "ready" || !r.data ? (
        <ReadState resource={r} what="The limits" rows={3} />
      ) : (
        <LimitsList items={r.data.items} policies={r.data.policies} scoped={r.data.scoped} onEdit={setEditing} />
      )}
      {editing && (
        <LimitEditModal
          limit={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            r.reload();
          }}
        />
      )}
    </section>
  );
}

/** How the service marks the daily limit it gives each new app (budgets/daylimit.py `OURS`), changed since or not. */
const FILLED_IN = ["new-agent-default", "new-agent-default-set"];
/** What an app's page calls its daily limit. */
const isDailyLimit = (l: LimitView): boolean => l.scope_kind === "workload" && FILLED_IN.includes(l.source) && !l.disabled;

/** The list itself, from an answer already read. */
export function LimitsList({ items, policies = [], scoped, onEdit }: { items: LimitView[]; policies?: PolicyLimit[]; scoped: boolean; onEdit: (l: LimitView) => void }) {
  if (items.length === 0 && policies.length === 0) return <p className="px-4 py-3 text-[12px] text-dim">{scoped ? "None you can see." : "No limit is set. Set a per-run limit below."}</p>;
  return (
    <div className="af-scroll-x af-stack">
      <table className="w-full min-w-[720px] border-collapse text-[12px]">
        <thead>
          <tr className="border-b border-line text-left text-[10.5px] text-faint">
            <th className="px-4 py-1.5 font-medium">Scope</th>
            <th className="px-3 py-1.5 font-medium">Metric</th>
            <th className="px-3 py-1.5 font-medium">Window</th>
            <th className="px-3 py-1.5 font-medium">Used / limit</th>
            <th className="px-3 py-1.5 font-medium">At the limit</th>
            <th className="px-3 py-1.5 font-medium" />
          </tr>
        </thead>
        <tbody>
          {items.map((l) => (
            <tr key={l.id} className="border-b border-line align-top last:border-b-0" data-limit={l.id}>
              <td className="px-4 py-2" data-label="Scope">
                <span className="text-fg">{limitScope(l)}</span>
                {isDailyLimit(l) && <span className="block text-[11px] text-faint">Its daily limit, the same one its page shows</span>}
                {l.disabled && (
                  <span className="ml-2">
                    <Tag>off</Tag>
                  </span>
                )}
              </td>
              <td className="px-3 py-2" data-label="Metric">
                {LIMIT_METRIC_LABEL[l.metric] ?? l.metric}
                {l.tool ? (
                  <span className="ml-1.5" data-tool={l.tool}>
                    · tool <Mono className="text-[11px]">{l.tool}</Mono>
                  </span>
                ) : l.metric.startsWith("tool") ? (
                  <span className="ml-1.5 text-faint">· every tool</span>
                ) : null}
              </td>
              <td className="px-3 py-2 text-dim" data-label="Window">
                {l.window_type === "per_run" ? "per run" : `${l.window_type} ${l.window}`.trim()}
              </td>
              <td className="tnum px-3 py-2" data-label="Used / limit">
                {/* A disabled limit has no standing: it reads "disabled"; a used the service could not count reads "unknown", never 0. */}
                <span className={l.standing?.used === null || !l.standing ? "text-faint" : "text-fg"} data-used={l.disabled && !l.standing ? "disabled" : l.standing?.used == null ? "unknown" : "counted"}>
                  {l.disabled && !l.standing ? "disabled" : l.runsHidden ? RUNS_HIDDEN : limitFigure(l.metric, l.standing ? l.standing.used : null)}
                </span>
                <span className="text-faint"> / </span>
                {limitFigure(l.metric, l.amount)}
                {l.standing?.unseen && <p className="pt-0.5 text-[11.5px] text-warn">{l.standing.unseen}</p>}
              </td>
              <td className="px-3 py-2 text-dim" data-label="At the limit">
                {l.action === "alert" ? "alert only" : l.action}
                {l.action !== "alert" && l.code && <Mono className="ml-1.5 text-[10.5px] text-faint">{l.code}</Mono>}
              </td>
              <td className="px-3 py-2 text-right">
                <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => onEdit(l)}>
                  Edit
                </Button>
              </td>
            </tr>
          ))}
          {policies.map((p) => (
            <tr key={`${p.workload}:${p.metric}`} className="border-b border-line align-top last:border-b-0" data-policy-limit={p.workload}>
              <td className="px-4 py-2" data-label="Scope">
                <span className="text-fg">{p.name}</span>
                <span className="block text-[11px] text-faint">In its own policy</span>
              </td>
              <td className="px-3 py-2" data-label="Metric">
                {LIMIT_METRIC_LABEL[p.metric] ?? p.metric}
              </td>
              <td className="px-3 py-2 text-dim" data-label="Window">
                {p.window || "—"}
              </td>
              <td className="tnum px-3 py-2" data-label="Used / limit">
                {p.amount === null ? (
                  <span className="text-warn">Its policy could not be read</span>
                ) : (
                  <>
                    <span className={p.used === null ? "text-faint" : "text-fg"}>{p.runsHidden ? RUNS_HIDDEN : limitFigure(p.metric, p.used)}</span>
                    <span className="text-faint"> / </span>
                    {limitFigure(p.metric, p.amount)}
                  </>
                )}
              </td>
              <td className="px-3 py-2 text-dim" data-label="At the limit">
                —
              </td>
              <td className="px-3 py-2 text-right">
                <Link href={`${recordHref(p.workload)}?tab=policy`} className="focusable rounded-sm text-[12px] font-medium text-fg underline" aria-label={`Change it in the policy of ${p.name}`}>
                  Change in its policy
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Send a limit's edit; only the fields that changed. A lower limit is saved at once; a looser one waits for a second person,
 * which the notice says. A new amount goes with the one the person read, so an amount changed meanwhile is refused (409
 * `changed`), not undone. A refusal is the service's sentence with its door.
 */
export async function saveLimit(l: LimitView, draft: { amount: string; action: string; disabled: boolean }): Promise<"saved" | "unchanged" | "waiting"> {
  const patch = limitPatch(l, draft);
  if (Object.keys(patch).length === 0) return "unchanged";
  const answer = await sendJson<unknown>("PATCH", `/api/limits/${encodeURIComponent(l.id)}`, "amount" in patch && l.amount !== null ? { ...patch, read: l.amount } : patch);
  return waits(answer) ? "waiting" : "saved";
}

/** The edit, in the shell's modal. */
const ACTION_WORDS: Record<string, string> = { refuse: "Refuse", hold: "Hold for a person", stop: "Stop the run" };

export function LimitEditModal({ limit: opened, title, onClose, onSaved }: { limit: LimitView; /** The limit and its app by name, where the caller knows them. */ title?: string; onClose: () => void; onSaved: () => void }) {
  /** The limit as read; its amount moves when a save was refused because somebody else changed it. */
  const [limit, setLimit] = useState(opened);
  const [draft, setDraft] = useState({ amount: limit.amount === null ? "" : String(limit.amount), action: limit.action, disabled: limit.disabled });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const loosens = useWaits("loosen");
  const changed = Object.keys(limitPatch(limit, draft)).length > 0;
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await saveLimit(limit, draft);
      onSaved();
    } catch (e) {
      const moved = movedTo(e);
      const now = moved && nowOf(moved.now).value;
      if (moved && now !== null) {
        setLimit((l) => ({ ...l, amount: now }));
        setError(`Someone changed this limit since you opened it. It is now ${limitFigure(limit.metric, now)}. Yours is kept: save again to replace it.`);
      } else setError(e instanceof ApiError ? `${e.text} (${e.status || "no answer"} from PATCH /api/limits/${limit.id})` : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DrillModal title={title ?? "Edit the limit"} subtitle={title ? undefined : `${LIMIT_METRIC_LABEL[limit.metric] ?? limit.metric}${limit.tool ? ` of ${limit.tool}` : ""} for ${limitScope(limit)}`} size="md" onClose={busy ? () => {} : onClose}>
      <div className="flex flex-col gap-3 px-4 py-4">
        <Field label="Limit">
          <Input type="number" value={draft.amount} onChange={(v) => setDraft((d) => ({ ...d, amount: v }))} aria-label="Limit" disabled={busy} />
        </Field>
        {limit.action !== "alert" && <Field label="At the limit">
          <Pick value={draft.action as (typeof LIMIT_ACTIONS)[number]} onChange={(v) => setDraft((d) => ({ ...d, action: v }))} options={LIMIT_ACTIONS.map((a) => ({ value: a, label: ACTION_WORDS[a] ?? a }))} aria-label="At the limit" disabled={busy} />
        </Field>}
        <Checkbox label="Turned off" checked={draft.disabled} onChange={(v) => setDraft((d) => ({ ...d, disabled: v }))} />
        <p className="m-0 text-[11.5px] text-faint">{loosens === false ? "Saved changes apply at once." : `Tightening applies at once. Loosening ${waitsWords(loosens)}.`}</p>
        {error && <p className="text-[11.5px] text-err">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={!changed} onClick={save}>
            Save
          </Button>
        </div>
      </div>
    </DrillModal>
  );
}
