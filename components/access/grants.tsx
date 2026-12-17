"use client";

import { useState } from "react";
import { Button, Mono, useGate } from "../ui";
import { Field, Input } from "../forms";
import { Pick, PickMany } from "../select";
import { ConfirmModal, DrillModal } from "../drill";
import { Chips, type Chip } from "../filters";
import { changeGrant, createGrant, readApps, readGrants, readMachines, readScopeTree, readUsers, revokeGrant, unavailableText, type Grant, type GrantFilter, type PrincipalRef, type Read } from "@/lib/api/access-ui";
import { AccessPage, Answered, DateInput, Fact, GrantStateTag, GrantTable, Notice, Problem, ScopeChips, Unserved, WhenBy, useRead, useUsers, writeOutcome } from "./parts";
import { APPROVALS_HREF, WAITING_LINE, day, isBreakGlassGrant, endOfDay, flatten, grantProblems, grantState, isEnvSeedGrant, scopeForest, seedLine } from "./logic";

/**
 * Grants: a role of an app, held by a person, a machine or an Entra group, at some scopes (none means global),
 * until an expiry, reviewed by a date, asked for by a ticket. The service filters by standing (live by default);
 * a row opens the grant in a modal with what can be done to it. "Grant access" opens the form in a modal.
 */

type StateFilter = GrantFilter;
/** Pending: a grant sent for a second person's approval (second_person_admin on), which the default `live` view leaves out. */
export const FILTERS: { id: StateFilter; label: string }[] = [
  { id: "live", label: "Live" },
  { id: "pending", label: "Pending" },
  { id: "expired", label: "Expired" },
  { id: "revoked", label: "Revoked" },
  { id: "all", label: "All" },
];

/** What an empty answer of each filter says: there are none of that standing. */
export function grantsEmptyLine(filter: StateFilter): string {
  if (filter === "live") return "No grant is live.";
  if (filter === "pending") return "No grant is waiting for a second person.";
  return `No ${filter === "all" ? "" : `${filter} `}grant.`;
}

export function GrantsView() {
  const [now] = useState(() => Date.now());
  const [filter, setFilter] = useState<StateFilter>("live");
  const { read, reload } = useRead(() => readGrants({ state: filter }), [filter]);
  const [open, setOpen] = useState<Grant | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const chips: Chip[] = FILTERS.map((f) => ({ value: f.id, label: f.label, active: f.id === filter, count: f.id === filter && read?.state === "ok" ? read.data.length : undefined }));

  return (
    <AccessPage
      title="Grants"
      line="Who holds which role, where, until when, and on whose ticket."
      actions={
        <Button size="sm" variant="solid" tone="ink" permission="iam" disabled={read?.state !== "ok"} title={read?.state === "unavailable" ? unavailableText(read) : undefined} onClick={() => setAdding(true)}>
          Grant access
        </Button>
      }
    >
      <Notice notice={notice} onDismiss={() => setNotice(null)} />
      <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
        <div className="border-b border-line px-4 py-2">
          <Chips items={chips} onToggle={(v) => setFilter(v as StateFilter)} />
        </div>
        <div className={read?.state === "ok" ? "" : "p-3"}>
          <Answered read={read} what="The grants could not be read" compact>
            {(grants) => <GrantTable grants={grants} now={now} onOpen={setOpen} empty={grantsEmptyLine(filter)} />}
          </Answered>
        </div>
      </section>
      {open && (
        <GrantDetail
          grant={open}
          now={now}
          onClose={() => setOpen(null)}
          onChanged={(text) => {
            setNotice({ tone: "ok", text });
            setOpen(null);
            reload();
          }}
        />
      )}
      {adding && (
        <GrantDialog
          onClose={() => setAdding(false)}
          onDone={(text) => {
            setNotice({ tone: "ok", text });
            setAdding(false);
            reload();
          }}
        />
      )}
    </AccessPage>
  );
}

/* ═══════════════════ one grant ═══════════════════ */

/**
 * What a grant's modal offers: a pending grant (contract 16 section 7.1) gets "Go to page" to the inbox and no edit or
 * Revoke; an ended one gets neither; any other gets both.
 */
export function grantModal(g: Grant, now: number): { pending: boolean; ended: boolean; editable: boolean; href: string | undefined } {
  const s = grantState(g, now);
  const pending = s === "pending";
  const ended = s === "revoked" || s === "expired";
  return { pending, ended, editable: !pending && !ended, href: pending ? APPROVALS_HREF : undefined };
}

/** A break-glass grant's reason, as a fact of its modal (its expiry is the Expires fact). Nothing for another grant. */
export function BreakGlassFact({ grant: g }: { grant: Grant }) {
  if (!isBreakGlassGrant(g.ticket)) return null;
  return <Fact k="Break-glass reason">{g.breakGlassReason ?? "none recorded"}</Fact>;
}

/** The inbox request a pending grant waits on, as a fact of its modal. */
export function PendingFact({ grant: g }: { grant: Grant }) {
  return <Fact k="Inbox request">{g.requestId ? <Mono className="text-[11px]">{g.requestId}</Mono> : "not named by the service"}</Fact>;
}

/** Why a grant is flagged, in one line: the directory sync flags the grants of a person who moved or left in Entra. */
export const FLAG_LINE = "Its holder moved or left in Entra: review whether it still fits.";
export function FlagFact() {
  return (
    <Fact k="Flagged">
      <span className="text-warn" data-flag-line>
        {FLAG_LINE}
      </span>
    </Fact>
  );
}

