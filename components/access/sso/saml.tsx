"use client";

import { useState } from "react";
import { Button, Mono } from "../../ui";
import { Field, Input } from "../../forms";
import { Pick } from "../../select";
import { DrillModal } from "../../drill";
import { CopyButton } from "../../code";
import { changeWaitsText, downloadSamlMetadata, putSamlSp, retireSamlSp, unavailableText, type SamlSp, type SamlSpForm } from "@/lib/api/access-ui";
import { whenText } from "@/lib/lifecycle";
import { Fact, Problem } from "../parts";
import { ReasonField, useReason } from "../editor/reason";
import { saveDownload } from "./sheet";

/**
 * IAM -> Apps, the SAML service provider of one use-case app (api/sso-saml.md §5): entity id, exact ACS URLs, an optional SP
 * signing certificate (then requests must be signed), the NameID format (persistent = the Saros user id, the default; email only
 * when chosen), an optional SLO URL. The IdP metadata address is shown exactly as the service answered it, with Copy; the file is
 * downloaded through the console's own backend (`GET .../saml-sp/metadata`).
 */
export function SamlCard({ app, sp, onEdit, onRetire, onNotice }: { app: string; sp: SamlSp; onEdit: () => void; onRetire: () => void; onNotice: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    const r = await downloadSamlMetadata(app);
    setBusy(false);
    if (r.state === "ok") saveDownload(r.data, `saros-idp-${app}.xml`);
    else onNotice(r.state === "unavailable" ? unavailableText(r) : r.message);
  };
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line px-3 py-2.5" data-saml-sp={sp.entity_id}>
      {sp.change_waits && <span className="text-[12px] text-warn">{changeWaitsText(sp.change_waits)}</span>}
      <div>
        <Fact k="Entity ID"><Mono className="text-[11.5px] break-all">{sp.entity_id}</Mono></Fact>
        <Fact k="ACS URLs"><Mono className="text-[11.5px] break-all">{sp.acs_urls.join(", ")}</Mono></Fact>
        <Fact k="NameID">{sp.name_id_format === "persistent" ? "persistent (the Saros user id)" : "email address"}</Fact>
        <Fact k="Requests">{sp.sp_cert ? `must be signed (${sp.cert_subject ?? "certificate"}${sp.cert_expires_at ? `, expires ${whenText(sp.cert_expires_at)}` : ""})` : "unsigned accepted (no SP certificate)"}</Fact>
        <Fact k="Single logout">{sp.slo_url ? <Mono className="text-[11.5px] break-all">{sp.slo_url}</Mono> : "not registered"}</Fact>
        <Fact k="Saros sign-out">
          {sp.slo_backchannel_url ? (
            <span data-backchannel>
              <Mono className="text-[11.5px] break-all">{sp.slo_backchannel_url}</Mono>
              {sp.private_address_waiting ? <span className="text-faint"> · private address, waiting for a second person</span> : null}
            </span>
          ) : (
            <span className="text-err" data-backchannel="none">no back-channel address: sign-outs are logged as not acknowledged</span>
          )}
        </Fact>
      </div>
      {sp.metadata_url ? (
        <span className="flex flex-wrap items-center gap-2 text-[12px]" data-metadata-url>
          <span className="w-[110px] text-faint">IdP metadata</span>
          <Mono className="min-w-0 grow text-[11.5px] break-all">{sp.metadata_url}</Mono>
          <CopyButton text={sp.metadata_url} />
        </span>
      ) : (
        <span className="text-[12px] text-dim">The metadata address needs PUBLIC_API_URL set in the deployment.</span>
      )}
      <span className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="solid" tone="neutral" loading={busy} onClick={download}>
          Download metadata
        </Button>
        <Button size="sm" variant="solid" tone="neutral" permission="iam" onClick={onEdit}>
          Edit
        </Button>
        <Button size="sm" variant="solid" tone="err" permission="iam" onClick={onRetire}>
          Retire
        </Button>
      </span>
    </div>
  );
}

const formOf = (sp: SamlSp | null): SamlSpForm => ({
  entity_id: sp?.entity_id ?? "",
  acs_urls: sp?.acs_urls.length ? sp.acs_urls : [""],
  sp_cert: sp?.sp_cert ?? "",
  name_id_format: sp?.name_id_format ?? "persistent",
  slo_url: sp?.slo_url ?? "",
  slo_backchannel_url: sp?.slo_backchannel_url ?? "",
});

