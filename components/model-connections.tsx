"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { DATA_CLASSES, type DataClass } from "@/lib/api/pending";
import {
  approveConnection,
  checkConnection,
  connectionOf,
  connectionsOf,
  checkModel,
  rejectConnection,
  removeConnection,
  type Connection,
  type ConnectionAuth,
  type ConnectionCheck,
  type ConnectionKind,
  type ConnectionProposal,
  type ConnectionsAnswer,
  type ModelCheck,
  type VaultState,
} from "@/lib/api/connections";
import { useMayApprove } from "@/lib/may-answer";
import { Button, Mono, Status, Tag, type Tone } from "./ui";
import { Checkbox } from "./forms";
import { Pick } from "./select";
import { Text } from "./builder/controls";
import { ConfirmModal, DrillModal } from "./drill";
import { Failure } from "./pending";
import { announceConfig } from "./providers";
import { EMPTY_EGRESS, egressFrom, egressProblem, egressRefusal, saveModelSettings, sentForApprovalOf, writeFailure, type EgressDraft, type SentForApproval } from "@/lib/api/security-ui";
import { sendJson, getJson } from "@/lib/api/shell";
import { SentForApprovalLine } from "./security/sent-for-approval";
import { connectionTermsById, connectionTermsOf, termsLine, type ConnectionTerms } from "@/lib/connections";

/**
 * Configuration → Models → Connections: where model calls can go.
 *
 * The deployment's own connections (its settings) are listed read-only. A
 * platform admin adds a Vertex AI project, an OpenAI-compatible endpoint or
 * Anthropic's API here; it is proposed, and used only once a second platform
 * admin approves it. Removal goes the same way. A key typed here goes to the
 * vault and the connection keeps only its name.
 *
 * Two checks, each on a click and never on load: a connection's Check reads
 * what it lists; "Check access" sends one real call of one output token to an
 * offered model, the way to confirm a model no list names (a CVP or private
 * model offered by name).
 */

const KIND_LABEL: Record<string, string> = { vertex: "Vertex AI", openai: "OpenAI-compatible", anthropic: "Anthropic" };

const STATE: Record<string, { label: string; tone: Tone }> = {
  active: { label: "Active", tone: "ok" },
  proposed: { label: "Proposed", tone: "warn" },
  removal_proposed: { label: "Removal proposed", tone: "warn" },
  rejected: { label: "Rejected", tone: "err" },
};

const INPUT =
  "h-8 w-full rounded-md border border-line-strong bg-field px-2.5 text-[13px] text-fg placeholder:text-ghost focus:outline-none focus-visible:border-fg focus-visible:ring-2 focus-visible:ring-fg/15";

const csv = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

function when(iso: string | null): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  return Number.isNaN(t) ? iso : new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** Where a connection sends calls, in one line. */
function addressOf(c: Connection): string {
  if (c.kind === "vertex") return [c.project ?? "project not stated", c.location ?? "location not stated"].join(" · ") + (c.publishers.length ? ` · +${c.publishers.join(", ")}` : "");
  if (c.kind === "anthropic") return c.base_url ?? "Anthropic's API";
  return c.base_url ?? "address not stated";
}

const needsKey = (c: Pick<Connection, "kind" | "auth">) => c.kind === "anthropic" || (c.kind === "openai" && c.auth !== "none");

/* ═══════════════════ The panel ═══════════════════ */

