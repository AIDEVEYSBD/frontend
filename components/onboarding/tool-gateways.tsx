"use client";

import { useState } from "react";
import { Button, Mono, Tag } from "../ui";
import { DrillModal } from "../drill";
import { DigestChip } from "../digest-chip";
import { Failure } from "../pending";
import { useResource, type Resource } from "@/lib/data/resource";
import { useSession } from "@/lib/use-session";
import { isPlatformAdmin } from "@/lib/permissions";
import { samePerson, type Me } from "@/lib/mcp-registry";
import { approveGateway, GatewayChanged, gatewaysOf, GATEWAYS_PATH, Refused, type ToolGateway } from "@/lib/api/onboarding";
import { utc } from "./logic";

/**
 * The tool gateways (Apigee or another API gateway in front of tool servers; api/tools.md section 1): each gateway as
 * the service holds it, and its approval. A gateway's credentials leave the platform only once a second platform admin
 * has approved it as configured now; the approval is bound to the digest of the view the approver reviewed, so a
 * gateway saved again in between is refused (409 `changed`) and shown again as it is now. Adding, changing and removing
 * a gateway have no screen here.
 */

/** Whether this person may approve the gateway now, and why not in one line. */
export function gatewayAccess(g: ToolGateway, me: Me | null): { ok: boolean; reason: string } {
  if (g.status === "approved" && g.approval?.digest === g.digest) return { ok: false, reason: "" };
  if (!me) return { ok: false, reason: "who you are is not known yet" };
  if (!isPlatformAdmin(me.roles)) return { ok: false, reason: "only a platform admin approves a tool gateway" };
  if (samePerson(g.saved_by, me)) return { ok: false, reason: "you saved it as it is now: a second platform admin approves it" };
  return { ok: true, reason: "" };
}

/** The approval in one line: at which digest, by whom and when; or that its credentials are not sent yet. */
export function approvalLine(g: ToolGateway): string {
  if (g.approval) return `Approved at digest ${g.approval.digest} by ${g.approval.by || "someone not named"}${g.approval.at ? ` at ${utc(g.approval.at)}` : ""}`;
  return "Not approved as configured now: no request goes through it and its credentials are not sent.";
}

const authLine = (g: ToolGateway): string => (g.auth.kind === "header" ? `header ${g.auth.header || "(unnamed)"}` : g.auth.kind);

/** One gateway as a row: what it is, its approval, and the Approve that opens the dialog. */
export function GatewayRow({ g, me, mayConfigure, onApprove }: { g: ToolGateway; me: Me | null; mayConfigure: boolean; onApprove: () => void }) {
  const access = gatewayAccess(g, me);
  return (
    <div className="flex flex-col gap-1.5 border-b border-line px-4 py-2.5 last:border-0" data-gateway={g.id}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] font-semibold text-fg">{g.label}</span>
        <Mono className="text-[10.5px] text-faint">{g.id}</Mono>
        <Tag tone={g.status === "approved" ? "ok" : "warn"}>{g.status === "approved" ? "Approved" : "Waiting for a second platform admin"}</Tag>
        <span className="grow" />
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
export function GatewayApproval({ g, busy, error, moved, mayApprove, onApprove }: { g: ToolGateway; busy: boolean; error: string; moved: string; mayApprove: boolean; onApprove: () => void }) {
  return (
    <div className="flex flex-col gap-3 p-4">
      {moved && (
        <p className="text-[12px] leading-[1.5] font-medium text-warn" role="alert" data-moved>
          {moved} Shown below as it is now: review it and approve again.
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

/** The list as it renders from the read. */
export function ToolGatewaysView({ read, me, mayConfigure, onApprove }: { read: Pick<Resource<ToolGateway[]>, "status" | "data" | "error">; me: Me | null; mayConfigure: boolean; onApprove: (g: ToolGateway) => void }) {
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
      {read.status === "ready" && read.data?.map((g) => <GatewayRow key={g.id} g={g} me={me} mayConfigure={mayConfigure} onApprove={() => onApprove(g)} />)}
    </section>
  );
}

/** The panel, mounted in the Tools area (components/tool-servers.tsx). */
export function ToolGatewaysPanel({ me }: { me: Me | null }) {
  const read = useResource(GATEWAYS_PATH, gatewaysOf);
  const { can, loaded } = useSession();
  const mayConfigure = loaded && can("configure");
  /** The gateway as the dialog shows it: the listed view when opened, or the one a 409 `changed` answered. */
  const [open, setOpen] = useState<{ g: ToolGateway; moved: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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
        mayConfigure={mayConfigure}
        onApprove={(g) => {
          setError("");
          setOpen({ g, moved: "" });
        }}
      />
      {open && (
        <DrillModal title={`Approve the gateway ${open.g.label}`} subtitle={`${open.g.id} · its credentials are sent once approved`} size="md" onClose={() => !busy && setOpen(null)}>
          <GatewayApproval g={open.g} busy={busy} error={error} moved={open.moved} mayApprove={mayConfigure && gatewayAccess(open.g, me).ok} onApprove={() => void approve()} />
        </DrillModal>
      )}
    </>
  );
}
