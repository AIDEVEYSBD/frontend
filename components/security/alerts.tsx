"use client";

import { useState } from "react";
import {
  ALWAYS_ON_FAMILIES,
  NOTE_MAX,
  RULE_SCOPES,
  SEVERITIES,
  SEVERITY_TONE,
  alertActs,
  sweepLine,
  alertDetailOf,
  alertRulesOf,
  alertsOf,
  changedRules,
  resetRule,
  ruleProblem,
  serve,
  type Alert,
  type AlertRule,
  type Served,
} from "@/lib/api/security-ui";
import { stamp } from "@/lib/when";
import { Button, Mono, Status, Tag } from "../ui";
import { Pick } from "../select";
import { Switch, Textarea } from "../forms";
import { DrillModal } from "../drill";
import { Failure } from "../pending";
import { DetectionModal } from "./detections";
import { LIST_POLL_MS, SecurityHeader, SecurityPage, ServedFailure, UnavailableNote, useServed } from "./area";
import type { Detection } from "@/lib/api/security-ui";

/**
 * Alerts (GET /api/alerts) and the rules that open them (GET/PUT /api/alerts/rules). An alert opens when a family's
 * detections reach its rule's count within its window, in either screening mode: monitored verdicts count. A person
 * acknowledges an open alert and resolves it, each with an optional note, in a dialog. A rule is changed in a dialog
 * too; every change is written to the audit trail by the service. Alerts and rules are read again every 30 seconds
 * while the tab is visible, and on Refresh.
 */

const VIEWS = [
  { id: "active", label: "Open and acknowledged" },
  { id: "open", label: "Open" },
  { id: "acknowledged", label: "Acknowledged" },
  { id: "resolved", label: "Resolved" },
] as const;
type View = (typeof VIEWS)[number]["id"];