/** The line under the NameID choice: why email is weaker. */
export const EMAIL_LINE = "An email address can change or be reused; persistent ids never are.";
/** The line under the certificate: what it switches on. */
export const CERT_LINE = "With a certificate, Saros accepts only signed AuthnRequests from this app.";

/** Register or change the SP (PUT replaces it). The service's sentence is shown under the field it names. */
export function SamlDialog({ app, sp, onClose, onDone }: { app: string; sp: SamlSp | null; onClose: () => void; onDone: (text: string) => void }) {
  const { reason, used } = useReason();
  const [f, setF] = useState<SamlSpForm>(() => formOf(sp));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ field: string | null; text: string } | null>(null);
  const set = (patch: Partial<SamlSpForm>) => setF((x) => ({ ...x, ...patch }));
  const save = async () => {
    setBusy(true);
    setProblem(null);
    const r = await putSamlSp(app, f);
    setBusy(false);
    if (r.state === "ok") {
      used();
      onDone(r.data.waiting ? `Waiting for a second person (request ${r.data.waiting.id}).` : sp ? "SAML service provider changed." : "SAML service provider registered.");
    } else if (r.state === "unavailable") setProblem({ field: null, text: unavailableText(r) });
    else setProblem({ field: r.body && typeof r.body === "object" ? (((r.body as { field?: unknown }).field as string) ?? null) : null, text: r.message });
  };
  const err = (field: string) => (problem?.field === field ? problem.text : undefined);
  return (
    <DrillModal title={sp ? `Edit the SAML service provider of ${app}` : `Register a SAML service provider for ${app}`} subtitle="ACS URLs are matched exactly; https only." size="lg" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-saml-dialog>
        <Field label="Entity ID" error={err("entity_id")}>
          <Input value={f.entity_id} onChange={(v) => set({ entity_id: v })} mono aria-label="Entity ID" />
        </Field>
        <Field label="ACS URLs (one per line)" error={err("acs_urls")}>
          <textarea className="focusable min-h-[52px] w-full rounded-md border border-line bg-field px-3 py-2 font-mono text-[12px]" value={f.acs_urls.join("\n")} onChange={(e) => set({ acs_urls: e.target.value.split("\n") })} aria-label="ACS URLs" />
        </Field>
        <Field label="NameID format" hint={f.name_id_format === "email" ? EMAIL_LINE : undefined} error={err("name_id_format")}>
          <Pick value={f.name_id_format} onChange={(v) => set({ name_id_format: v })} options={[{ value: "persistent", label: "Persistent: the Saros user id (recommended)" }, { value: "email", label: "Email address" }]} aria-label="NameID format" />
        </Field>
        <Field label="SP signing certificate (PEM, optional)" hint={CERT_LINE} error={err("sp_cert")}>
          <textarea className="focusable min-h-[52px] w-full rounded-md border border-line bg-field px-3 py-2 font-mono text-[11px]" value={f.sp_cert} onChange={(e) => set({ sp_cert: e.target.value })} aria-label="SP signing certificate" />
        </Field>
        <Field label="Single logout URL (optional)" error={err("slo_url")}>
          <Input value={f.slo_url} onChange={(v) => set({ slo_url: v })} mono aria-label="Single logout URL" />
        </Field>
        <Field label="Back-channel logout URL (SOAP, optional)" hint="Saros signs the person out here when their Saros session ends." error={err("slo_backchannel_url")}>
          <Input value={f.slo_backchannel_url} onChange={(v) => set({ slo_backchannel_url: v })} mono aria-label="Back-channel logout URL" />
        </Field>
        <ReasonField />
        {problem && <Problem message={problem.text} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="iam" loading={busy} onClick={save}>
            {sp ? "Save" : "Register"}
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}

export function SamlRetireDialog({ app, onClose, onDone }: { app: string; onClose: () => void; onDone: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    setBusy(true);
    const r = await retireSamlSp(app);
    setBusy(false);
    if (r.state === "ok") onDone(r.data.waiting ? `Waiting for a second person (request ${r.data.waiting.id}).` : `SAML sign-in for ${app} retired.`);
    else setProblem(r.state === "unavailable" ? unavailableText(r) : r.message);
  };
  return (
    <DrillModal title={`Retire SAML sign-in for ${app}?`} subtitle="People can no longer sign in to it through SAML." size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="err" permission="iam" loading={busy} onClick={go}>
            Retire now
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
