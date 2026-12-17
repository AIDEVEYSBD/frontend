"use client";

import { useState } from "react";
import { Button } from "../ui";
import { Field, Input } from "../forms";
import { Pick, PickMany } from "../select";
import { DrillModal } from "../drill";
import { createGrant, readApps, readMachines, readScopeTree, readUsers, type PrincipalRef, type Read } from "@/lib/api/access-ui";
import { DateInput, Problem, Unserved, useRead, writeOutcome } from "./parts";
import { endOfDay, flatten, grantProblems, scopeForest } from "./logic";

/**
 * The grant form the access data editor opens (its "Grant" on the grants table). Users and access has its own Give access
 * wizard; this form stays for the editor's grid, where a ticket carries over from row to row.
 */

/* ═══════════════════ the grant form ═══════════════════ */

type Kind = "user" | "machine" | "group";
type Option = { id: string; label: string };

/** The form to grant a role. Its pickers read the users, machines, apps and scopes doors; one not served says so in place. */
/**
 * Grant a role. `ticket` prefills the ticket field (the access data editor passes the reason last used in the session);
 * the ticket is also sent as the change's `reason`, so the audit trail names it.
 */
export function GrantDialog({ onClose, onDone, principal, ticket: prefill = "" }: { onClose: () => void; onDone: (text: string, ticket: string) => void; principal?: { kind: Kind; id: string; label: string }; ticket?: string }) {
  const [now] = useState(() => Date.now());
  const users = useRead(async (): Promise<Read<Option[]>> => {
    const r = await readUsers();
    return r.state === "ok" ? { state: "ok", data: r.data.map((u) => ({ id: u.id, label: u.email ? `${u.name} (${u.email})` : u.name })) } : r;
  }).read;
  const machines = useRead(async (): Promise<Read<Option[]>> => {
    const r = await readMachines();
    return r.state === "ok" ? { state: "ok", data: r.data.map((m) => ({ id: m.id, label: `${m.name} · ${m.kind}` })) } : r;
  }).read;
  const apps = useRead(() => readApps()).read;
  const scopes = useRead(() => readScopeTree()).read;

  const [kind, setKind] = useState<Kind>(principal?.kind ?? "user");
  const [principalId, setPrincipalId] = useState(principal?.id ?? "");
  const [groupLabel, setGroupLabel] = useState("");
  const [app, setApp] = useState("");
  const [role, setRole] = useState("");
  const [scopeRefs, setScopeRefs] = useState<string[]>([]);
  const [expires, setExpires] = useState("");
  const [review, setReview] = useState("");
  const [ticket, setTicket] = useState(prefill);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [tried, setTried] = useState(false);

  const appList = apps?.state === "ok" ? apps.data : [];
  const theApp = appList.find((a) => a.name === app);
  const roles = theApp?.roles ?? [];
  const scopeOptions = scopes?.state === "ok" ? flatten(scopeForest(scopes.data.values).roots).map((n) => ({ value: n.value.ref, label: `${"· ".repeat(n.depth)}${n.value.ref}${n.value.label ? ` (${n.value.label})` : ""}` })) : [];
  const problems = grantProblems({ principalId: principalId.trim(), app, role, expiresAt: expires, reviewDueAt: review, ticket }, now);
  const source = kind === "machine" ? machines : users;

  const send = async () => {
    setTried(true);
    if (problems.length) return;
    setBusy(true);
    setProblem("");
    const ref: PrincipalRef = kind === "user" ? { user: principalId } : kind === "machine" ? { machine: principalId } : groupLabel.trim() ? { group: principalId.trim(), label: groupLabel.trim() } : { group: principalId.trim() };
    const r = await createGrant({ principal: ref, app, role, scopes: scopeRefs, granted_via: ticket.trim(), expires_at: endOfDay(expires) ?? undefined, review_due_at: endOfDay(review) ?? undefined, reason: ticket });
    setBusy(false);
    const out = writeOutcome(r, `Granted ${role} on ${app}.`);
    if (out.tone === "ok") onDone(out.text, ticket.trim());
    else setProblem(out.text);
  };

  return (
    <DrillModal title="Grant access" subtitle={principal ? `to ${principal.label}` : undefined} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        {!principal && (
          <div className="grid gap-3 sm:grid-cols-[150px_1fr]">
            <Field label="To">
              <Pick
                size="md"
                value={kind}
                onChange={(v) => {
                  setKind(v);
                  setPrincipalId("");
                }}
                options={[
                  { value: "user", label: "A person" },
                  { value: "machine", label: "A machine" },
                  { value: "group", label: "An Entra group" },
                ]}
              />
            </Field>
            {kind === "group" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Group object id">
                  <Input value={principalId} onChange={setPrincipalId} mono />
                </Field>
                <Field label="Label">
                  <Input value={groupLabel} onChange={setGroupLabel} placeholder="SOC analysts" />
                </Field>
              </div>
            ) : (
              <Field label={kind === "machine" ? "Machine" : "Person"}>
                {!source ? (
                  <span className="text-[12px] text-faint">Reading…</span>
                ) : source.state === "ok" ? (
                  source.data.length ? (
                    <Pick size="md" value={principalId} onChange={setPrincipalId} options={[{ value: "", label: "Choose…" }, ...source.data.map((x) => ({ value: x.id, label: x.label }))]} />
                  ) : (
                    <span className="text-[12px] text-dim">{kind === "machine" ? "No machine principal is known." : "No person is known yet."}</span>
                  )
                ) : (
                  <Unserved read={source} />
                )}
              </Field>
            )}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="App">
            {!apps ? (
              <span className="text-[12px] text-faint">Reading…</span>
            ) : apps.state === "ok" ? (
              <Pick
                size="md"
                value={app}
                onChange={(v) => {
                  setApp(v);
                  setRole("");
                }}
                options={[{ value: "", label: "Choose…" }, ...appList.map((a) => ({ value: a.name, label: a.label ?? a.name }))]}
              />
            ) : (
              <Unserved read={apps} />
            )}
          </Field>
          <Field label="Role">
            <Pick size="md" value={role} onChange={setRole} disabled={!theApp} options={[{ value: "", label: theApp ? (roles.length ? "Choose…" : "This app has no roles") : "Choose the app first" }, ...roles.map((r) => ({ value: r.name, label: r.label ?? r.name }))]} />
          </Field>
        </div>
        <Field label="Scopes" hint="None chosen: a global grant.">
          {!scopes ? (
            <span className="text-[12px] text-faint">Reading…</span>
          ) : scopes.state === "ok" ? (
            scopeOptions.length ? <PickMany size="md" values={scopeRefs} onChange={setScopeRefs} options={scopeOptions} placeholder="Global" /> : <span className="text-[12px] text-dim">No scope is defined.</span>
          ) : (
            <Unserved read={scopes} />
          )}
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Ticket">
            <Input value={ticket} onChange={setTicket} placeholder="RITM0012345" mono />
          </Field>
          <Field label="Expires">
            <DateInput label="Expires" value={expires} onChange={setExpires} />
          </Field>
          <Field label="Review by">
            <DateInput label="Review by" value={review} onChange={setReview} />
          </Field>
        </div>
        {tried && problems.length > 0 && <Problem message={problems.join(" ")} />}
        {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="iam" loading={busy} onClick={send}>
            Grant
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