export function ModelConnections({ onModelsChanged }: { /** An offered model was added or confirmed: the page reads the offered list again. */ onModelsChanged?: () => void }) {
  const [answer, setAnswer] = useState<ConnectionsAnswer | null>(null);
  /** Each connection's attested terms and warning, read from the same answer (W3-security-ui-26). */
  const [terms, setTerms] = useState<Record<string, ConnectionTerms>>({});
  const [error, setError] = useState("");
  const [said, setSaid] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [modal, setModal] = useState<
    | null
    | { kind: "add" }
    | { kind: "model" }
    | { kind: "access" }
    | { kind: "check"; c: Connection }
    | { kind: "remove"; c: Connection }
    | { kind: "reject"; c: Connection }
  >(null);

  const load = useCallback(() => {
    getJson<unknown>("/api/models/connections")
      .then((d) => {
        if (!d || typeof d !== "object" || !Array.isArray((d as { connections?: unknown }).connections)) throw new Error("GET /api/models/connections answered without a connections list");
        setAnswer(connectionsOf(d));
        setTerms(connectionTermsById(d));
        setError("");
      })
      .catch((e) => setError((e as Error).message));
  }, []);
  useEffect(load, [load]);

  const changed = (text: string) => {
    setSaid({ tone: "ok", text });
    setModal(null);
    load();
    // The endpoints and the offered models' chips follow the connections.
    announceConfig();
  };

  const approve = async (c: Connection) => {
    setBusy(c.id);
    setSaid(null);
    try {
      const after = await approveConnection(c.id);
      changed(after.state === "active" ? `${after.label} is active.` : `${after.label} removed.`);
    } catch (e) {
      setSaid({ tone: "err", text: (e as Error).message });
    } finally {
      setBusy("");
    }
  };

  const rows = answer?.connections ?? [];
  const barredFrom = useMayApprove("model_connection", rows.some((c) => c.state === "proposed" || c.state === "removal_proposed"), answer);
  const active = rows.filter((c) => c.state === "active" || c.state === "removal_proposed");
  const vaultLine = answer && !answer.vault.ok && rows.some((c) => c.source === "console" && c.state !== "rejected" && needsKey(c));

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <Button size="sm" variant="solid" tone="ink" permission="configure" onClick={() => setModal({ kind: "add" })}>
          Add connection
        </Button>
        <Button size="sm" variant="solid" tone="neutral" permission="configure" disabled={!answer} onClick={() => setModal({ kind: "model" })}>
          Add a model by name
        </Button>
        <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => setModal({ kind: "access" })}>
          Check access
        </Button>
        <span className="grow" />
        {answer && (
          <span className="tnum text-[11px] text-faint">
            {rows.length} connection{rows.length === 1 ? "" : "s"}
          </span>
        )}
      </div>

      {error && (
        <div className="border-b border-line px-4 py-2.5">
          <Failure what="The connections could not be read" message={error} />
        </div>
      )}
      {said && (
        <p role={said.tone === "err" ? "alert" : undefined} className={`border-b border-line px-4 py-2 text-[11.5px] leading-[1.5] ${said.tone === "err" ? "text-err" : "text-ok"}`}>
          {said.text}
        </p>
      )}
      {vaultLine && <VaultLine vault={answer.vault} />}
      {!answer && !error && <p className="px-4 py-3 text-[11.5px] text-faint">Reading the connections&hellip;</p>}
      {answer && rows.length === 0 && <p className="px-4 py-3 text-[11.5px] text-dim">There are no connections.</p>}

      {rows.map((c) => {
        const st = STATE[c.state] ?? { label: c.state, tone: "neutral" as Tone };
        const pending = c.state === "proposed" || c.state === "removal_proposed";
        const barred = pending ? barredFrom(c.id) : "";
        return (
          <div key={c.id} className="flex flex-col gap-1.5 border-b border-line px-4 py-2.5 last:border-b-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <Tag>{KIND_LABEL[c.kind] ?? c.kind}</Tag>
              <span className="min-w-0 truncate text-[12.5px] font-semibold text-fg" title={c.label}>
                {c.label}
              </span>
              <Status tone={st.tone}>{st.label}</Status>
              {c.source === "deployment" && <span className="text-[11px] text-faint">from deployment settings</span>}
              <span className="grow" />
              <ConnectionActions c={c} barred={barred} busy={busy === c.id} onOpen={(kind) => setModal({ kind, c })} onApprove={() => approve(c)} />
            </div>
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 text-[11px]">
              <Mono className="min-w-0 break-all text-[11px] text-dim">{addressOf(c)}</Mono>
              {c.kind === "openai" && c.auth && <span className="text-faint">auth {c.auth}</span>}
              {c.secret && (
                <span className="text-faint">
                  key in vault <Mono className="text-[10.5px] text-dim">{c.secret}</Mono>
                </span>
              )}
              {c.model_names.length > 0 && <span className="text-faint">{c.model_names.length} model{c.model_names.length === 1 ? "" : "s"} named</span>}
              {c.source === "console" && c.proposed_by && (
                <span className="text-faint">
                  proposed by {c.proposed_by}
                  {c.proposed_at ? `, ${when(c.proposed_at)}` : ""}
                </span>
              )}
              {c.approved_by && c.state !== "proposed" && <span className="text-faint">approved by {c.approved_by}</span>}
              {c.state === "removal_proposed" && c.removal_proposed_by && (
                <span className="text-faint">
                  removal proposed by {c.removal_proposed_by}
                  {c.removal_proposed_at ? `, ${when(c.removal_proposed_at)}` : ""}
                </span>
              )}
            </div>
            {terms[c.id] && <ConnectionTermsLine terms={terms[c.id]} />}
            {barred && <span className="text-[11px] text-warn">{barred}</span>}
            {c.state === "rejected" && (
              <span className="text-[11px] text-err">
                Rejected{c.rejected_by ? ` by ${c.rejected_by}` : ""}
                {c.reason ? `: ${c.reason}` : ""}
              </span>
            )}
          </div>
        );
      })}

      {modal?.kind === "add" && answer && <AddConnection vault={answer.vault} onClose={() => setModal(null)} onDone={(c) => changed(c.state === "proposed" ? `${c.label} proposed; a second platform admin approves it.${"warning" in c && c.warning ? ` ${c.warning}` : ""}` : `${c.label} added.`)} />}
      {modal?.kind === "add" && !answer && (
        <DrillModal title="Add connection" size="md" onClose={() => setModal(null)}>
          <div className="p-4">
            <Failure what="The connections could not be read" message={error || "still reading"} />
          </div>
        </DrillModal>
      )}
      {modal?.kind === "model" && (
        <AddModel
          connections={active}
          onClose={() => setModal(null)}
          onOffered={() => {
            announceConfig();
            onModelsChanged?.();
          }}
        />
      )}
      {modal?.kind === "access" && (
        <CheckAccess
          connections={rows}
          onClose={() => setModal(null)}
          onConfirmed={() => {
            announceConfig();
            onModelsChanged?.();
          }}
        />
      )}
      {modal?.kind === "check" && <ConnectionCheckModal c={modal.c} onClose={() => setModal(null)} />}
      {modal?.kind === "remove" && <RemoveConnection c={modal.c} onClose={() => setModal(null)} onDone={(c) => changed(c.state === "removal_proposed" ? `Removal of ${c.label} proposed; a second platform admin approves it.` : `${c.label} removed.`)} />}
      {modal?.kind === "reject" && <RejectConnection c={modal.c} onClose={() => setModal(null)} onDone={(c) => changed(`${c.label}: proposal rejected.`)} />}
    </div>
  );
}

