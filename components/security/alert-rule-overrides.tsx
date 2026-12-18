"use client";

import { useState } from "react";
import {
  alertRulesOf,
  overrideBody,
  overrideLoosens,
  overrideProblem,
  readOr,
  removalLoosens,
  ruleNowText,
  saveWorkloadRules,
  securityPath,
  wholeMinutes,
  workloadRulesOf,
  type AlertRule,
  type OverrideDraft,
  type SentForApproval,
  type WorkloadRuleRow,
  type WorkloadRules,
} from "@/lib/api/security-ui";
import { ApiError } from "@/lib/api/shell";
import { useResource, type Resource } from "@/components/shell/resource";
import { useSession } from "@/lib/use-session";
import { DrillModal } from "../drill";
import { Checkbox, Field, Input } from "../forms";
import { Button, Tag } from "../ui";
import { FailureLine, ReadState } from "./area";
import { SentForApprovalLine } from "./sent-for-approval";

/**
 * One workload's alert rules (W3-security-ui-A-02, api/screening.md section 8.1): each family's rule as it applies to this
 * workload, and the workload's override where it has one (`GET /api/alerts/rules/workload/{id}`, configure). Shown on an attached
 * agent's screening card and, for agents and applications alike, in the workload's dialog on the Screening page (verify-2 L2).
 * Overridden families are listed; every family's rule is one press away. A row opens a modal to change the override or remove it
 * (`PUT`, `{family: {...} | null}`). While review is on, a loosening waits for a second administrator: the dialog says so before
 * it is sent (a removal too, when the family's rule is looser than the override), a 202 `{change}` shows the request filed, and
 * the service's 409 `needs_target` (the reviewed path not offered yet) is shown in its own words. A service that does not serve
 * the address shows "not available", never a list of its own.
 */

export type RuleOwner = "agent" | "application";

export function AlertRuleOverrides({ workload, kind = "agent" }: { workload: string; kind?: RuleOwner }) {
  const { can, loaded } = useSession();
  const allowed = loaded && can("configure");
  const rules = useResource<WorkloadRules>(
    allowed ? securityPath("workloadRules", { params: { id: workload } }) : null,
    readOr(workloadRulesOf, "GET /api/alerts/rules/workload/{id}", "each family's alert rule for this workload"),
  );
  const what = `This ${kind}'s alert rules`;
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<WorkloadRuleRow | null>(null);
  const [sent, setSent] = useState<SentForApproval | null>(null);

  if (!loaded) return null;
  return (
    <div className="flex flex-col gap-1.5 border-t border-line px-4 pt-3" data-alert-overrides={workload}>
      <span className="text-[10.5px] font-medium tracking-[0.04em] text-ghost uppercase">Alert rules for this {kind}</span>
      {!allowed ? (
        <span className="text-[11px] text-faint">Reading them needs the &apos;configure&apos; permission.</span>
      ) : rules.status !== "ready" || !rules.data ? (
        <ReadState resource={rules} what={what} rows={2} />
      ) : (
        <RuleList data={rules.data} kind={kind} all={all} onAll={() => setAll((v) => !v)} onEdit={setEditing} />
      )}
      {sent && <OverrideSent sent={sent} />}
      {editing && rules.data && (
        <OverrideDialog
          workload={workload}
          row={editing}
          reviewed={rules.data.reviewed === true}
          onClose={() => setEditing(null)}
          onDone={(filed) => {
            setEditing(null);
            setSent(filed);
            rules.reload();
          }}
        />
      )}
    </div>
  );
}

/** A loosening filed for review (202 `{change}`): nothing applied yet; a second administrator approves it (second_person_admin). */
export function OverrideSent({ sent }: { sent: SentForApproval }) {
  return <SentForApprovalLine sent={sent} what="The alert-rule change" who="a second administrator" />;
}