export function Alerts() {
  const [view, setView] = useState<View>("active");
  const [open, setOpen] = useState<string | null>(null);
  const [act, setAct] = useState<{ alert: Alert; kind: "acknowledge" | "resolve" } | null>(null);
  const [editing, setEditing] = useState<AlertRule | null>(null);
  // Both lists are asked again on the list interval; the rules not while one is being edited against them.
  const alerts = useServed<unknown>("alerts", { state: view }, {}, LIST_POLL_MS);
  const rules = useServed<unknown>("alertRules", {}, {}, editing ? 0 : LIST_POLL_MS);
  const [sweep, setSweep] = useState<{ busy: boolean; said: string; failed: Served<unknown> | null }>({ busy: false, said: "", failed: null });

  const list = alerts.served?.state === "ok" ? alertsOf(alerts.served.data) : null;
  const ruleList = rules.served?.state === "ok" ? alertRulesOf(rules.served.data) : null;

  const evaluate = async () => {
    setSweep({ busy: true, said: "", failed: null });
    const got = await serve<{ opened?: unknown[]; updated?: unknown[]; skipped?: unknown }>("alertsEvaluate");
    if (got.state !== "ok") return setSweep({ busy: false, said: "", failed: got });
    const opened = Array.isArray(got.data?.opened) ? got.data.opened.length : null;
    const updated = Array.isArray(got.data?.updated) ? got.data.updated.length : null;
    const skipped = typeof got.data?.skipped === "string" && got.data.skipped ? got.data.skipped : "";
    setSweep({ busy: false, said: sweepLine(opened, updated, skipped), failed: null });
    alerts.reload();
  };

  return (
    <SecurityPage>
      <SecurityHeader
        page="alerts"
        actions={
          <>
            {sweep.said && <span className="text-[11.5px] text-dim">{sweep.said}</span>}
            <Button size="sm" variant="solid" tone="neutral" onClick={() => (alerts.reload(), rules.reload())}>
              Refresh
            </Button>
            <Button size="sm" variant="solid" tone="ink" permission="configure" loading={sweep.busy} disabled={alerts.served?.state === "unavailable"} onClick={evaluate} title="Count the rules' windows now instead of waiting for the next sweep">
              Check rules now
            </Button>
          </>
        }
      >
        Raised when a family&apos;s detections reach its rule, monitored ones included.
      </SecurityHeader>
      {sweep.failed && sweep.failed.state === "unavailable" && <UnavailableNote door={sweep.failed.door} status={sweep.failed.status} />}
      {sweep.failed && sweep.failed.state === "error" && <Failure what="The rules could not be checked" message={sweep.failed.message} />}

      <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-label="Alerts">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <span className="text-[13px] font-semibold">Alerts</span>
          {list && <span className="tnum text-[11.5px] text-faint">{list.length}</span>}
          <span className="grow" />
          <span className="flex max-w-full flex-wrap items-center rounded-md border border-line bg-canvas p-0.5" role="group" aria-label="Which alerts">
            {VIEWS.map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={view === v.id}
                onClick={() => setView(v.id)}
                className={`focusable shrink-0 rounded-[5px] px-2.5 py-1 text-[11.5px] font-medium whitespace-nowrap ${view === v.id ? "bg-surface text-fg elev-1" : "bg-canvas text-faint hover:text-fg"}`}
              >
                {v.label}
              </button>
            ))}
          </span>
        </div>
        {!alerts.served && <p className="px-4 py-4 text-[12px] text-faint">Reading alerts…</p>}
        {alerts.served && alerts.served.state !== "ok" && (
          <div className="p-3">
            <ServedFailure served={alerts.served} what="Alerts" />
          </div>
        )}
        {alerts.served?.state === "ok" && !list && <div className="p-3"><Failure message="GET /api/alerts answered without a list of alerts" what="Alerts could not be read" /></div>}
        {list && list.length === 0 && <p className="px-4 py-5 text-[12px] text-dim">{view === "resolved" ? "No alert has been resolved." : "No alert is open."}</p>}
        {list && list.length > 0 && (
          <ul className="flex flex-col">
            {list.map((a) => {
              const acts = alertActs(a.state);
              return (
                <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-4 py-2.5 last:border-0">
                  <Tag tone={SEVERITY_TONE[a.severity ?? ""] ?? "neutral"}>{a.severity ?? "severity not stated"}</Tag>
                  <button type="button" onClick={() => setOpen(a.id)} aria-haspopup="dialog" className="focusable flex min-w-0 grow basis-[320px] flex-col rounded-sm text-left hover:underline">
                    <span className="text-[12.5px] font-medium text-fg">{a.label}</span>
                    <span className="text-[11px] text-faint">
                      {a.whom} · {countLine(a)} · last {stamp(a.lastAt) || "—"}
                    </span>
                  </button>
                  <Status tone={a.state === "open" ? "err" : a.state === "acknowledged" ? "warn" : "neutral"}>{a.state ?? "state not stated"}</Status>
                  {acts.acknowledge && (
                    <Button size="sm" variant="solid" tone="warn" permission="approve" onClick={() => setAct({ alert: a, kind: "acknowledge" })}>
                      Acknowledge
                    </Button>
                  )}
                  {acts.resolve && (
                    <Button size="sm" variant="solid" tone="ink" permission="approve" onClick={() => setAct({ alert: a, kind: "resolve" })}>
                      Resolve
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-label="Alert rules">
        <div className="flex flex-wrap items-baseline gap-2 border-b border-line px-4 py-2.5">
          <span className="text-[13px] font-semibold">Alert rules</span>
          <span className="text-[11.5px] text-faint">One per family; detections in both modes count.</span>
        </div>
        {!rules.served && <p className="px-4 py-4 text-[12px] text-faint">Reading the rules…</p>}
        {rules.served && rules.served.state !== "ok" && (
          <div className="p-3">
            <ServedFailure served={rules.served} what="Alert rules" />
          </div>
        )}
        {rules.served?.state === "ok" && !ruleList && <div className="p-3"><Failure message="GET /api/alerts/rules answered without a list of rules" what="Alert rules could not be read" /></div>}
        {ruleList && ruleList.length === 0 && <p className="px-4 py-5 text-[12px] text-dim">The service lists no alert rule.</p>}
        {ruleList && ruleList.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[12px]">
              <thead className="border-b border-line bg-canvas text-[10.5px] tracking-[0.04em] text-faint uppercase">
                <tr>
                  <th className="px-4 py-2 font-medium">Family</th>
                  <th className="px-3 py-2 font-medium">On</th>
                  <th className="px-3 py-2 font-medium">Raises at</th>
                  <th className="px-3 py-2 font-medium">Counted per</th>
                  <th className="px-3 py-2 font-medium">Severity</th>
                  <th className="px-3 py-2 font-medium">Last changed</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {ruleList.map((r) => (
                  <tr key={r.family} className="border-b border-line last:border-0">
                    <td className="px-4 py-2 font-medium text-fg">{r.label}</td>
                    <td className="px-3 py-2">{r.enabled === true ? <Status tone="ok">on</Status> : r.enabled === false ? <Status tone="err">off</Status> : <Status tone="warn">not stated</Status>}</td>
                    <td className="tnum px-3 py-2 text-dim">{r.threshold !== null && r.windowMin !== null ? `${r.threshold} in ${r.windowMin} min` : "not stated"}</td>
                    <td className="px-3 py-2 text-dim">{r.per ?? "not stated"}</td>
                    <td className="px-3 py-2 text-dim">{r.severity ?? "not stated"}</td>
                    <td className="px-3 py-2 text-faint">{r.updatedAt ? `${stamp(r.updatedAt)}${r.updatedBy ? ` · ${r.updatedBy}` : ""}` : "default"}</td>
                    <td className="px-3 py-2 text-right">
                      <Button size="sm" variant="solid" tone="ink" permission="configure" onClick={() => setEditing(r)}>
                        Change
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {open && <AlertModal id={open} onClose={() => setOpen(null)} onAct={(alert, kind) => (setOpen(null), setAct({ alert, kind }))} />}
      {act && (
        <AlertActDialog
          alert={act.alert}
          kind={act.kind}
          onClose={() => setAct(null)}
          onDone={() => {
            setAct(null);
            alerts.reload();
          }}
        />
      )}
      {editing && ruleList && (
        <RuleDialog
          rule={editing}
          stored={ruleList}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            rules.reload();
          }}
        />
      )}
    </SecurityPage>
  );
}

const countLine = (a: Alert): string =>
  a.count === null ? "count not stated" : `${a.count} detection${a.count === 1 ? "" : "s"}${a.threshold !== null && a.windowMin !== null ? ` (rule: ${a.threshold} in ${a.windowMin} min)` : ""}`;

/** One alert with its history and the latest detections counted for it (GET /api/alerts/{id}). */
function AlertModal({ id, onClose, onAct }: { id: string; onClose: () => void; onAct: (a: Alert, kind: "acknowledge" | "resolve") => void }) {
  const { served } = useServed<unknown>("alert", {}, { id }, LIST_POLL_MS);
  const [detection, setDetection] = useState<Detection | null>(null);
  const a = served?.state === "ok" ? alertDetailOf(served.data) : null;
  const acts = alertActs(a?.state ?? null);
  return (
    <DrillModal
      title={a ? a.label : "Alert"}
      subtitle={a ? `${a.whom} · opened ${stamp(a.openedAt) || "—"}` : <Mono className="text-[11px]">{id}</Mono>}
      size="lg"
      onClose={onClose}
      actions={
        a && (
          <>
            <Tag tone={SEVERITY_TONE[a.severity ?? ""] ?? "neutral"}>{a.severity ?? "severity not stated"}</Tag>
            <Status tone={a.state === "open" ? "err" : a.state === "acknowledged" ? "warn" : "neutral"}>{a.state ?? "state not stated"}</Status>
            {acts.acknowledge && (
              <Button size="sm" variant="solid" tone="warn" permission="approve" onClick={() => onAct(a, "acknowledge")}>
                Acknowledge
              </Button>
            )}
            {acts.resolve && (
              <Button size="sm" variant="solid" tone="ink" permission="approve" onClick={() => onAct(a, "resolve")}>
                Resolve
              </Button>
            )}
          </>
        )
      }
    >
      {!served && <p className="px-4 py-4 text-[12px] text-faint">Reading the alert…</p>}
      {served && served.state !== "ok" && (
        <div className="p-3">
          <ServedFailure served={served} what="The alert" />
        </div>
      )}
      {a && (
        <>
          <p className="border-b border-line px-4 py-2.5 text-[12px] text-dim">
            {countLine(a)} · first {stamp(a.firstAt) || "—"} · last {stamp(a.lastAt) || "—"}
          </p>
          <div className="border-b border-line px-4 py-3">
            <span className="text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">History</span>
            {a.history.length === 0 ? (
              <p className="pt-1 text-[12px] text-faint">The answer lists no history.</p>
            ) : (
              <ol className="flex flex-col gap-1 pt-1.5">
                {a.history.map((h, i) => (
                  <li key={i} className="flex flex-wrap gap-x-2 text-[12px]">
                    <span className="tnum text-faint">{stamp(h.at) || "—"}</span>
                    <span className="font-medium text-fg">{h.action}</span>
                    {h.by && <span className="text-dim">by {h.by}</span>}
                    {h.note && <span className="basis-full text-[11.5px] text-dim">“{h.note}”</span>}
                  </li>
                ))}
              </ol>
            )}
          </div>
          <div className="px-4 py-3">
            <span className="text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">Latest detections counted</span>
            {a.detections.length === 0 ? (
              <p className="pt-1 text-[12px] text-faint">The answer lists none.</p>
            ) : (
              <ul className="flex flex-col pt-1">
                {a.detections.map((d) => (
                  <li key={d.id}>
                    <button type="button" onClick={() => setDetection(d)} aria-haspopup="dialog" className="focusable flex w-full flex-wrap items-baseline gap-x-2 rounded-sm py-1 text-left text-[12px] hover:bg-raise/50">
                      <span className="tnum text-faint">{stamp(d.at) || "—"}</span>
                      <Mono className="text-[11px] text-fg">{d.control}</Mono>
                      <span className="text-dim">{d.action}</span>
                      <span className="text-faint">{d.workload}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {detection && <DetectionModal d={detection} onClose={() => setDetection(null)} />}
    </DrillModal>
  );
}

/** Acknowledge or resolve an alert, with an optional note. */
function AlertActDialog({ alert, kind, onClose, onDone }: { alert: Alert; kind: "acknowledge" | "resolve"; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Served<unknown> | null>(null);
  const tooLong = note.length > NOTE_MAX;
  const go = async () => {
    setBusy(true);
    setFailed(null);
    const got = await serve<unknown>(kind === "acknowledge" ? "alertAcknowledge" : "alertResolve", { params: { id: alert.id }, body: note.trim() ? { note: note.trim() } : {} });
    setBusy(false);
    if (got.state === "ok") onDone();
    else setFailed(got);
  };
  return (
    <DrillModal title={`${kind === "acknowledge" ? "Acknowledge" : "Resolve"}: ${alert.label}`} subtitle={`${alert.whom} · ${countLine(alert)}`} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <p className="text-[12px] text-dim">{kind === "acknowledge" ? "Detections keep counting on an acknowledged alert." : "A new alert for this family counts only detections after now."}</p>
        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] font-medium text-fg">Note (optional)</span>
          <Textarea value={note} onChange={setNote} rows={3} invalid={tooLong} aria-label="Note" />
          <span className={`tnum text-[10.5px] ${tooLong ? "text-err" : "text-faint"}`}>{note.length}/{NOTE_MAX}</span>
        </label>
        {failed?.state === "unavailable" && <UnavailableNote door={failed.door} status={failed.status} />}
        {failed?.state === "error" && <Failure inline message={failed.message} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="err" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone={kind === "acknowledge" ? "warn" : "ink"} permission="approve" loading={busy} disabled={tooLong} onClick={go}>
            {kind === "acknowledge" ? "Acknowledge" : "Resolve"}
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}

/** Change one family's rule. Only what changed is sent; the service refuses a value with the field it names. */
function RuleDialog({ rule, stored, onClose, onSaved }: { rule: AlertRule; stored: AlertRule[]; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState<AlertRule>(rule);
  const alwaysOn = ALWAYS_ON_FAMILIES.has(rule.family);
  const [threshold, setThreshold] = useState(rule.threshold === null ? "" : String(rule.threshold));
  const [windowMin, setWindowMin] = useState(rule.windowMin === null ? "" : String(rule.windowMin));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Served<unknown> | null>(null);
  const edited: AlertRule = { ...draft, threshold: threshold.trim() === "" ? null : Number(threshold), windowMin: windowMin.trim() === "" ? null : Number(windowMin) };
  const problem = ruleProblem(edited);
  const body = changedRules([edited], stored);
  const dirty = Object.keys(body).length > 0;
  const reset = () => {
    const r = resetRule(rule);
    setDraft(r);
    setThreshold(r.threshold === null ? "" : String(r.threshold));
    setWindowMin(r.windowMin === null ? "" : String(r.windowMin));
  };
  const save = async () => {
    setBusy(true);
    setFailed(null);
    const got = await serve<unknown>("alertRulesSave", { body });
    setBusy(false);
    if (got.state === "ok") onSaved();
    else setFailed(got);
  };
  return (
    <DrillModal title={`Alert rule: ${rule.label}`} subtitle="Detections in monitor mode count the same as in enforce mode." size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        {alwaysOn ? (
          <span className="text-[11.5px] text-dim">Child safety always alerts: this rule cannot be turned off.</span>
        ) : (
          <Switch label={draft.enabled === null ? "On (not stated by the service)" : draft.enabled ? "On" : "Off"} checked={draft.enabled === true} onChange={(v) => setDraft((d) => ({ ...d, enabled: v }))} />
        )}
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] font-medium text-fg">Raise at (detections)</span>
            <input inputMode="numeric" value={threshold} onChange={(e) => setThreshold(e.target.value)} className="focusable h-9 rounded-md border border-line-strong bg-field px-2.5 text-[13px] tnum" aria-label="Raise at" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] font-medium text-fg">Within (minutes)</span>
            <input inputMode="numeric" value={windowMin} onChange={(e) => setWindowMin(e.target.value)} className="focusable h-9 rounded-md border border-line-strong bg-field px-2.5 text-[13px] tnum" aria-label="Within minutes" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] font-medium text-fg">Severity</span>
            <Pick size="md" aria-label="Severity" value={draft.severity ?? ""} onChange={(v) => setDraft((d) => ({ ...d, severity: v || null }))} options={[...(draft.severity ? [] : [{ value: "", label: "not stated" }]), ...SEVERITIES.map((s) => ({ value: s, label: s }))]} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] font-medium text-fg">Counted per</span>
            <Pick size="md" aria-label="Counted per" value={draft.per ?? ""} onChange={(v) => setDraft((d) => ({ ...d, per: v || null }))} options={[...(draft.per ? [] : [{ value: "", label: "not stated" }]), ...RULE_SCOPES.map((s) => ({ value: s, label: s === "workload" ? "each workload" : "the whole deployment" }))]} />
          </label>
        </div>
        {draft.enabled === false && <span className="text-[11.5px] text-warn">Off: detections of this family are still recorded, but no alert opens.</span>}
        {problem && <span className="text-[11.5px] text-err">{problem}</span>}
        {failed?.state === "unavailable" && <UnavailableNote door={failed.door} status={failed.status} />}
        {failed?.state === "error" && <Failure inline message={failed.message} />}
        <span className="flex flex-wrap items-center justify-end gap-2">
          {rule.defaults && (
            <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={reset}>
              Default values
            </Button>
          )}
          <span className="grow" />
          <Button size="sm" variant="solid" tone="err" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={!dirty || Boolean(problem)} onClick={save}>
            Save rule
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