function VaultLine({ vault }: { vault: VaultState }) {
  return (
    <p role="alert" className="border-b border-line px-4 py-2 text-[11.5px] leading-[1.5] text-err">
      <span className="font-medium">The vault is not working{vault.store ? ` (${vault.store})` : ""}:</span> {vault.reason ?? "it gave no reason"}
    </p>
  );
}

/**
 * A connection's actions (W-security-ui-44): each needs configure, so a person without it sees every one disabled
 * with the reason. The proposer of what waits cannot approve it.
 */
/** A connection's attested terms in one short line ("not stated" for a term the answer leaves out), and a proposal's warning. */
export function ConnectionTermsLine({ terms }: { terms: ConnectionTerms }) {
  const complete = terms.notAttested.length === 0 && Object.keys(terms.attested).length === 4;
  return (
    <>
      <span className={`text-[11px] ${complete ? "text-faint" : "text-warn"}`} data-attestation={complete ? "complete" : "partial"}>
        {termsLine(terms)}
      </span>
      {terms.warning && (
        <span className="text-[11px] text-warn" data-warning="">
          {terms.warning}
        </span>
      )}
    </>
  );
}

export function ConnectionActions({ c, barred, busy, onOpen, onApprove }: { c: Connection; /** Why this person may not approve it, in the service's words; "" when they may. */ barred: string; busy: boolean; onOpen: (kind: "check" | "reject" | "remove") => void; onApprove: () => void }) {
  const pending = c.state === "proposed" || c.state === "removal_proposed";
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {c.state !== "rejected" && (
        <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => onOpen("check")}>
          Check
        </Button>
      )}
      {pending && (
        <>
          <Button
            size="sm"
            variant="solid"
            tone="ok"
            permission="configure"
            disabled={Boolean(barred)}
            loading={busy}
            title={barred || undefined}
            onClick={onApprove}
          >
            {c.state === "removal_proposed" ? "Approve removal" : "Approve"}
          </Button>
          <Button size="sm" variant="solid" tone="err" permission="configure" onClick={() => onOpen("reject")}>
            Reject
          </Button>
        </>
      )}
      {c.source === "console" && c.state === "active" && (
        <Button size="sm" variant="solid" tone="err" permission="configure" onClick={() => onOpen("remove")}>
          Remove
        </Button>
      )}
    </span>
  );
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[11px] font-medium text-dim">{label}</span>
      {children}
      {hint && <span className="text-[10.5px] text-faint">{hint}</span>}
    </label>
  );
}

/** Cancel (secondary) and the action, at the foot of a form. */
function Foot({ go, onGo, onClose, loading, disabled, tone = "ink", title }: { go: string; onGo: () => void; onClose: () => void; loading: boolean; disabled?: boolean; tone?: Tone; title?: string }) {
  return (
    <span className="flex flex-wrap justify-end gap-2">
      <Button size="sm" variant="solid" tone="neutral" disabled={loading} onClick={onClose}>
        Cancel
      </Button>
      <Button size="sm" variant="solid" tone={tone} permission="configure" loading={loading} disabled={disabled} title={title} onClick={onGo}>
        {go}
      </Button>
    </span>
  );
}

/* ═══════════════════ Add connection ═══════════════════ */

/**
 * Propose a connection with its egress (`egress` left out when nothing is set). Through the shell's sendJson, so a refusal is an
 * ApiError whose sentence and `field` stay apart: the egress refusal is shown beside its fields without the "(400 from …)" tail.
 */
export async function proposeWithEgress(p: ConnectionProposal, egress: Record<string, unknown> | null): Promise<Connection & { warning: string | null }> {
  const body = await sendJson("POST", "/api/models/connections", egress ? { ...p, egress } : p);
  const raw = body && typeof body === "object" ? (body as { connection?: unknown }).connection : null;
  const c = connectionOf(raw);
  if (!c) throw new Error("POST /api/models/connections answered without a connection");
  // A proposal nobody could approve carries the service's warning (W3-security-ui-26): kept for the notice.
  return { ...c, warning: connectionTermsOf(raw).warning };
}

/**
 * The connection's egress: extra header rows and the firewall rule only. The base address, proxy and CA bundle decide where
 * the call and its credentials go, so only the deployment sets them (MODEL_EGRESS); the save check refuses them here.
 */
