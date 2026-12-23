"use client";

import { useState } from "react";
import { Button } from "../../ui";
import { DrillModal } from "../../drill";
import { readApps, readSamlSp, readSsoClients, unavailableText, type App, type SsoClient, type SsoWrite } from "@/lib/api/access-ui";
import { AccessPage, Answered, Notice, useRead } from "../parts";
import { ClientActDialog, ClientCard, ClientDialog, ReadOnlyLine, SecretOnceModal } from "./clients";
import { StopOldSecret } from "../../app-signin/secret";
import { SamlCard, SamlDialog, SamlRetireDialog } from "./saml";
import { SheetSection } from "./sheet";

/**
 * IAM -> Apps: single sign-on for the use-case apps (addenda/sso-broker.md §10). Each app opens a modal with its OpenID Connect
 * clients, its SAML service provider and its integration sheet. Saros's own app is not a client of its broker, so it is not listed.
 */
export function AppSignInView() {
  const { read } = useRead(() => readApps());
  const [open, setOpen] = useState<App | null>(null);
  return (
    <AccessPage title="App sign-in" line="Saros signs people in to each use-case app and lets in only those with a role there.">
      <ReadOnlyLine />
      <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
        <div className="p-3">
          <Answered read={read} what="The apps could not be read" compact>
            {(apps) => <AppList apps={apps.filter((a) => a.name !== "saros")} onOpen={setOpen} />}
          </Answered>
        </div>
      </section>
      {open && <AppSignInModal app={open} onClose={() => setOpen(null)} />}
    </AccessPage>
  );
}

export function AppList({ apps, onOpen }: { apps: App[]; onOpen: (a: App) => void }) {
  if (!apps.length) return <p className="text-[12.5px] text-dim" data-no-apps>No use-case app yet. Add one with New app on Roles and permissions, then set up its sign-in here.</p>;
  return (
    <ul className="flex flex-col divide-y divide-line" data-app-list>
      {apps.map((a) => (
        <li key={a.name}>
          <button
            type="button"
            title={`Set up sign-in for ${a.label ?? a.name}`}
            onClick={() => onOpen(a)}
            className="focusable flex w-full cursor-pointer items-center gap-3 rounded-sm px-1 py-2.5 text-left text-[12.5px] hover:bg-raise/40"
          >
            <span className="font-medium text-fg">{a.label ?? a.name}</span>
            <span className="font-mono text-[11px] text-faint">{a.name}</span>
            <span className="grow" />
            <span className="text-[12px] text-dim">Set up sign-in</span>
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-faint">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
        </li>
      ))}
    </ul>
  );
}

type Dialog =
  | { kind: "client"; client: SsoClient | null }
  | { kind: "act"; client: SsoClient; act: "rotate" | "retire" }
  | { kind: "stop-old"; client: SsoClient }
  | { kind: "saml" }
  | { kind: "saml-retire" };

/** The notice after a client write: a change waiting for a second person names its request; otherwise the plain result. */
export function writeNoticeText(w: SsoWrite | null, text: string): string {
  return w?.waiting ? `${w.waiting.summary} (request ${w.waiting.id}).` : text;
}

