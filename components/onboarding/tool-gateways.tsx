"use client";

import { useState } from "react";
import { Button, Mono, Tag } from "../ui";
import { Field } from "../forms";
import { Pick } from "../select";
import { DrillModal } from "../drill";
import { DigestChip } from "../digest-chip";
import { Failure } from "../pending";
import { useResource, type Resource } from "@/lib/data/resource";
import { useSession } from "@/lib/use-session";
import { isPlatformAdmin } from "@/lib/permissions";
import { type Me } from "@/lib/mcp-registry";
import { useMayApprove } from "@/lib/may-answer";
import { approveGateway, GatewayChanged, gatewaysOf, GATEWAYS_PATH, mtlsBody, Refused, saveGatewayMtls, type GatewayMtls, type ToolGateway } from "@/lib/api/onboarding";
import { utc } from "./logic";

/**
 * The tool gateways (Apigee or another API gateway in front of tool servers; api/tools.md section 1): each gateway as
 * the service holds it, and its approval. A gateway's credentials leave the platform only once a second platform admin
 * has approved it as configured now; the approval is bound to the digest of the view the approver reviewed, so a
 * gateway saved again in between is refused (409 `changed`) and shown again as it is now. A gateway's mutual TLS (the
 * client certificate it presents and the authority it pins, each a vault credential; api/tools.md section 9.1a) is
 * shown on its row and set in a modal; a change moves the digest, so the approval is asked again. Adding, removing and
 * the rest of a gateway's configuration have no screen here.
 */

/** Whether this person may approve the gateway now, and why not in one line. `barred`: the service's own answer on who may (lib/may-answer), "" when they may. */
export function gatewayAccess(g: ToolGateway, me: Me | null, barred: string): { ok: boolean; reason: string } {
  if (g.status === "approved" && g.approval?.digest === g.digest) return { ok: false, reason: "" };
  if (!me) return { ok: false, reason: "who you are is not known yet" };
  if (!isPlatformAdmin(me.roles)) return { ok: false, reason: "only a platform admin approves a tool gateway" };
  return { ok: !barred, reason: barred };
}

/** The approval in one line: at which digest, by whom and when; or that its credentials are not sent yet. */
export function approvalLine(g: ToolGateway): string {
  if (g.approval) return `Approved at digest ${g.approval.digest} by ${g.approval.by || "someone not named"}${g.approval.at ? ` at ${utc(g.approval.at)}` : ""}`;
  return "Not approved as configured now: no request goes through it and its credentials are not sent.";
}

const authLine = (g: ToolGateway): string => (g.auth.kind === "header" ? `header ${g.auth.header || "(unnamed)"}` : g.auth.kind);

/** The gateway's mutual TLS in one line: the vault names it uses, or that it presents no certificate. */
export function mtlsLine(g: Pick<ToolGateway, "mtls">): string {
  const m = g.mtls;
  if (!m) return "none: no client certificate; the deployment's authorities";
  const parts = [m.cert ? `certificate ${m.cert}, key ${m.key}` : "", m.ca ? `authority pinned to ${m.ca}` : "the deployment's authorities"].filter(Boolean);
  return parts.join("; ");
}

/** One gateway as a row: what it is, its approval, and the Approve that opens the dialog. */
export function GatewayRow({ g, me, barred, mayConfigure, onApprove, onMtls }: { g: ToolGateway; me: Me | null; barred: string; mayConfigure: boolean; onApprove: () => void; onMtls: () => void }) {
  const access = gatewayAccess(g, me, barred);
  return (
    <div className="flex flex-col gap-1.5 border-b border-line px-4 py-2.5 last:border-0" data-gateway={g.id}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] font-semibold text-fg">{g.label}</span>
        <Mono className="text-[10.5px] text-faint">{g.id}</Mono>
        <Tag tone={g.status === "approved" ? "ok" : "warn"}>{g.status === "approved" ? "Approved" : "Waiting for a second platform admin"}</Tag>
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" permission="configure" disabled={!mayConfigure} onClick={onMtls}>
          Mutual TLS
        </Button>
        {g.status !== "approved" && (
          <Button size="sm" variant="solid" tone="ink" permission="configure" disabled={!mayConfigure || !access.ok} title={access.reason || undefined} onClick={onApprove}>
            Approve
          </Button>
        )}
      </div>
      <Mono className="block text-[10.5px] text-ghost [overflow-wrap:anywhere]">{g.base_url}</Mono>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-dim">
        <span>Auth: {authLine(g)}</span>
        <span>Proxy: {g.proxy || "the deployment's"}</span>
        <span>Servers: {g.servers.length ? g.servers.join(", ") : "none yet"}</span>
        <DigestChip digest={g.digest} label="Gateway" />
      </span>
      <span className="text-[11px] text-dim" data-mtls>
        Mutual TLS: {mtlsLine(g)}
      </span>
      <span className="text-[11px] text-faint" data-approval>
        {approvalLine(g)}
        {g.saved_by ? ` · saved by ${g.saved_by}${g.saved_at ? ` at ${utc(g.saved_at)}` : ""}` : ""}
      </span>
      {g.status !== "approved" && !access.ok && access.reason && <span className="text-[11px] text-warn">{access.reason}</span>}
    </div>
  );
}

