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
  alertListOf,
  alertRulesOf,
  changedRules,
  detectionWhom,
  emptyLine,
  readOr,
  resetRule,
  ruleProblem,
  securityPath,
  sendTo,
  type Alert,
  type AlertDetail,
  type AlertRule,
} from "@/lib/api/security-ui";
import { useResource, type Resource } from "@/components/shell/resource";
import { useMutation } from "@/components/shell/mutation";
import { stamp } from "@/lib/when";
import { Button, Mono, Status, Tag } from "../ui";
import { Pick } from "../select";
import { Switch, Textarea } from "../forms";
import { DrillModal } from "../drill";
import { DetectionModal } from "./detections";
import { FailureLine, LIST_POLL_MS, ReadState, SecurityHeader, SecurityPage } from "./area";
import { detectionLook, type Detection } from "@/lib/api/security-ui";
import { waits } from "@/components/inbox/waiting";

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

const readAlerts = readOr(alertListOf, "GET /api/alerts", "a list of alerts");
const readRules = readOr(alertRulesOf, "GET /api/alerts/rules", "a list of rules");
const readAlert = readOr(alertDetailOf, "GET /api/alerts/{id}", "an alert");

/**
 * One view of the alerts list. Each view is its own address, so switching views shows the new view as loading until
 * its answer lands, never the previous view's rows as if they were the new one's.
 */
export function useAlertList(view: View, pollMs = LIST_POLL_MS): Resource<{ alerts: Alert[]; scoped: boolean | null }> {
  return useResource(securityPath("alerts", { query: { state: view } }), readAlerts, { pollMs });
}

/** What a sweep answered, in one line. */
function sweepSaid(got: { opened?: unknown[]; updated?: unknown[]; skipped?: unknown } | null): string {
  const opened = Array.isArray(got?.opened) ? got.opened.length : null;
  const updated = Array.isArray(got?.updated) ? got.updated.length : null;
  const skipped = typeof got?.skipped === "string" && got.skipped ? got.skipped : "";
  return sweepLine(opened, updated, skipped);
}

