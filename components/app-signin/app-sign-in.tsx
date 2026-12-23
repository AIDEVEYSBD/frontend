"use client";

import { useEffect, useState } from "react";
import { changeWaitsText, readSamlSp, retireSsoClient, type Read, type SamlSp, type SsoClient, type SsoWrite } from "@/lib/api/access-ui";
import { isAbort } from "@/lib/api/http";
import { readSetupCheck, readSignInStatus, sayFailed, type SetupItem, type SetupReport } from "@/lib/api/app-signin";
import { useGate } from "../ui";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { KebabMenu, type MenuEntry } from "../kit/Menu";
import { Button, Callout, Card, CardHead, Chip, Kicker } from "../kit/primitives";
import { RelTime } from "../kit/meta";
import { useToast } from "../kit/Toast";
import { BODY, Failed, Loading, NOTE, PAD, Value, useConnections } from "./parts";
import { ReplaceSecret, SecretLines, SecretOnce, StopOldSecret, type Stopping } from "./secret";
import { SetupDialog } from "./setup-dialog";
import { TestSignInDialog } from "./test-sign-in";
import { IF_FAILING, ITEM, STATE, deploymentFaults, fixedBy, wordOf } from "./words";

/**
 * How people sign in to one app through Saros: set it up, give the app's team its values, test it, and see what is wrong and who fixes
 * it. Self-contained: it takes the app's name in Saros (`authz_apps.name`) and reads the rest itself.
 */
export function AppSignIn({ app }: { app: string }) {
  const { read, again } = useConnections(app);
  const [status, setStatus] = useState<SetupItem[] | null>(null);
  const [setup, setSetup] = useState(false);
  const [made, setMade] = useState<Made | null>(null);
  const gate = useGate("iam");
  // SAML is set up on another screen; that a change of it waits is said here too.
  const [saml, setSaml] = useState("");
  useEffect(() => {
    let live = true;
    readSamlSp(app).then((r) => live && setSaml(samlLine(r)), () => undefined);
    return () => {
      live = false;
    };
  }, [app, read]);
  useEffect(() => {
    let live = true;
    readSignInStatus().then((r) => live && r.state === "ok" && setStatus(r.data), () => undefined);
    return () => {
      live = false;
    };
  }, []);

  if (!read) return <Loading title="Sign-in" />;
  if (read.state !== "ok")
    return (
      <Card as="section">
        <CardHead title="Sign-in" />
        <div style={PAD}>
          <Failed again={again}>{sayFailed(read, "Reading the sign-in")}</Failed>
        </div>
      </Card>
    );
  const missing = status ? deploymentFaults(status)[0] : undefined;
  const once = made?.secret && <SecretOnce clientId={made.client.client_id} secret={made.secret} waiting={!!made.waiting} oldStopsAt={made.oldStopsAt} onClose={() => (setMade(null), again())} />;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 14 }} data-app-signin={app}>
      {missing && (
        <Callout>
          <b>Apps cannot sign in here yet.</b> {missing.sentence} {fixedBy(missing.who_fixes)}
        </Callout>
      )}
      {saml && <p style={NOTE} role="status">{saml}</p>}
      {read.data.length === 0 ? (
        <Card as="section">
          <CardHead title="Sign-in" />
          <div style={{ padding: "28px 18px", display: "grid", justifyItems: "center", gap: 12, textAlign: "center" }}>
            <p style={{ ...BODY, maxWidth: 460 }}>No OpenID Connect sign-in is set up for this app. Set it up and Saros gives you the values for the app&apos;s team.</p>
            <Button variant="primary" disabled={gate.off} onClick={() => setSetup(true)}>
              Set up sign-in
            </Button>
            {gate.off && <p style={NOTE}>You need a Saros administrator&apos;s role to set this up.</p>}
          </div>
        </Card>
      ) : (
        read.data.map((c, i) => <Connection key={`${c.client_id}-${c.version}`} app={app} client={c} main={i === 0} again={again} onMade={setMade} />)
      )}
      {setup && (
        <SetupDialog
          app={app}
          client={null}
          onClose={() => setSetup(false)}
          onDone={(w) => {
            setSetup(false);
            if (w.secret) setMade(w);
            else again();
          }}
        />
      )}
      {once}
    </div>
  );
}