/** The overridden families, or every family's rule; each row opens the override dialog (none for a fixed family). */
export function RuleList({ data, kind = "agent", all, onAll, onEdit }: { data: WorkloadRules; kind?: RuleOwner; all: boolean; onAll: () => void; onEdit: (row: WorkloadRuleRow) => void }) {
  const overridden = data.rules.filter((r) => r.override);
  const shown = all ? data.rules : overridden;
  return (
    <div className="flex flex-col">
      <span className="flex flex-wrap items-center gap-2 text-[11px] text-faint">
        <span data-overridden={overridden.length}>
          {overridden.length ? `${overridden.length} of ${data.rules.length} families overridden for this ${kind}.` : `Every family follows its deployment rule (${data.rules.length} families).`}
        </span>
        <Button size="sm" variant="solid" tone="neutral" onClick={onAll} aria-expanded={all}>
          {all ? "Show only the overrides" : "Every family's rule"}
        </Button>
      </span>
      {shown.length > 0 && (
        <ul className="mt-1 flex flex-col" aria-label={`Alert rules for this ${kind}`}>
          {shown.map((r) => (
            <li key={r.family} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-1.5" data-family={r.family}>
              <span className="min-w-0 grow basis-[12rem] text-[12px] text-fg">{r.label}</span>
              <span className="tnum text-[11.5px] text-dim" data-applies={r.family}>
                {ruleNowText(r.applies)}
              </span>
              {r.fixed ? <Tag>always alerts</Tag> : r.override ? <Tag tone="warn">override</Tag> : <Tag>deployment rule</Tag>}
              {r.fixed ? (
                <Button size="sm" variant="solid" tone="neutral" disabled title="Child safety is never overridden for one workload: its alert always reaches a person.">
                  Change
                </Button>
              ) : (
                <Button size="sm" variant="solid" tone="neutral" permission="configure" aria-haspopup="dialog" onClick={() => onEdit(r)}>
                  Change
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A draft that starts from what applies to the workload now, its window in the evaluator's whole minutes. */
export const draftOf = (row: WorkloadRuleRow): OverrideDraft => ({
  enabled: row.applies.enabled !== false,
  threshold: row.applies.threshold,
  windowMin: row.applies.windowS === null ? null : wholeMinutes(row.applies.windowS),
});

/** What a failed write shows: the service's sentence (a 409 `needs_target` says nothing was written), or the unavailable line. */
const failureOf = (e: unknown): ApiError | null => (e instanceof ApiError ? e : null);

/**
 * What the dialog says before "Remove the override" while review is on: removing puts the family's deployment rule back, and
 * the service reviews that when it loosens what applies now. The family's rule is read only then (`GET /api/alerts/rules`).
 * Nothing is said while that read is out; when it fails, the line says it is not known (the service still decides on press).
 */
export function RemovalLine({ row, family }: { row: WorkloadRuleRow; family: Resource<AlertRule[]> }) {
  if (family.status === "loading") return null;
  const loosens = family.status === "ready" ? removalLoosens(row.applies, family.data?.find((r) => r.family === row.family)) : null;
  if (loosens === false) return null;
  if (loosens === true)
    return (
      <span className="text-[11.5px] text-warn" data-removal-loosens>
        Removing the override loosens the rule, so it waits for a second administrator.
      </span>
    );
  return (
    <span className="text-[11.5px] text-faint" data-removal-loosens="unknown">
      Whether removing it waits for a second administrator is not known: the family&apos;s rule could not be read.
    </span>
  );
}

/** The override of one family, in the shell's modal: change it, or remove it so the family's rule applies again. */
export function OverrideDialog({ workload, row, reviewed, onClose, onDone }: { workload: string; row: WorkloadRuleRow; reviewed: boolean; onClose: () => void; onDone: (sent: SentForApproval | null) => void }) {
  const family = useResource<AlertRule[]>(reviewed && row.override ? securityPath("alertRules") : null, readOr(alertRulesOf, "GET /api/alerts/rules", "a list of rules"));
  const [draft, setDraft] = useState<OverrideDraft>(() => draftOf(row));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [plain, setPlain] = useState("");
  const problem = overrideProblem(draft);
  const loosens = overrideLoosens(row.applies, draft);
  const send = async (d: OverrideDraft | null) => {
    setBusy(true);
    setError(null);
    setPlain("");
    try {
      const out = await saveWorkloadRules(workload, overrideBody(row.family, d));
      onDone(out.sent);
    } catch (e) {
      const api = failureOf(e);
      if (api) setError(api);
      else setPlain((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const num = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  return (
    <DrillModal title={`Alert rule: ${row.label}`} subtitle={`For ${workload} only · applies now: ${ruleNowText(row.applies)}`} size="md" onClose={busy ? () => {} : onClose}>
      <div className="flex flex-col gap-3 px-4 py-4" data-override-dialog={row.family}>
        <Checkbox label="Alerts on" checked={draft.enabled} onChange={(v) => setDraft((d) => ({ ...d, enabled: v }))} />
        <Field label="Detections that open an alert">
          <Input type="number" value={draft.threshold === null ? "" : String(draft.threshold)} onChange={(v) => setDraft((d) => ({ ...d, threshold: num(v) }))} aria-label="Detections that open an alert" disabled={busy} />
        </Field>
        <Field label="Within (minutes)">
          <Input type="number" value={draft.windowMin === null ? "" : String(draft.windowMin)} onChange={(v) => setDraft((d) => ({ ...d, windowMin: num(v) }))} aria-label="Within (minutes)" disabled={busy} />
        </Field>
        {problem && <span className="text-[11.5px] text-err">{problem}</span>}
        {reviewed && loosens && (
          <span className="text-[11.5px] text-warn" data-loosens>
            This loosens the rule, so it waits for a second administrator.
          </span>
        )}
        {reviewed && row.override && <RemovalLine row={row} family={family} />}
        <FailureLine error={error} />
        {plain && <span className="text-[11.5px] text-err">{plain}</span>}
        <div className="flex flex-wrap justify-end gap-2">
          {row.override && (
            <Button size="sm" variant="solid" tone="err" permission="configure" disabled={busy} onClick={() => void send(null)}>
              Remove the override
            </Button>
          )}
          <Button size="sm" variant="solid" tone="neutral" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={Boolean(problem)} onClick={() => void send(draft)}>
            Save the override
          </Button>
        </div>
      </div>
    </DrillModal>
  );
}