/**
 * The approval dialog's body: what is approved, at which digest, and one action. `moved` is the service's sentence when
 * it refused an earlier click because the gateway was saved again; the gateway shown is then the one its answer named.
 */
/** The service's sentence ended with a full stop, so the line after it starts a sentence of its own (its 409 text ends without one). */
export const asSentence = (text: string): string => text.trim().replace(/[\s.]*$/, ".");

export function GatewayApproval({ g, busy, error, moved, mayApprove, onApprove }: { g: ToolGateway; busy: boolean; error: string; moved: string; mayApprove: boolean; onApprove: () => void }) {
  return (
    <div className="flex flex-col gap-3 p-4">
      {moved && (
        <p className="text-[12px] leading-[1.5] font-medium text-warn" role="alert" data-moved>
          {asSentence(moved)} Shown below as it is now: review it and approve again.
        </p>
      )}
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[12px]">
        <dt className="text-faint">Base URL</dt>
        <dd>
          <Mono className="text-[11px] [overflow-wrap:anywhere]">{g.base_url}</Mono>
        </dd>
        <dt className="text-faint">Auth</dt>
        <dd>{authLine(g)}</dd>
        <dt className="text-faint">Headers</dt>
        <dd>{g.headers.length ? g.headers.join(", ") : "none"}</dd>
        <dt className="text-faint">Credentials sent</dt>
        <dd>{g.credentials.length ? g.credentials.join(", ") : "none"}</dd>
        <dt className="text-faint">Proxy</dt>
        <dd>{g.proxy || "the deployment's"}</dd>
        <dt className="text-faint">Mutual TLS</dt>
        <dd>{mtlsLine(g)}</dd>
        <dt className="text-faint">Digest</dt>
        <dd>
          <Mono className="text-[11px] break-all">{g.digest}</Mono>
        </dd>
      </dl>
      {error && (
        <p className="text-[12px] text-err" role="alert">
          {error}
        </p>
      )}
      <span className="flex justify-end">
        <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={!mayApprove} onClick={onApprove}>
          Approve at this digest
        </Button>
      </span>
    </div>
  );
}

const MTLS_PARTS: { part: keyof GatewayMtls; label: string; hint: string }[] = [
  { part: "cert", label: "Client certificate", hint: "PEM as base64 on one line" },
  { part: "key", label: "Its private key", hint: "unencrypted PEM as base64; goes with the certificate" },
  { part: "ca", label: "Pinned authority", hint: "trusted instead of every other; empty for the deployment's" },
];

/**
 * The mutual TLS modal's body: one vault picker per part, the service's 400 drawn at the field it names (`mtls`), and
 * one action. A certificate without its key is refused here before anything is sent (`mtlsBody`).
 */
export function GatewayMtlsEdit({ form, onForm, names, namesError, problem, error, busy, mayEdit, onSave }: { form: GatewayMtls; onForm: (f: GatewayMtls) => void; names: string[] | null; namesError: string; problem: string; error: { text: string; field: string } | null; busy: boolean; mayEdit: boolean; onSave: () => void }) {
  const fieldError = error && error.field === "mtls" ? error.text : "";
  return (
    <div className="flex flex-col gap-3 p-4">
      {namesError && <Failure inline what="The vault could not be read" message={namesError} />}
      {MTLS_PARTS.map(({ part, label, hint }, i) => (
        <Field key={part} label={label} hint={hint} error={i === 0 ? fieldError || problem : undefined}>
          <Pick
            aria-label={label}
            value={form[part]}
            onChange={(v) => onForm({ ...form, [part]: v })}
            loading={names === null && !namesError}
            disabled={!mayEdit || busy}
            options={[{ value: "", label: "None" }, ...(names ?? []).map((n) => ({ value: n, label: n })), ...(form[part] && !(names ?? []).includes(form[part]) ? [{ value: form[part], label: `${form[part]} (not in the vault)` }] : [])]}
          />
        </Field>
      ))}
      {error && error.field !== "mtls" && (
        <p className="text-[12px] text-err" role="alert">
          {error.text}
        </p>
      )}
      <span className="text-[11px] text-faint">Saving changes the gateway&rsquo;s digest: a second platform admin approves it again.</span>
      <span className="flex justify-end">
        <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={!mayEdit || Boolean(problem)} onClick={onSave}>
          Save mutual TLS
        </Button>
      </span>
    </div>
  );
}