/** That a change of the app's SAML sign-in waits, or that this could not be read; "" when there is nothing to say. */
export function samlLine(r: Read<SamlSp | null>): string {
  if (r.state === "ok") return changeWaitsText(r.data?.change_waits, "SAML sign-in");
  return r.state === "error" ? "Whether a change of the SAML sign-in waits could not be read." : "";
}

type Open = "test" | "change" | "replace" | "retire" | null;
/** A secret just made; `oldStopsAt` only when it replaced one (null: the old one has stopped). */
type Made = SsoWrite & { oldStopsAt?: string | null };

export function Connection({ app, client: c, main, again, onMade }: { app: string; client: SsoClient; main: boolean; again: () => void; onMade: (w: Made) => void }) {
  const gate = useGate("iam");
  const toast = useToast();
  const [open, setOpen] = useState<Open>(null);
  const [stopping, setStopping] = useState<Stopping>(null);
  const [report, setReport] = useState<SetupReport | null>(null);
  const [problem, setProblem] = useState("");
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    readSetupCheck(app, c.client_id).then(
      (r) => {
        if (!live) return;
        if (r.state !== "ok") return setProblem(sayFailed(r, "Reading the checks"));
        setReport(r.data);
        setProblem("");
        // Calling the deployment's own address can take seconds: it follows on its own.
        void readSetupCheck(app, c.client_id, { probe: true }).then((p) => live && p.state === "ok" && setReport(p.data), () => undefined);
      },
      (e: unknown) => live && !isAbort(e) && setProblem("The checks could not be read. Reload the page."),
    );
    return () => {
      live = false;
    };
  }, [app, c.client_id, n]);

  const t = c.for_the_app_team;
  const faults = report?.items.filter((i) => i.state === "fault") ?? [];
  const items: MenuEntry[] = [
    { label: "Change addresses", onSelect: () => setOpen("change"), disabled: gate.off, title: gate.why || undefined },
    ...(c.secret_set ? [{ label: "Replace secret", onSelect: () => setOpen("replace"), disabled: gate.off, title: gate.why || undefined }] : []),
    "divider",
    { label: "Remove sign-in", danger: true, onSelect: () => setOpen("retire"), disabled: gate.off, title: gate.why || undefined },
  ];
  return (
    <Card as="section" data-connection={c.client_id}>
      <CardHead
        title={c.name}
        sub={
          <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Standing client={c} report={report} faults={faults.length} />
            {c.last_sign_in_at && (
              <span>
                Last sign-in <RelTime iso={c.last_sign_in_at} />
              </span>
            )}
          </span>
        }
        right={
          <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Button variant={main ? "primary" : "secondary"} h={32} onClick={() => setOpen("test")}>
              Test sign-in
            </Button>
            <KebabMenu label={`Actions for ${c.name}`} items={items} />
          </span>
        }
      />
      <div style={{ ...PAD, display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 20 }}>
        {c.change_waits && <p style={NOTE} role="status">{changeWaitsText(c.change_waits)}</p>}
        <section>
          <Kicker as="h3" style={{ marginBottom: 6 }}>
            For the app&apos;s team
          </Kicker>
          {t ? (
            <>
              <Value label="Saros's address" value={t.issuer} hint="Most sign-in libraries call it the issuer." />
              <Value label="Settings document" value={t.discovery_url} hint="For libraries that ask for a discovery URL." />
              <Value label="Client ID" value={t.client_id} />
              {report && c.secret_set && <SecretLines secrets={report.secrets} off={gate.off} onStop={setStopping} />}
              <Value label="Scopes to ask for" value={t.scopes} />
            </>
          ) : (
            <p style={BODY}>Saros can give these once this deployment has an address for apps.</p>
          )}
        </section>
        <section>
          <Kicker as="h3" style={{ marginBottom: 6 }}>
            What the app&apos;s team gave us
          </Kicker>
          {c.redirect_uris.map((u, i) => (
            <Value key={u} label={i ? "Another return address" : "Return address"} value={u} />
          ))}
          {c.post_logout_redirect_uris.map((u) => (
            <Value key={u} label="Page after signing out" value={u} />
          ))}
          {c.backchannel_logout_uri && <Value label="Sign-out message" value={c.backchannel_logout_uri} />}
          {c.home_url && <Value label="The app's own page" value={c.home_url} />}
        </section>
        <section>
          <Kicker as="h3" style={{ marginBottom: 6 }}>
            Checks
          </Kicker>
          {problem ? <Failed again={() => setN((x) => x + 1)}>{problem}</Failed> : <Checks report={report} />}
        </section>
      </div>
      {open === "test" && <TestSignInDialog app={app} client={c} onClose={() => (setOpen(null), setN((x) => x + 1))} />}
      {open === "change" && <SetupDialog app={app} client={c} onClose={() => setOpen(null)} onDone={(w) => {
            setOpen(null);
            toast.show(w.waiting ? (c.state === "pending" ? "Sent for approval again, with the new addresses" : "Sent to a second administrator. The old addresses work until it is approved.") : "Addresses saved");
            again();
          }} />}
      {open === "replace" && (
        <ReplaceSecret
          app={app}
          client={c}
          onClose={() => setOpen(null)}
          onDone={({ secret, oldStopsAt }) => {
            setOpen(null);
            onMade({ client: c, secret, waiting: null, oldStopsAt });
          }}
        />
      )}
      {stopping && <StopOldSecret app={app} client={c} old={stopping === "all" ? null : stopping} onClose={() => setStopping(null)} onDone={() => (setStopping(null), again())} />}
      {open === "retire" && <Remove app={app} client={c} onClose={() => setOpen(null)} onDone={() => (setOpen(null), again())} />}
    </Card>
  );
}