/** One app's sign-in: clients, SAML, sheet. A secret from a create or rotate answer lives only in `once` until its modal closes. */
export function AppSignInModal({ app, onClose }: { app: App; onClose: () => void }) {
  const clients = useRead(() => readSsoClients(app.name), [app.name]);
  const saml = useRead(() => readSamlSp(app.name), [app.name]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [once, setOnce] = useState<{ client: SsoClient; secret: string } | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const wrote = (w: SsoWrite | null, text: string) => {
    setDialog(null);
    setNotice({ tone: "ok", text: writeNoticeText(w, text) });
    if (w?.secret) setOnce({ client: w.client, secret: w.secret });
    clients.reload();
  };
  const name = app.label ?? app.name;
  const hasClients = clients.read?.state === "ok" && clients.read.data.items.some((c) => c.state !== "retired");
  const sp = saml.read?.state === "ok" ? saml.read.data : null;
  return (
    <DrillModal title={`Sign-in for ${name}`} subtitle="OpenID Connect or SAML; values for the app team to copy." size="xl" href="/access/roles" onClose={onClose}>
      <div className="flex flex-col gap-5 p-4" data-app-sign-in={app.name}>
        <Notice notice={notice} onDismiss={() => setNotice(null)} />
        <section className="flex flex-col gap-2" data-section="oidc">
          <header className="flex flex-wrap items-center gap-3">
            <h3 className="text-[13.5px] font-semibold text-fg">OpenID Connect</h3>
            {clients.read?.state === "ok" && clients.read.data.status_line && <span className="text-[11.5px] text-faint">{clients.read.data.status_line}</span>}
            <span className="grow" />
            <Button size="sm" variant="solid" tone="ink" permission="iam" disabled={clients.read?.state !== "ok"} title={clients.read?.state === "unavailable" ? unavailableText(clients.read) : undefined} onClick={() => setDialog({ kind: "client", client: null })}>
              Register a client
            </Button>
          </header>
          <Answered read={clients.read} what="The app's clients could not be read" compact>
            {(d) =>
              d.items.length ? (
                <div className="flex flex-col gap-2">
                  {d.items.map((c) => (
                    <ClientCard
                      key={c.client_id}
                      c={c}
                      onEdit={() => setDialog({ kind: "client", client: c })}
                      onRotate={() => setDialog({ kind: "act", client: c, act: "rotate" })}
                      onRetire={() => setDialog({ kind: "act", client: c, act: "retire" })}
                      onStopOld={() => setDialog({ kind: "stop-old", client: c })}
                    />
                  ))}
                </div>
              ) : (
                <p className="text-[12.5px] text-dim" data-no-clients>No client yet. Register one with the app&apos;s redirect URI.</p>
              )
            }
          </Answered>
        </section>
        <section className="flex flex-col gap-2" data-section="saml">
          <header className="flex flex-wrap items-center gap-3">
            <h3 className="text-[13.5px] font-semibold text-fg">SAML 2.0</h3>
            <span className="grow" />
            {saml.read?.state === "ok" && !sp && (
              <Button size="sm" variant="solid" tone="ink" permission="iam" onClick={() => setDialog({ kind: "saml" })}>
                Register a service provider
              </Button>
            )}
          </header>
          <Answered read={saml.read} what="The app's SAML service provider could not be read" compact>
            {(found) =>
              found ? (
                <SamlCard app={app.name} sp={found} onEdit={() => setDialog({ kind: "saml" })} onRetire={() => setDialog({ kind: "saml-retire" })} onNotice={(text) => setNotice({ tone: "err", text })} />
              ) : (
                <p className="text-[12.5px] text-dim" data-no-saml>No SAML service provider. Register one only if the app cannot use OpenID Connect.</p>
              )
            }
          </Answered>
        </section>
        <section className="flex flex-col gap-2" data-section="sheet">
          <h3 className="text-[13.5px] font-semibold text-fg">Integration sheet</h3>
          <SheetSection app={app.name} oidc={hasClients} saml={sp !== null} />
        </section>
      </div>
      {dialog?.kind === "client" && <ClientDialog app={app.name} client={dialog.client} onClose={() => setDialog(null)} onDone={(w) => wrote(w, dialog.client ? `${w.client.name} saved.` : `${w.client.name} registered.`)} />}
      {dialog?.kind === "act" && <ClientActDialog app={app.name} client={dialog.client} act={dialog.act} onClose={() => setDialog(null)} onDone={wrote} />}
      {dialog?.kind === "stop-old" && (
        <StopOldSecret app={app.name} client={dialog.client} old={null} single={dialog.client.old_secrets === 1} onClose={() => setDialog(null)} onDone={() => wrote(null, dialog.client.old_secrets === 1 ? "The old secret is stopped." : "The old secrets are stopped.")} />
      )}
      {dialog?.kind === "saml" && (
        <SamlDialog
          app={app.name}
          sp={sp}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            setNotice({ tone: "ok", text });
            saml.reload();
          }}
        />
      )}
      {dialog?.kind === "saml-retire" && (
        <SamlRetireDialog
          app={app.name}
          onClose={() => setDialog(null)}
          onDone={(text) => {
            setDialog(null);
            setNotice({ tone: "ok", text });
            saml.reload();
          }}
        />
      )}
      {once && <SecretOnceModal client={once.client} secret={once.secret} onClose={() => setOnce(null)} />}
    </DrillModal>
  );
}