export function PendingLine() {
  return (
    <p className="text-[12px] text-dim" data-pending>
      {WAITING_LINE}: it decides nothing until approved in the inbox.
    </p>
  );
}

export function GrantDetail({ grant: g, now, onClose, onChanged }: { grant: Grant; now: number; onClose: () => void; onChanged: (text: string) => void }) {
  const users = useUsers();
  /**
   * The dates and Revoke change the grant: without `iam` the dialog is the record alone (its Expires and Review due are facts
   * above) with the read-only line, never fields beside a Save the reader cannot press (QJ-F12, W3-access-ui-17).
   */
  const gate = useGate("iam");
  const [expires, setExpires] = useState(g.expiresAt?.slice(0, 10) ?? "");
  const [review, setReview] = useState(g.reviewDueAt?.slice(0, 10) ?? "");
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const [revoking, setRevoking] = useState(false);
  const [reason, setReason] = useState("");
  const { ended, pending, href } = grantModal(g, now);
  const patch: { expires_at?: string; review_due_at?: string } = {};
  if (expires && expires !== g.expiresAt?.slice(0, 10)) patch.expires_at = endOfDay(expires) ?? undefined;
  if (review && review !== g.reviewDueAt?.slice(0, 10)) patch.review_due_at = endOfDay(review) ?? undefined;
  const changed = Object.keys(patch).length > 0;

  const save = async () => {
    setBusy("save");
    setProblem("");
    const out = writeOutcome(await changeGrant(g.id, patch), `Grant of ${g.role} to ${g.principal.label} updated.`);
    setBusy("");
    if (out.tone === "ok") onChanged(out.text);
    else setProblem(out.text);
  };
  const revoke = async () => {
    setBusy("revoke");
    setProblem("");
    const out = writeOutcome(await revokeGrant(g.id, reason.trim()), `Revoked ${g.role} from ${g.principal.label}.`);
    setBusy("");
    if (out.tone === "ok") onChanged(out.text);
    else {
      setRevoking(false);
      setProblem(out.text);
    }
  };

  return (
    <DrillModal title={`${g.role} on ${g.app}`} subtitle={`${g.principal.label} · ${g.principal.kind}`} size="md" href={href} onClose={onClose}>
      <div className="flex flex-col gap-4 p-4">
        <div>
          <Fact k="State">
            <GrantStateTag grant={g} now={now} />
          </Fact>
          {pending && <PendingFact grant={g} />}
          <BreakGlassFact grant={g} />
          {g.reviewFlag && <FlagFact />}
          <Fact k="Scopes">
            <ScopeChips grant={g} />
          </Fact>
          {g.actions && <Fact k="Actions">{g.actions.length ? g.actions.join(", ") : "none"}</Fact>}
          <Fact k="Ticket">{g.ticket ? <Mono>{g.ticket}</Mono> : "none recorded"}</Fact>
          <Fact k="Granted"><WhenBy at={g.grantedAt} by={g.grantedBy} users={users} /></Fact>
          <Fact k="Expires">{g.expiresAt ? day(g.expiresAt) : "no expiry"}</Fact>
          <Fact k="Review due">{g.reviewDueAt ? day(g.reviewDueAt) : "none set"}</Fact>
          {g.reviewedAt && <Fact k="Last reviewed"><WhenBy at={g.reviewedAt} by={g.reviewedBy} users={users} /></Fact>}
          {g.revokedAt && <Fact k="Revoked"><WhenBy at={g.revokedAt} by={g.revokedBy} users={users} tail={g.revokeReason ? `: ${g.revokeReason}` : undefined} /></Fact>}
          <Fact k="Grant id">
            <Mono className="text-[11px]">{g.id}</Mono>
          </Fact>
        </div>
        {pending && <PendingLine />}
        {!ended && !pending && gate.off && (
          <span className="text-[11.5px] text-faint" data-read-only>
            {gate.why}
          </span>
        )}
        {!ended && !pending && !gate.off && (
          <div className="flex flex-col gap-3 rounded-md border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              {!isEnvSeedGrant(g.ticket) && (
                <Field label="Expires">
                  <DateInput label="Expires" value={expires} onChange={setExpires} />
                </Field>
              )}
              <Field label="Review by">
                <DateInput label="Review by" value={review} onChange={setReview} />
              </Field>
            </div>

            <span className="flex flex-wrap justify-end gap-2">
              {isEnvSeedGrant(g.ticket) ? (
                <span className="self-center text-[11.5px] text-faint" data-env-seed>
                  {seedLine(g.ticket)}
                </span>
              ) : (
                <Button size="sm" variant="solid" tone="err" permission="iam" disabled={Boolean(busy)} onClick={() => setRevoking(true)}>
                  Revoke
                </Button>
              )}
              <Button size="sm" variant="solid" tone="ink" permission="iam" loading={busy === "save"} disabled={!changed} onClick={save}>
                Save dates
              </Button>
            </span>
          </div>
        )}
        {problem && <Problem message={problem} />}
      </div>
      {revoking && (
        <ConfirmModal title={`Revoke ${g.role} from ${g.principal.label}?`} go="Revoke now" loading={busy === "revoke"} permission="iam" onGo={revoke} onClose={() => setRevoking(false)}>
          <Field label="Reason" hint="Kept with the grant and in the audit trail.">
            <Input value={reason} onChange={setReason} placeholder="Left the team" />
          </Field>
        </ConfirmModal>
      )}
    </DrillModal>
  );
}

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