export function EgressSection({ draft, onChange, error, disabled }: { draft: EgressDraft; onChange: (d: EgressDraft) => void; error: string; disabled: boolean }) {
  const setRow = (i: number, patch: Partial<{ name: string; value: string }>) => onChange({ ...draft, headers: draft.headers.map((h, j) => (j === i ? { ...h, ...patch } : h)) });
  return (
    <fieldset className="flex flex-col gap-2 rounded-md border border-line px-3 py-2.5" data-egress="">
      <legend className="px-1 text-[11px] text-faint">Egress (optional)</legend>
      <p className="text-[11px] text-faint" data-deployment-only="base_url proxy ca_file">
        Base address, proxy and CA bundle are set by the deployment.
      </p>
      <span className="text-[11px] font-medium text-dim">Extra headers</span>
      {draft.headers.map((h, i) => (
        <span key={i} className="flex items-center gap-2">
          <Text value={h.name} onChange={(v) => setRow(i, { name: v })} placeholder="Header name" mono aria-label={`Header ${i + 1} name`} />
          <Text value={h.value} onChange={(v) => setRow(i, { value: v })} placeholder="Value" mono aria-label={`Header ${i + 1} value`} />
          <Button size="sm" variant="solid" tone="err" disabled={disabled} onClick={() => onChange({ ...draft, headers: draft.headers.filter((_, j) => j !== i) })}>
            Remove
          </Button>
        </span>
      ))}
      <span>
        <Button size="sm" variant="solid" tone="neutral" disabled={disabled} onClick={() => onChange({ ...draft, headers: [...draft.headers, { name: "", value: "" }] })}>
          Add a header
        </Button>
      </span>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Firewall refusal statuses" hint="Comma-separated, e.g. 403. 2xx statuses are refused.">
          <Text value={draft.statuses} onChange={(v) => onChange({ ...draft, statuses: v })} placeholder="403" mono aria-label="Firewall refusal statuses" />
        </Field>
        <Field label="Firewall refusal text" hint="Plain text, matched as written; not a regular expression.">
          <Text value={draft.pattern} onChange={(v) => onChange({ ...draft, pattern: v })} placeholder="blocked by policy" mono aria-label="Firewall refusal text" />
        </Field>
      </div>
      {error && (
        <p role="alert" className="text-[11.5px] text-err">
          {error}
        </p>
      )}
    </fieldset>
  );
}

