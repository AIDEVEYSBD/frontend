"use client";

import { HiddenSecret } from "../kit/HiddenSecret";
import { Button, Mono } from "../ui";
import { DrillModal } from "../drill";
import { Code, CopyButton } from "../code";
import { type AppSetupSent } from "@/lib/api/access-ui";
import { Problem } from "./parts";
import { SENT_LINE } from "./logic";

/**
 * The app team's guide, shown once a sign-in app's set-up is sent (the Onboard wizard's last step): issuer, discovery
 * address, client id, the secret once, redirect addresses and scopes, each with a copy button.
 */

/** One copy-ready value of the guide. */
function Value({ label, value, secret = false }: { label: string; value: string; secret?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-2 border-b border-line py-1.5 last:border-0">
      <span className="w-[170px] shrink-0 text-[12px] text-dim">{label}</span>
      {secret ? <HiddenSecret value={value} label={`the ${label.toLowerCase()}`} /> : <Mono className="min-w-0 grow truncate text-[11.5px]">{value}</Mono>}
      <CopyButton text={value} />
    </div>
  );
}

const one = (v: string | string[] | null | undefined): string => (Array.isArray(v) ? v.join(" ") : (v ?? ""));

/** The app team's personalised guide: what their OpenID Connect library needs, filled in, once the request is sent. */
export function Guide({ name, sent, onClose, line }: { name: string; sent: AppSetupSent; onClose: () => void; /** The line under the title; the request's own sentence when not given. */ line?: string }) {
  const t = sent.team;
  const env = t
    ? [`SAROS_ISSUER=${one(t.issuer)}`, `SAROS_CLIENT_ID=${one(t.client_id)}`, ...(sent.clientSecret ? ["SAROS_CLIENT_SECRET="] : []), `SAROS_REDIRECT_URI=${one(t.redirect_uris).split(" ")[0] ?? ""}`, `SAROS_SCOPES="${one(t.scopes)}"`].join("\n")
    : "";
  return (
    <DrillModal title={`Guide for ${name}`} subtitle={line ?? (sent.requestId ? `${SENT_LINE}: request ${sent.requestId}` : "The app is set up")} size="lg" onClose={onClose}>
      <div className="flex flex-col gap-4 p-4" data-dialog="app-guide">
        <p className="text-[12.5px] text-fg">
          Send these values to the app&apos;s team with the integration guide. {sent.requestId ? "Sign-in works once the request is approved. " : ""}A person gets in once they hold a grant of
          one of the app&apos;s roles (Users and access).
        </p>
        {sent.clientSecret && (
          <div className="flex flex-col gap-2 rounded-md border border-err/40 bg-err/5 p-3">
            <span className="text-[12.5px] font-semibold text-fg">The client secret, shown once</span>
            <span className="text-[11.5px] text-dim">Put it straight into the app&apos;s secret store. It is not shown again; if it is lost, rotate it on App sign-in.</span>
            <Value label="Client secret" value={sent.clientSecret} secret />
          </div>
        )}
        {t ? (
          <section className="flex flex-col">
            <Value label="Discovery address" value={one(t.discovery_url)} />
            <Value label="Issuer" value={one(t.issuer)} />
            <Value label="Client id" value={one(t.client_id)} />
            <Value label="Client authentication" value={one(t.auth_method)} />
            <Value label="Redirect addresses" value={one(t.redirect_uris)} />
            {one(t.post_logout_redirect_uris) && <Value label="Sign-out return" value={one(t.post_logout_redirect_uris)} />}
            {one(t.backchannel_logout_uri) && <Value label="Back-channel logout" value={one(t.backchannel_logout_uri)} />}
            <Value label="Scopes" value={one(t.scopes)} />
            <Value label="PKCE" value={one(t.pkce)} />
          </section>
        ) : sent.notConfigured ? (
          <Problem message={`Sign-in is not configured on this deployment, so the addresses cannot be filled in: ${sent.notConfigured}`} />
        ) : (
          <p className="text-[12.5px] text-dim">No sign-in client was registered. Set one up on App sign-in once the app is approved.</p>
        )}
        {env && (
          <section className="flex flex-col gap-2">
            <span className="flex items-center justify-between">
              <span className="text-[12.5px] font-semibold text-fg">As environment variables{sent.clientSecret ? ", with the secret left empty" : ""}</span>
              <CopyButton text={env} label="Copy all" />
            </span>
            <Code text={env} lang="env" />
          </section>
        )}
        <span className="flex justify-end">
          <Button size="sm" variant="solid" tone="ink" onClick={onClose}>
            Done
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