/** The list as it renders from the read. */
export function ToolGatewaysView({ read, me, barredFrom, mayConfigure, onApprove, onMtls = () => {} }: { read: Pick<Resource<ToolGateway[]>, "status" | "data" | "error">; me: Me | null; /** Why this person may not approve a gateway, by its id. */ barredFrom: (id: string) => string; mayConfigure: boolean; onApprove: (g: ToolGateway) => void; onMtls?: (g: ToolGateway) => void }) {
  return (
    <section className="flex flex-col border-b border-line" data-panel="tool-gateways">
      <header className="flex flex-wrap items-center gap-2 bg-raise/55 px-4 py-2">
        <span className="text-[12px] font-semibold">Tool gateways</span>
        <span className="text-[11px] text-faint">A second platform admin approves each gateway as configured.</span>
      </header>
      {read.status === "loading" && <p className="px-4 py-2 text-[11.5px] text-faint">Reading the tool gateways…</p>}
      {read.status === "unavailable" && <p className="px-4 py-2 text-[11.5px] text-faint">This service does not list tool gateways (GET {GATEWAYS_PATH}).</p>}
      {read.status === "error" && <Failure inline className="px-4 py-2" what="The tool gateways could not be read" message={read.error?.text ?? ""} />}
      {read.status === "ready" && read.data?.length === 0 && <p className="px-4 py-2 text-[11.5px] text-faint">There are no tool gateways.</p>}
      {read.status === "ready" && read.data?.map((g) => <GatewayRow key={g.id} g={g} me={me} barred={barredFrom(g.id)} mayConfigure={mayConfigure} onApprove={() => onApprove(g)} onMtls={() => onMtls(g)} />)}
    </section>
  );
}

const VAULT_PATH = "/api/vault";
/** The vault's credential names (`GET /api/vault`; values are never sent). */
export const vaultNamesOf = (body: unknown): string[] =>
  (Array.isArray((body as { keys?: unknown } | null)?.keys) ? ((body as { keys: { name?: unknown }[] }).keys) : []).map((k) => (typeof k?.name === "string" ? k.name : "")).filter(Boolean);

/** The panel, mounted in the Tools area (components/tool-servers.tsx). */
export function ToolGatewaysPanel({ me }: { me: Me | null }) {
  const read = useResource(GATEWAYS_PATH, gatewaysOf);
  const barredFrom = useMayApprove("tool_gateway", (read.data ?? []).some((g) => !(g.status === "approved" && g.approval?.digest === g.digest)), read.data);
  const { can, loaded } = useSession();
  const mayConfigure = loaded && can("configure");
  /** The gateway as the dialog shows it: the listed view when opened, or the one a 409 `changed` answered. */
  const [open, setOpen] = useState<{ g: ToolGateway; moved: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** The gateway whose mutual TLS is being set, and the form. The vault's names are read only while it is open. */
  const [tls, setTls] = useState<{ g: ToolGateway; form: GatewayMtls; error: { text: string; field: string } | null } | null>(null);
  const vault = useResource(tls ? VAULT_PATH : null, vaultNamesOf);
  const tlsProblem = tls ? mtlsBody(tls.form).problem : "";
  const saveTls = async () => {
    if (!tls) return;
    const { body, problem } = mtlsBody(tls.form);
    if (problem) return;
    setBusy(true);
    try {
      await saveGatewayMtls(tls.g.id, body);
      setTls(null);
      read.reload();
    } catch (e) {
      setTls({ ...tls, error: { text: e instanceof Error ? e.message : String(e), field: e instanceof Refused ? e.field : "" } });
    } finally {
      setBusy(false);
    }
  };
  const approve = async () => {
    if (!open) return;
    setBusy(true);
    setError("");
    try {
      await approveGateway(open.g.id, open.g.digest);
      setOpen(null);
      read.reload();
    } catch (e) {
      // Saved again since this view: nothing was approved. Show it as it is now and wait for a new click.
      if (e instanceof GatewayChanged) {
        setOpen({ g: e.gateway, moved: e.message });
        read.reload();
      } else setError(e instanceof Refused || e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <ToolGatewaysView
        read={read}
        me={me}
        barredFrom={barredFrom}
        mayConfigure={mayConfigure}
        onApprove={(g) => {
          setError("");
          setOpen({ g, moved: "" });
        }}
        onMtls={(g) => setTls({ g, form: { cert: g.mtls?.cert ?? "", key: g.mtls?.key ?? "", ca: g.mtls?.ca ?? "" }, error: null })}
      />
      {tls && (
        <DrillModal title={`Mutual TLS for ${tls.g.label}`} subtitle={`${tls.g.id} · each part is a vault credential`} size="md" onClose={() => !busy && setTls(null)}>
          <GatewayMtlsEdit
            form={tls.form}
            onForm={(form) => setTls({ ...tls, form, error: null })}
            names={vault.data ?? null}
            namesError={vault.status === "error" || vault.status === "unavailable" ? (vault.error?.text ?? "") : ""}
            problem={tlsProblem}
            error={tls.error}
            busy={busy}
            mayEdit={mayConfigure}
            onSave={() => void saveTls()}
          />
        </DrillModal>
      )}
      {open && (
        <DrillModal title={`Approve the gateway ${open.g.label}`} subtitle={`${open.g.id} · its credentials are sent once approved`} size="md" onClose={() => !busy && setOpen(null)}>
          <GatewayApproval g={open.g} busy={busy} error={error} moved={open.moved} mayApprove={mayConfigure && gatewayAccess(open.g, me, barredFrom(open.g.id)).ok} onApprove={() => void approve()} />
        </DrillModal>
      )}
    </>
  );
}