function AddConnection({ vault, onClose, onDone }: { vault: VaultState; onClose: () => void; onDone: (c: Connection) => void }) {
  const [kind, setKind] = useState<ConnectionKind>("vertex");
  const [label, setLabel] = useState("");
  const [project, setProject] = useState("");
  const [location, setLocation] = useState("global");
  const [publishers, setPublishers] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [auth, setAuth] = useState<ConnectionAuth>("bearer");
  const [key, setKey] = useState("");
  const [names, setNames] = useState("");
  const [egress, setEgress] = useState<EgressDraft>(EMPTY_EGRESS);
  const [egressError, setEgressError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const keyed = kind === "anthropic" || (kind === "openai" && auth !== "none");
  const problem =
    !label.trim()
      ? "Name the connection."
      : kind === "vertex" && !project.trim()
        ? "Name the Google Cloud project."
        : kind === "vertex" && !location.trim()
          ? "Name the location."
          : kind === "openai" && !/^https:\/\/[^\s/]+/.test(baseUrl.trim())
            ? "The base URL must start with https://."
            : keyed && !key
              ? "Give the key."
              : keyed && !vault.ok
                ? "The vault is not working, so a key cannot be stored."
                : egressProblem(egress);

  const submit = async () => {
    setBusy(true);
    setError("");
    const p: ConnectionProposal =
      kind === "vertex"
        ? { kind, label: label.trim(), project: project.trim(), location: location.trim(), ...(csv(publishers).length ? { publishers: csv(publishers) } : {}) }
        : kind === "openai"
          ? { kind, label: label.trim(), base_url: baseUrl.trim(), auth, ...(auth !== "none" ? { secret_value: key } : {}), model_names: csv(names) }
          : { kind, label: label.trim(), secret_value: key };
    setEgressError("");
    try {
      const c = await proposeWithEgress(p, egressFrom(egress));
      setKey("");
      onDone(c);
    } catch (e) {
      // The key is never kept in the form after a send, taken or not.
      setKey("");
      // The save check's refusal of the egress is shown beside the egress fields; any other refusal under the form.
      const onEgress = egressRefusal(e);
      if (onEgress) setEgressError(onEgress);
      else setError(writeFailure(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DrillModal title="Add connection" subtitle="Used once a second platform admin approves it." size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <div role="radiogroup" aria-label="Kind" className="flex flex-wrap gap-1.5">
          {(["vertex", "openai", "anthropic"] as ConnectionKind[]).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => setKind(k)}
              className={`focusable cursor-pointer rounded-md border px-2.5 py-1 text-[12px] font-medium ${kind === k ? "border-fg bg-fg text-canvas" : "border-line-strong bg-raise text-fg hover:bg-field"}`}
            >
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <Field label="Name">
          <Text value={label} onChange={setLabel} placeholder={kind === "vertex" ? "e.g. Security Vertex project" : kind === "openai" ? "e.g. Internal gateway" : "e.g. Anthropic (CVP)"} aria-label="Name" />
        </Field>
        {kind === "vertex" && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Project">
                <Text value={project} onChange={setProject} placeholder="project id" mono aria-label="Project" />
              </Field>
              <Field label="Location" hint="global, us, eu or a region">
                <Text value={location} onChange={setLocation} placeholder="global" mono aria-label="Location" />
              </Field>
            </div>
            <Field label="Extra publishers (optional)" hint="Comma-separated.">
              <Text value={publishers} onChange={setPublishers} placeholder="e.g. mistralai" mono aria-label="Extra publishers" />
            </Field>
            <span className="text-[11px] text-faint">Called with this service&rsquo;s Google identity; no key.</span>
          </>
        )}
        {kind === "openai" && (
          <>
            <Field label="Base URL">
              <Text value={baseUrl} onChange={setBaseUrl} placeholder="https://host/v1" mono aria-label="Base URL" />
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Auth header">
                <Pick
                  value={auth}
                  onChange={setAuth}
                  options={[
                    { value: "bearer" as ConnectionAuth, label: "Authorization: Bearer" },
                    { value: "api-key", label: "api-key" },
                    { value: "none", label: "none" },
                  ]}
                  aria-label="Auth header"
                />
              </Field>
              <Field label="Model names" hint="Comma-separated, when the endpoint has no list.">
                <Text value={names} onChange={setNames} placeholder="model-a, model-b" mono aria-label="Model names" />
              </Field>
            </div>
          </>
        )}
        {keyed && (
          <Field label="Key" hint="Stored in the vault; the connection keeps only its name.">
            <input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} aria-label="Key" className={`${INPUT} font-mono text-[12px]`} />
          </Field>
        )}
        {keyed && !vault.ok && (
          <p role="alert" className="text-[11.5px] text-err">
            The vault is not working{vault.store ? ` (${vault.store})` : ""}: {vault.reason ?? "it gave no reason"}
          </p>
        )}
        <EgressSection draft={egress} onChange={setEgress} error={egressError} disabled={busy} />
        {error && <Failure inline message={error} />}
        <Foot go="Propose" onGo={submit} onClose={onClose} loading={busy} disabled={Boolean(problem)} title={problem || undefined} />
        {problem && <span className="text-right text-[11px] text-faint">{problem}</span>}
      </div>
    </DrillModal>
  );
}

/* ═══════════════════ Remove, reject ═══════════════════ */

function RemoveConnection({ c, onClose, onDone }: { c: Connection; onClose: () => void; onDone: (c: Connection) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <ConfirmModal
      title={`Remove ${c.label}?`}
      go="Propose removal"
      permission="configure"
      loading={busy}
      onClose={onClose}
      onGo={async () => {
        setBusy(true);
        setError("");
        try {
          onDone(await removeConnection(c.id));
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-[12px] text-dim">Applied when a second platform admin approves it.</p>
      {error && <Failure inline message={error} />}
    </ConfirmModal>
  );
}

function RejectConnection({ c, onClose, onDone }: { c: Connection; onClose: () => void; onDone: (c: Connection) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <ConfirmModal
      title={c.state === "removal_proposed" ? `Keep ${c.label}?` : `Reject ${c.label}?`}
      go={c.state === "removal_proposed" ? "Reject removal" : "Reject"}
      permission="configure"
      loading={busy}
      onClose={onClose}
      onGo={async () => {
        setBusy(true);
        setError("");
        try {
          onDone(await rejectConnection(c.id, reason.trim()));
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Field label="Why (optional)">
        <Text value={reason} onChange={setReason} placeholder="Shown on the connection" aria-label="Why" />
      </Field>
      {error && <Failure inline message={error} />}
    </ConfirmModal>
  );
}

/* ═══════════════════ A connection's check ═══════════════════ */

function ConnectionCheckModal({ c, onClose }: { c: Connection; onClose: () => void }) {
  const [result, setResult] = useState<ConnectionCheck | null>(null);
  const [error, setError] = useState("");
  // Opened by the person's click on Check: the check starts at once, so the modal opens busy.
  const [busy, setBusy] = useState(true);
  const ask = useCallback(() => {
    checkConnection(c.id)
      .then(setResult)
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy(false));
  }, [c.id]);
  useEffect(ask, [ask]);
  const run = () => {
    setBusy(true);
    setError("");
    ask();
  };
  return (
    <DrillModal
      title={`Check ${c.label}`}
      subtitle={addressOf(c)}
      size="md"
      onClose={onClose}
      actions={
        <Button size="sm" variant="solid" tone="neutral" loading={busy} onClick={run}>
          Check again
        </Button>
      }
    >
      <div className="flex flex-col gap-2 p-4">
        {busy && !result && <span className="text-[12px] text-faint">Asking {c.label}&hellip;</span>}
        {error && <Failure inline message={error} />}
        {result && (
          <>
            <span className="flex flex-wrap items-center gap-2">
              <Status tone={result.ok ? "ok" : "err"}>{result.ok ? "Answered" : "Did not answer"}</Status>
              {result.checked_at && <span className="text-[11px] text-faint">{when(result.checked_at)}</span>}
              {result.ok && (
                <span className="tnum text-[11.5px] text-dim">
                  {result.models.length} model{result.models.length === 1 ? "" : "s"} listed
                </span>
              )}
            </span>
            {result.error && <p className="text-[12px] text-err">{result.error}</p>}
            {result.ok && result.models.length === 0 && <p className="text-[12px] text-dim">It lists no model; a model can still be added by name.</p>}
            {result.models.length > 0 && (
              <ul className="max-h-[320px] overflow-y-auto rounded-sm border border-line">
                {result.models.map((m) => (
                  <li key={m} className="border-b border-line px-3 py-1.5 font-mono text-[11.5px] break-all text-fg last:border-b-0">
                    {m}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </DrillModal>
  );
}

/* ═══════════════════ Model access ═══════════════════ */

const COST_LINE = "Each check is one real call of one output token; it costs a fraction of a cent.";

/** A model check's answer in one line: "Answers", or the provider's status and sentence. */
function AccessResult({ r }: { r: ModelCheck }) {
  if (r.ok)
    return (
      <span className="text-[11.5px] font-medium text-ok">
        Answers{r.latency_ms != null ? <span className="tnum font-normal text-faint"> · {Math.round(r.latency_ms)} ms</span> : null}
      </span>
    );
  const missing = r.status === 404 || r.status === 403;
  return (
    <span className={`text-[11.5px] break-words ${missing ? "text-err" : "text-warn"}`}>
      <span className="font-medium">{missing ? "Not available here" : `No answer${r.status ? ` (${r.status})` : ""}`}:</span> {r.said || "the provider gave no sentence"}
      {missing && r.status ? <span className="text-faint"> ({r.status})</span> : null}
    </span>
  );
}

interface OfferedRow {
  id: string;
  label: string;
  provider: string | null;
  unconfirmed: boolean;
}

function CheckAccess({ connections, onClose, onConfirmed }: { connections: Connection[]; onClose: () => void; onConfirmed: () => void }) {
  const [models, setModels] = useState<OfferedRow[] | null>(null);
  const [error, setError] = useState("");
  const [results, setResults] = useState<Record<string, ModelCheck | { failed: string }>>({});
  const [busy, setBusy] = useState("");
  const [q, setQ] = useState("");

  useEffect(() => {
    let live = true;
    getJson<{ models?: unknown } | null>("/api/config")
      .then((d) => {
        if (!d || !Array.isArray(d.models)) throw new Error("GET /api/config answered without the model settings.");
        return d.models as Record<string, unknown>[];
      })
      .then((list) => {
        if (!live) return;
        setModels(
          list
            .filter((m) => typeof m?.id === "string" && m.id)
            .map((m) => ({ id: String(m.id), label: String(m.label || m.id), provider: typeof m.provider === "string" && m.provider ? m.provider : null, unconfirmed: m.unconfirmed === true })),
        );
      })
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, []);

  const label = (id: string | null) => (id ? (connections.find((c) => c.id === id)?.label ?? id) : "the deployment's default");
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (models ?? []).filter((m) => !n || m.id.toLowerCase().includes(n) || m.label.toLowerCase().includes(n));
  }, [models, q]);

  const check = async (m: OfferedRow) => {
    setBusy(m.id);
    try {
      const r = await checkModel(m.id, m.provider ?? undefined);
      setResults((x) => ({ ...x, [m.id]: r }));
      if (r.ok) onConfirmed();
    } catch (e) {
      setResults((x) => ({ ...x, [m.id]: { failed: (e as Error).message } }));
    } finally {
      setBusy("");
    }
  };

  return (
    <DrillModal title="Check access" subtitle={COST_LINE} size="lg" count={models?.length} onClose={onClose}>
      <div className="flex flex-col">
        {error && (
          <div className="p-4">
            <Failure what="The offered models could not be read" message={error} />
          </div>
        )}
        {!models && !error && <p className="px-4 py-3 text-[12px] text-faint">Reading the offered models&hellip;</p>}
        {models && models.length === 0 && <p className="px-4 py-3 text-[12px] text-dim">No model is offered.</p>}
        {models && models.length > 8 && (
          <div className="border-b border-line px-4 py-2">
            <span className="block w-full max-w-[260px]">
              <Text value={q} onChange={setQ} placeholder="Filter models" aria-label="Filter the offered models" />
            </span>
          </div>
        )}
        {shown.map((m) => {
          const r = results[m.id];
          return (
            <div key={m.id} className="flex flex-col gap-1 border-b border-line px-4 py-2 last:border-b-0">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span className="flex min-w-0 grow basis-[14rem] flex-col">
                  <span className="truncate font-mono text-[12px] text-fg" title={m.id}>
                    {m.id}
                  </span>
                  <span className="truncate text-[10.5px] text-faint">
                    on {label(m.provider)}
                    {m.unconfirmed && !(r && "ok" in r && r.ok) ? " · not confirmed" : ""}
                  </span>
                </span>
                <Button size="sm" variant="solid" tone="neutral" permission="configure" loading={busy === m.id} disabled={Boolean(busy) && busy !== m.id} onClick={() => check(m)}>
                  {r ? "Check again" : "Check access"}
                </Button>
              </div>
              {r && ("failed" in r ? <Failure inline message={r.failed} /> : <AccessResult r={r} />)}
            </div>
          );
        })}
      </div>
    </DrillModal>
  );
}

/* ═══════════════════ Add a model by name ═══════════════════ */

/** The add-model modal after a 202: the model is not offered; the request waits for a second person. */
export function OfferSent({ model, sent, embedding = false, onClose }: { model: string; sent: SentForApproval; embedding?: boolean; onClose: () => void }) {
  return (
    <DrillModal title="Add a model by name" size="md" onClose={onClose}>
      <OfferSentBody model={model} sent={sent} embedding={embedding} onClose={onClose} />
    </DrillModal>
  );
}

/** The modal's body, apart so it renders on its own. */
export function OfferSentBody({ model, sent, embedding = false, onClose }: { model: string; sent: SentForApproval; embedding?: boolean; onClose: () => void }) {
  return (
    <div className="flex flex-col gap-3 p-4">
      <p className="text-[12px] text-dim">
        <Mono className="text-[12px] text-fg">{model}</Mono> is not {embedding ? "in use" : "offered"} yet.
      </p>
      <SentForApprovalLine sent={sent} what="Offering the model" />
      {embedding && <p className="text-[12px] text-dim">Once it is approved, add it here again to make it the one Knowledge uses.</p>}
      <span className="flex justify-end">
        <Button size="sm" variant="solid" tone="neutral" onClick={onClose}>
          Close
        </Button>
      </span>
    </div>
  );
}

/**
 * Offer a model by name: read the model settings afresh and post the whole list as stored, each row untouched, plus the new
 * one, so nothing another panel saved is lost. Answers the model offered, or the request it was sent for approval as (202,
 * `second_person_admin` on: not offered yet). A read or write that fails rejects with the service's sentence.
 */
export async function offerModel(m: { id: string; connection: string; price_in: number | null; price_out: number | null; cleared_for: DataClass[] }): Promise<{ offered: { id: string; provider: string }; sent: null } | { offered: null; sent: SentForApproval }> {
  const d = await getJson<{ models?: unknown; default_model?: unknown } | null>("/api/config");
  if (!d || !Array.isArray(d.models)) throw new Error("GET /api/config answered without the model settings.");
  const rows = d.models as Record<string, unknown>[];
  if (rows.some((x) => x?.id === m.id)) throw new Error(`${m.id} is already offered.`);
  const row = { id: m.id, label: m.id, class: "medium", provider: m.connection, price_in: m.price_in, price_out: m.price_out, cleared_for: m.cleared_for };
  const default_model = typeof d.default_model === "string" && d.default_model ? d.default_model : m.id;
  const saved = await saveModelSettings({ models: [...rows, row], default_model });
  return saved.sent ? { offered: null, sent: saved.sent } : { offered: { id: m.id, provider: m.connection }, sent: null };
}

/**
 * Offer an embedding model and make it the one Knowledge indexes and searches with: two writes to the catalogue
 * (`POST /api/catalogue/models`, `PUT /api/catalogue/routes` for the `embedding` rule). A model already offered for embedding
 * is only made the one in use, so asking again finishes what a second person approved in between. Re-indexing what was
 * admitted with another model is queued by the service.
 */
export async function offerEmbedding(m: { id: string; connection: string; price_in: number | null; cleared_for: DataClass[] }): Promise<Awaited<ReturnType<typeof offerModel>>> {
  const now = await getJson<{ version?: unknown; models?: { id?: string; kind?: string; state?: string }[] } | null>("/api/catalogue");
  if (!now || typeof now.version !== "number" || !Array.isArray(now.models)) throw new Error("GET /api/catalogue answered without the models.");
  const held = now.models.find((x) => x.id === m.id);
  if (held && (held.kind !== "embedding" || held.state !== "offered")) throw new Error(held.kind === "embedding" ? `${m.id} was withdrawn. Restore it first.` : `${m.id} is already offered as a chat model.`);
  let version = now.version;
  if (!held) {
    const added = await sendJson<Record<string, unknown>>("POST", "/api/catalogue/models", { version, model: { id: m.id, label: m.id, kind: "embedding", connection: m.connection, price_in: m.price_in, cleared_for: m.cleared_for } });
    const sent = sentForApprovalOf(added);
    if (sent) return { offered: null, sent };
    if (typeof added?.version !== "number") throw new Error("POST /api/catalogue/models answered without the catalogue's version, so it is not known whether the model is offered.");
    version = added.version;
  }
  const sent = sentForApprovalOf(await sendJson<unknown>("PUT", "/api/catalogue/routes", { version, scope: "embedding", key: "", model: m.id }));
  return sent ? { offered: null, sent } : { offered: { id: m.id, provider: m.connection }, sent: null };
}

/** The steps the add-model dialog takes with an offer's outcome, passed in so the branch is tested as the dialog runs it. */
export interface OfferSteps {
  setSent: (sent: SentForApproval) => void;
  setOffered: (offered: { id: string; provider: string }) => void;
  onOffered: () => void;
}

/** Sent for approval: nothing is offered until a second person approves, so no offered state and no re-read of the list. Offered: both. */
export function applyOfferOutcome(out: Awaited<ReturnType<typeof offerModel>>, to: OfferSteps): void {
  if (out.sent) {
    to.setSent(out.sent);
    return;
  }
  to.setOffered(out.offered);
  to.onOffered();
}

function AddModel({ connections, onClose, onOffered }: { connections: Connection[]; onClose: () => void; onOffered: () => void }) {
  const usable = connections.filter((c) => c.state === "active" || c.state === "removal_proposed");
  const [conn, setConn] = useState(usable[0]?.id ?? "");
  const [kind, setKind] = useState<"chat" | "embedding">("chat");
  const [id, setId] = useState("");
  const [priceIn, setPriceIn] = useState("");
  const [priceOut, setPriceOut] = useState("");
  const [cleared, setCleared] = useState<DataClass[]>(["public", "internal"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [offered, setOffered] = useState<{ id: string; provider: string } | null>(null);
  const [sent, setSent] = useState<SentForApproval | null>(null);
  const [access, setAccess] = useState<ModelCheck | { failed: string } | null>(null);
  const [checking, setChecking] = useState(false);

  const price = (s: string) => (s.trim() === "" ? null : Number(s));
  const embedding = kind === "embedding";
  const badPrice = [priceIn, embedding ? "" : priceOut].some((s) => s.trim() !== "" && (!Number.isFinite(Number(s)) || Number(s) < 0));
  const problem = !conn ? "No active connection to offer it on." : !id.trim() ? "Give the model id." : /\s/.test(id.trim()) ? "A model id has no spaces." : badPrice ? "A price is a number of dollars, 0 or more." : cleared.length === 0 ? "Clear it for at least one class of data." : "";

  const submit = async () => {
    setBusy(true);
    setError("");
    setSent(null);
    try {
      const asked = { id: id.trim(), connection: conn, price_in: price(priceIn), cleared_for: cleared };
      const to = { setSent, setOffered, onOffered };
      if (embedding) applyOfferOutcome(await offerEmbedding(asked), to);
      else applyOfferOutcome(await offerModel({ ...asked, price_out: price(priceOut) }), to);
    } catch (e) {
      setError(writeFailure(e));
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    if (!offered) return;
    setChecking(true);
    try {
      const r = await checkModel(offered.id, offered.provider);
      setAccess(r);
      if (r.ok) onOffered();
    } catch (e) {
      setAccess({ failed: (e as Error).message });
    } finally {
      setChecking(false);
    }
  };

  if (sent) return <OfferSent model={id.trim()} sent={sent} embedding={embedding} onClose={onClose} />;

  if (offered && embedding)
    return (
      <DrillModal title="Add a model by name" size="md" onClose={onClose}>
        <div className="flex flex-col gap-3 p-4">
          <p className="text-[12px] text-dim">
            Knowledge now indexes and searches with <Mono className="text-[12px] text-fg">{offered.id}</Mono>. The Knowledge page says whether it answers.
          </p>
          <span className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="solid" tone="neutral" onClick={onClose}>
              Close
            </Button>
            <Button size="sm" variant="solid" tone="ink" href="/knowledge">
              Open Knowledge
            </Button>
          </span>
        </div>
      </DrillModal>
    );

  if (offered)
    return (
      <DrillModal title="Add a model by name" size="md" onClose={onClose}>
        <div className="flex flex-col gap-3 p-4">
          <p className="text-[12px] text-dim">
            <Mono className="text-[12px] text-fg">{offered.id}</Mono> is offered, not yet confirmed. {COST_LINE}
          </p>
          {access && ("failed" in access ? <Failure inline message={access.failed} /> : <AccessResult r={access} />)}
          <span className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="solid" tone="neutral" onClick={onClose}>
              Close
            </Button>
            <Button size="sm" variant="solid" tone="ink" permission="configure" loading={checking} onClick={check}>
              {access ? "Check again" : "Check access"}
            </Button>
          </span>
        </div>
      </DrillModal>
    );

  return (
    <DrillModal title="Add a model by name" subtitle="For a model no list names, or the one Knowledge indexes with." size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Connection">
            {usable.length ? (
              <Pick value={conn} onChange={setConn} options={usable.map((c) => ({ value: c.id, label: c.label }))} aria-label="Connection" />
            ) : (
              <span className="text-[12px] text-err">No active connection.</span>
            )}
          </Field>
          <Field label="Used for">
            <Pick<"chat" | "embedding"> value={kind} onChange={setKind} options={[{ value: "chat", label: "Answers" }, { value: "embedding", label: "Embedding, for Knowledge" }]} aria-label="Used for" />
          </Field>
          <Field label="Model id" hint="As the provider names it.">
            <Text value={id} onChange={setId} placeholder="publisher/model" mono aria-label="Model id" />
          </Field>
          <Field label="$ per million tokens in">
            <input type="number" min={0} step="0.01" value={priceIn} onChange={(e) => setPriceIn(e.target.value)} placeholder="unpriced" aria-label="Price in" className={`${INPUT} font-mono text-[12px]`} />
          </Field>
          {!embedding && (
            <Field label="$ per million tokens out">
              <input type="number" min={0} step="0.01" value={priceOut} onChange={(e) => setPriceOut(e.target.value)} placeholder="unpriced" aria-label="Price out" className={`${INPUT} font-mono text-[12px]`} />
            </Field>
          )}
        </div>
        <Field label="Data it is cleared for">
          <span className="flex flex-wrap gap-x-4 gap-y-1.5">
            {DATA_CLASSES.map((c) => (
              <Checkbox key={c} label={c} checked={cleared.includes(c)} onChange={(on) => setCleared((x) => (on ? DATA_CLASSES.filter((y) => y === c || x.includes(y)) : x.filter((y) => y !== c)))} />
            ))}
          </span>
        </Field>
        {error && <Failure inline message={error} />}
        <Foot go="Offer" onGo={submit} onClose={onClose} loading={busy} disabled={Boolean(problem)} title={problem || undefined} />
        {problem && <span className="text-right text-[11px] text-faint">{problem}</span>}
      </div>
    </DrillModal>
  );
}
