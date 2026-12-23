"use client";

import { useState } from "react";
import type { RegistryTool } from "@/lib/api/l2";
import { proposePolicyChange, targetKindsOf } from "@/lib/api/l9";
import { ApiError, sendJson } from "@/lib/api/shell";
import { DEFAULT_MASS_ACTION, RISKS, changeOff, changedFields, draftOfLimit, limitsOf, modeOf, needsReview, toolPolicyOf, toolPolicyRows, type LimitDraft, type Mode, type Risk, type ToolPolicy } from "@/lib/app-tool-policy";
import { useResource } from "@/components/shell/resource";
import { Input, Select, Switch, Textarea } from "../forms";
import { DrillModal } from "../drill";
import { Failure } from "../pending";
import { PickSome } from "../pick/pick";
import { Part, ReviewRows, WizardModal } from "../pick/wizard";
import { Button } from "../ui";

/**
 * An application's tool calls: what its policy lets it call and when a person decides (read from
 * `GET /api/applications/{id}`), and the wizard that changes it. A policy nobody approved yet changes at once
 * (`PATCH /api/applications`); an approved one is proposed for review (`POST /api/policy/changes`).
 */

interface Read {
  policy: ToolPolicy;
  approved: boolean;
  mode: Mode;
}

function readOf(body: unknown): Read {
  const o = (body ?? {}) as { policy?: unknown; enforcement?: unknown; approval?: { state?: string } | null };
  if (!o.policy) throw new Error("the application was answered without its policy");
  return { policy: toolPolicyOf(o.policy), approved: o.approval?.state === "approved", mode: modeOf(o.enforcement) };
}

export function AppToolPolicy({ id, name, removed, onChanged }: { id: string; name: string; removed: boolean; onChanged?: () => void }) {
  const read = useResource(`/api/applications/${encodeURIComponent(id)}`, readOf);
  const [editing, setEditing] = useState(false);
  // Only an approved policy is held to a reviewed change; what the service can review is asked then.
  const approved = read.data?.approved === true;
  const targets = useResource(approved ? "/api/policy/targets" : null, targetKindsOf);
  const second = useResource(approved ? "/api/controls/settings" : null, (b) => ((b as { controls?: { key: string; value: unknown }[] }).controls ?? []).find((c) => c.key === "second_person")?.value !== "off");
  const waiting = approved && !((targets.data && second.data !== undefined) || targets.error || second.error);
  const why = waiting ? "Reading what can be changed" : changeOff(approved, second.data !== false, targets.data?.targets.find((t) => t.kind === "application")?.fields ?? []);
  return (
    <section className="flex flex-col gap-3" data-app-tool-policy="">
      <span className="flex flex-wrap items-center gap-2">
        <h3 className="m-0 text-[13px] font-semibold">Its tool calls</h3>
        <span className="grow" />
        {read.data && !removed && (
          <Button size="sm" variant="solid" tone="neutral" permission="configure" disabled={Boolean(why)} title={why || undefined} onClick={() => setEditing(true)}>
            Change
          </Button>
        )}
      </span>
      <div className="rounded-md border border-line bg-surface px-4 py-3">
        {read.data ? <ReviewRows rows={toolPolicyRows(read.data.policy, read.data.mode)} /> : read.error ? <Failure inline what="Its tool policy could not be read" message={read.error.text} /> : <span className="text-[11.5px] text-faint">Reading&hellip;</span>}
      </div>
      {editing && read.data && (
        <ToolPolicyWizard
          id={id}
          name={name}
          now={read.data}
          onClose={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            read.reload();
            onChanged?.();
          }}
        />
      )}
    </section>
  );
}

const STEPS = ["Tools", "When a person decides", "Limits", "Review"] as const;
const NO_GATE = "No gate of its own";