/** Works only when Saros saw a whole sign-in with today's settings and nothing is wrong. */
export function Standing({ client, report, faults }: { client: SsoClient; report: SetupReport | null; faults: number }) {
  if (client.state === "pending") return <Chip tone="warn">waiting for a second administrator</Chip>;
  if (!report) return <Chip>checking</Chip>;
  if (faults) return <Chip tone="err">needs fixing</Chip>;
  return report.ready ? <Chip tone="ok">works</Chip> : <Chip>not tested yet</Chip>;
}

export function Checks({ report }: { report: SetupReport | null }) {
  if (!report) return <p style={NOTE} role="status">Reading the checks</p>;
  return (
    <>
    <ul style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Checks of this sign-in">
      {report.items
        .filter((i) => i.state !== "not_needed")
        .map((i) => (
          <li key={i.item} data-check={i.item} data-state={i.state} style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 14px", padding: "10px 0", borderTop: "1px solid var(--ar-raised)" }}>
            <span style={{ flex: "0 1 170px", minWidth: 130, fontSize: 12.5, fontWeight: 500 }}>{ITEM[i.item] ?? "Other"}</span>
            <span style={{ flex: "1 1 200px", minWidth: 0, ...BODY }}>
              {i.sentence} {i.state === "fault" && fixedBy(i.who_fixes)}{" "}
              {i.seen_at && (
                <span style={NOTE}>
                  <RelTime iso={i.seen_at} />
                </span>
              )}
            </span>
            <Chip tone={STATE[i.state].tone}>{wordOf(i)}</Chip>
          </li>
        ))}
    </ul>
    <p style={{ ...NOTE, paddingTop: 10, borderTop: "1px solid var(--ar-raised)" }}>{IF_FAILING}</p>
    </>
  );
}

function Remove({ app, client, onClose, onDone }: { app: string; client: SsoClient; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    setBusy(true);
    const r = await retireSsoClient(app, client, "Removed from the app's sign-in screen");
    setBusy(false);
    if (r.state === "ok") onDone();
    else setProblem(sayFailed(r, "Removing the sign-in"));
  };
  return (
    <Dialog danger onClose={() => !busy && onClose()} labelledBy="remove-sign-in" width={460}>
      <DialogHead id="remove-sign-in" title={`Remove ${client.name}?`} sub="Nobody can sign in to the app through this connection any more. Its client ID and secret stop at once and cannot be brought back. The history stays." />
      {problem && (
        <div style={{ padding: "12px 22px 0" }}>
          <Failed>{problem}</Failed>
        </div>
      )}
      <DialogFoot>
        <Button disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => void go()}>
          {busy ? "Removing" : "Remove sign-in"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}