export function Alerts() {
  const [view, setView] = useState<View>("active");
  const [open, setOpen] = useState<string | null>(null);
  const [act, setAct] = useState<{ alert: Alert; kind: "acknowledge" | "resolve" } | null>(null);
  const [editing, setEditing] = useState<AlertRule | null>(null);
  // Both lists are asked again on the list interval; the rules not while one is being edited against them.
  const alerts = useAlertList(view);
  const rules = useResource(securityPath("alertRules"), readRules, { pollMs: editing ? 0 : LIST_POLL_MS });
  const sweep = useMutation(() => sendTo<{ opened?: unknown[]; updated?: unknown[]; skipped?: unknown }>("alertsEvaluate"));
  const [said, setSaid] = useState("");

  const list = alerts.status === "ready" ? (alerts.data?.alerts ?? null) : null;
  const ruleList = rules.status === "ready" ? (rules.data ?? null) : null;

  const evaluate = () => {
    setSaid("");
    sweep.run(undefined).then(
      (got) => {
        setSaid(sweepSaid(got));
        alerts.reload();
      },
      () => {},
    );
  };

  return (
    <SecurityPage>
      <SecurityHeader
        page="alerts"
        actions={
          <>
            {said && <span className="text-[11.5px] text-dim">{said}</span>}
            <Button size="sm" variant="solid" tone="neutral" onClick={() => (alerts.reload(), rules.reload())}>
              Refresh
            </Button>
            <Button size="sm" variant="solid" tone="ink" permission="configure" loading={sweep.pending} disabled={alerts.status === "unavailable"} onClick={evaluate} title="Count the rules' windows now instead of waiting for the next sweep">
              Check rules now
            </Button>
          </>
        }
      >
        Raised when a family&apos;s detections reach its rule, monitored ones included.
      </SecurityHeader>
      <FailureLine error={sweep.error} />

      <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-label="Alerts">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <span className="text-[15px] font-semibold">Alerts</span>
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
        {alerts.status !== "ready" && (
          <div className="p-3">
            <ReadState resource={alerts} what="Alerts" />
          </div>
        )}
        {list && list.length === 0 && <p className="px-4 py-5 text-[12px] text-dim">{emptyLine(alerts.data?.scoped, view === "resolved" ? "No alert has been resolved." : "No alert is open.")}</p>}
        {list && list.length > 0 && <AlertRows list={list} onOpen={setOpen} onAct={(alert, kind) => setAct({ alert, kind })} />}
      </section>

      <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1" aria-label="Alert rules">
        <div className="flex flex-wrap items-baseline gap-2 border-b border-line px-4 py-2.5">
          <span className="text-[15px] font-semibold">Alert rules</span>
          <span className="text-[11.5px] text-faint">One per family; detections in both modes count.</span>
        </div>
        {rules.status !== "ready" && (
          <div className="p-3">
            <ReadState resource={rules} what="Alert rules" />
          </div>
        )}
        {ruleList && ruleList.length === 0 && <p className="px-4 py-5 text-[12px] text-dim">The service lists no alert rule.</p>}
        {ruleList && ruleList.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[12px]">
              <thead className="border-b border-line bg-canvas text-[11px] text-dim">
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
                    <td className="px-3 py-2">{r.enabled === true ? <Status tone="ok">On</Status> : r.enabled === false ? <Status tone="err">Off</Status> : <Status tone="warn">Not stated</Status>}</td>
                    <td className="tnum px-3 py-2 text-dim">{r.threshold !== null && r.windowMin !== null ? `${r.threshold} in ${r.windowMin} min` : "—"}</td>
                    <td className="px-3 py-2 text-dim">{r.per === "workload" ? "Each workload" : r.per === "deployment" ? "Whole deployment" : (r.per ?? "—")}</td>
                    <td className="px-3 py-2 text-dim">{r.severity ? sentence(r.severity) : "—"}</td>
                    <td className="px-3 py-2 text-faint">{r.updatedAt ? `${stamp(r.updatedAt)}${r.updatedBy ? ` · ${r.updatedBy}` : ""}` : "Default"}</td>
                    <td className="px-3 py-2 text-right">
                      <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => setEditing(r)}>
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

/** The alert list's rows: severity, whom it is about (alertWhom), its count, state and the acts it allows. */
export function AlertRows({ list, onOpen, onAct }: { list: Alert[]; onOpen: (id: string) => void; onAct: (a: Alert, kind: "acknowledge" | "resolve") => void }) {
  return (
    <ul className="flex flex-col">
      {list.map((a) => {
        const acts = alertActs(a.state);
        return (
          <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-4 py-2.5 last:border-0" data-alert={a.id}>
            <Tag tone={SEVERITY_TONE[a.severity ?? ""] ?? "neutral"}>{a.severity ?? "severity not stated"}</Tag>
            <button type="button" onClick={() => onOpen(a.id)} aria-haspopup="dialog" className="focusable flex min-w-0 grow basis-[320px] flex-col rounded-sm bg-surface text-left hover:underline">
              <span className="text-[12.5px] font-medium text-fg">{a.label}</span>
              <span className="text-[11px] text-faint">
                {a.whom} · {countLine(a)} · last {stamp(a.lastAt) || "—"}
              </span>
            </button>
            <Status tone={a.state === "open" ? "err" : a.state === "acknowledged" ? "warn" : "neutral"}>{a.state ?? "state not stated"}</Status>
            {acts.acknowledge && (
              <Button size="sm" variant="solid" tone="warn" permission="approve" onClick={() => onAct(a, "acknowledge")}>
                Acknowledge
              </Button>
            )}
            {acts.resolve && (
              <Button size="sm" variant="solid" tone="neutral" permission="approve" onClick={() => onAct(a, "resolve")}>
                Resolve
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A service word in sentence case ("warning" → "Warning"). */
const sentence = (w: string): string => (w ? w[0].toUpperCase() + w.slice(1) : w);

const countLine = (a: Alert): string =>
  a.count === null ? "count not stated" : `${a.count} detection${a.count === 1 ? "" : "s"}${a.threshold !== null && a.windowMin !== null ? ` (rule: ${a.threshold} in ${a.windowMin} min)` : ""}`;

/** One alert with its history and the latest detections counted for it (GET /api/alerts/{id}). */
function AlertModal({ id, onClose, onAct }: { id: string; onClose: () => void; onAct: (a: Alert, kind: "acknowledge" | "resolve") => void }) {
  const alert = useResource(securityPath("alert", { params: { id } }), readAlert, { pollMs: LIST_POLL_MS });
  const a = alert.status === "ready" ? (alert.data ?? null) : null;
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
      {alert.status !== "ready" && (
        <div className="p-3">
          <ReadState resource={alert} what="The alert" />
        </div>
      )}
      {a && <AlertBody a={a} />}
    </DrillModal>
  );
}

/** What an alert's modal shows: its counts, its history and the latest detections counted, each opening in its own modal. */
export function AlertBody({ a }: { a: AlertDetail }) {
  const [detection, setDetection] = useState<Detection | null>(null);
  return (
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
                    <button type="button" onClick={() => setDetection(d)} aria-haspopup="dialog" className="focusable flex w-full flex-wrap items-baseline gap-x-2 rounded-sm bg-surface py-1 text-left text-[12px] hover:bg-raise/50">
                      <span className="tnum text-faint">{stamp(d.at) || "—"}</span>
                      <Mono className="text-[11px] text-fg">{d.control}</Mono>
                      <span className="text-dim">{detectionLook(d).label}</span>
                      <span className="text-faint">{detectionWhom(d.workload)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {detection && <DetectionModal d={detection} onClose={() => setDetection(null)} />}
        </>
  );
}

/** Acknowledge or resolve an alert, with an optional note. */
export function AlertActDialog({ alert, kind, onClose, onDone }: { alert: Alert; kind: "acknowledge" | "resolve"; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const act = useMutation((said: string) => sendTo(kind === "acknowledge" ? "alertAcknowledge" : "alertResolve", { params: { id: alert.id }, body: said ? { note: said } : {} }));
  const busy = act.pending;
  const tooLong = note.length > NOTE_MAX;
  // The service's own sentence on a refusal (409: already acknowledged or resolved by someone else; 403: the permission it names).
  const go = () => act.run(note.trim()).then(onDone, () => {});
  return (
    <DrillModal title={`${kind === "acknowledge" ? "Acknowledge" : "Resolve"}: ${alert.label}`} subtitle={`${alert.whom} · ${countLine(alert)}`} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <p className="text-[12px] text-dim">{kind === "acknowledge" ? "Detections keep counting on an acknowledged alert." : "A new alert for this family counts only detections after now."}</p>
        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] font-medium text-fg">Note (optional)</span>
          <Textarea value={note} onChange={setNote} rows={3} invalid={tooLong} aria-label="Note" />
          <span className={`tnum text-[10.5px] ${tooLong ? "text-err" : "text-faint"}`}>{note.length}/{NOTE_MAX}</span>
        </label>
        <FailureLine error={act.error} />
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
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
  const saving = useMutation((b: Record<string, unknown>) => sendTo("alertRulesSave", { body: b }));
  const busy = saving.pending;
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
  const save = () => saving.run(body).then((answer) => (waits(answer), onSaved()), () => {});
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
            <Pick size="md" aria-label="Severity" value={draft.severity ?? ""} onChange={(v) => setDraft((d) => ({ ...d, severity: v || null }))} options={[...(draft.severity ? [] : [{ value: "", label: "Not stated" }]), ...SEVERITIES.map((s) => ({ value: s, label: sentence(s) }))]} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11.5px] font-medium text-fg">Counted per</span>
            <Pick size="md" aria-label="Counted per" value={draft.per ?? ""} onChange={(v) => setDraft((d) => ({ ...d, per: v || null }))} options={[...(draft.per ? [] : [{ value: "", label: "Not stated" }]), ...RULE_SCOPES.map((s) => ({ value: s, label: s === "workload" ? "Each workload" : "Whole deployment" }))]} />
          </label>
        </div>
        {draft.enabled === false && <span className="text-[11.5px] text-warn">Off: detections of this family are still recorded, but no alert opens.</span>}
        {problem && <span className="text-[11.5px] text-err">{problem}</span>}
        <FailureLine error={saving.error} />
        <span className="flex flex-wrap items-center justify-end gap-2">
          {rule.defaults && (
            <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={reset}>
              Default values
            </Button>
          )}
          <span className="grow" />
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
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