function ToolPolicyWizard({ id, name, now, onClose, onDone }: { id: string; name: string; now: Read; onClose: () => void; onDone: () => void }) {
  const [at, setAt] = useState(0);
  const [grants, setGrants] = useState(now.policy.grants);
  const [gate, setGate] = useState<Risk | null>(now.policy.gate_at);
  const [review, setReview] = useState(now.policy.review_before_sinks);
  const [most, setMost] = useState(now.policy.mass_action === null ? "" : String(now.policy.mass_action));
  const [limits, setLimits] = useState<LimitDraft[]>(now.policy.argument_limits.map(draftOfLimit));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [proposed, setProposed] = useState("");
  const tools = useTools();

  const kept = limits.filter((l) => !l.tool || grants.includes(l.tool));
  const read = limitsOf(kept, grants);
  const count = most.trim() === "" ? null : Number(most);
  const badCount = count !== null && (!Number.isInteger(count) || count < 1);
  const after: ToolPolicy = { grants, gate_at: gate, review_before_sinks: review, argument_limits: read.limits, mass_action: badCount ? null : count };
  const changed = changedFields(now.policy, after);
  const nothing = Object.keys(changed).length === 0;
  const problems = [...(at >= 1 && badCount ? ["Repeated calls: a whole number of 1 or more, or empty for the default."] : []), ...(at >= 2 ? read.problems : []), ...(failed ? [failed] : [])];

  const send = async () => {
    setBusy(true);
    setFailed("");
    try {
      await sendJson("PATCH", "/api/applications", { id, policy: changed });
      onDone();
    } catch (e) {
      if (!(e instanceof ApiError) || !needsReview(e.status, e.body)) return setFailed((e as Error).message);
      try {
        const made = await proposePolicyChange({ target: { kind: "application", id }, proposed: changed, effective_at: null, reason: reason.trim() });
        setProposed(`Proposed for review as ${made.id}. It applies once someone else approves it.`);
      } catch (refused) {
        setFailed((refused as Error).message);
      }
    } finally {
      setBusy(false);
    }
  };

  if (proposed)
    return (
      <DrillModal title={`Tool calls: ${name}`} size="md" onClose={onDone}>
        <p className="m-0 p-4 text-[12.5px]">{proposed}</p>
      </DrillModal>
    );

  const last = at === STEPS.length - 1;
  const stop = (at === 1 && badCount) || (at === 2 && read.problems.length > 0) || (last && (nothing || badCount || read.problems.length > 0 || (now.approved && !reason.trim())));
  return (
    <WizardModal
      title={`Tool calls: ${name}`}
      steps={STEPS}
      at={at}
      busy={busy}
      problems={problems}
      onClose={onClose}
      onBack={() => setAt(at - 1)}
      primary={{
        label: last ? (now.approved ? "Send for review" : "Save") : "Next",
        disabled: stop,
        title: last && nothing ? "Nothing changed yet" : last && now.approved && !reason.trim() ? "Say why first" : undefined,
        onClick: () => (last ? void send() : setAt(at + 1)),
      }}
    >
      {at === 0 && (
        <Part label="Tools it may call">
          <PickSome
            label="Tools"
            options={tools.options(grants)}
            failed={tools.failed}
            value={grants}
            onChange={setGrants}
            empty="No tool is registered on this deployment."
            moreTitle="Choose tools"
          />
        </Part>
      )}
      {at === 1 && (
        <>
          <Part label="A call waits for a person from risk">
            <Select options={[NO_GATE, ...RISKS]} value={gate ?? NO_GATE} onChange={(v) => setGate(v === NO_GATE ? null : (v as Risk))} aria-label="A call waits for a person from risk" />
          </Part>
          <Part label="Review before sending" hint="Each call of a tool that sends or changes something outside waits for a person. Fetches and findings do not.">
            <Switch checked={review} onChange={setReview} label={review ? "On" : "Off"} />
          </Part>
          <Part label="Repeated calls" hint={`Calls of one outside-acting tool in an hour before each further one waits. Empty: ${DEFAULT_MASS_ACTION}.`}>
            <Input type="number" value={most} onChange={setMost} invalid={badCount} aria-label="Repeated calls before a person decides" placeholder={String(DEFAULT_MASS_ACTION)} />
          </Part>
        </>
      )}
      {at === 2 && (
        <Part label="Argument limits" hint="A call outside a limit is refused.">
          {kept.map((l, i) => {
            const set = (patch: Partial<LimitDraft>) => setLimits(kept.map((x, n) => (n === i ? { ...x, ...patch } : x)));
            return (
              <div key={i} className="flex flex-col gap-2 rounded-md border border-line p-3" data-limit={i}>
                <span className="grid gap-2 sm:grid-cols-2">
                  <Select options={["Choose a tool", ...grants]} value={l.tool || "Choose a tool"} onChange={(v) => set({ tool: grants.includes(v) ? v : "" })} aria-label={`Limit ${i + 1}: tool`} />
                  <Input value={l.arg} onChange={(v) => set({ arg: v })} placeholder="Argument, e.g. amount" aria-label={`Limit ${i + 1}: argument`} />
                </span>
                <span className="grid gap-2 sm:grid-cols-3">
                  <Input value={l.min} onChange={(v) => set({ min: v })} placeholder="At least" aria-label={`Limit ${i + 1}: at least`} />
                  <Input value={l.max} onChange={(v) => set({ max: v })} placeholder="At most" aria-label={`Limit ${i + 1}: at most`} />
                  <Input value={l.allowed} onChange={(v) => set({ allowed: v })} placeholder="Allowed values, comma apart" aria-label={`Limit ${i + 1}: allowed values`} />
                </span>
                <span>
                  <Button size="sm" variant="solid" tone="neutral" onClick={() => setLimits(kept.filter((_, n) => n !== i))}>
                    Remove
                  </Button>
                </span>
              </div>
            );
          })}
          <span>
            <Button size="sm" variant="solid" tone="neutral" disabled={!grants.length} title={grants.length ? undefined : "Grant a tool first"} onClick={() => setLimits([...kept, { tool: "", arg: "", min: "", max: "", allowed: "" }])}>
              Add a limit
            </Button>
          </span>
        </Part>
      )}
      {last && (
        <>
          <ReviewRows rows={toolPolicyRows(after, now.mode)} />
          {now.approved && (
            <Part label="Why">
              <Textarea value={reason} onChange={setReason} rows={2} aria-label="Why" />
            </Part>
          )}
        </>
      )}
    </WizardModal>
  );
}

/** The tools that can be granted now (`GET /api/attached/registry`), and any granted one no longer registered, so it can be taken off. */
function useTools() {
  const read = useResource("/api/attached/registry", (b) => ((b as { tools?: RegistryTool[] }).tools ?? []));
  return {
    failed: read.data ? null : (read.error?.text ?? null),
    options: (granted: string[]) => {
      if (!read.data) return null;
      const known = new Set(read.data.map((t) => t.name));
      return [...read.data.map((t) => ({ key: t.name, title: t.name, sub: `${t.label} · ${t.risk}` })), ...granted.filter((g) => !known.has(g)).map((g) => ({ key: g, title: g, sub: "No longer registered" }))];
    },
  };
}
