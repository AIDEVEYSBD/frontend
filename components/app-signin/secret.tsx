"use client";

import { useState } from "react";
import { rotateSsoSecret, type SsoClient } from "@/lib/api/access-ui";
import { sayFailed } from "@/lib/api/app-signin";
import { useGate } from "../ui";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { Button, Callout, Card, CardHead } from "../kit/primitives";
import { BODY, Failed, PAD, Value, WithConnection } from "./parts";

/**
 * The client ID and the secret, the one time the secret can be seen. It lives in the state of whoever opened this and goes when it
 * closes. Escape and the scrim ask first: closing loses the secret for good.
 */
export function SecretOnce({ clientId, secret, waiting, onClose }: { clientId: string; secret: string; waiting: boolean; onClose: () => void }) {
  const [leaving, setLeaving] = useState(false);
  return (
    <Dialog onClose={() => setLeaving(true)} labelledBy="secret-once" width={560}>
      <DialogHead id="secret-once" title="Copy the secret now" sub="Saros shows it once and keeps no copy. Give it to the app's team through your password manager or secret store, never by mail or chat." />
      <div style={{ padding: "12px 22px 0" }} data-secret-once>
        <Value label="Client ID" value={clientId} />
        <Value label="Client secret" value={secret} />
        {waiting && <Callout style={{ marginTop: 12 }}>A second Saros administrator must approve this connection. Until then the app cannot sign anyone in.</Callout>}
        {leaving && (
          <p role="alert" style={{ ...BODY, marginTop: 12, color: "var(--ar-err)" }}>
            If you close without copying it, the only way back is a new secret.
          </p>
        )}
      </div>
      <DialogFoot>
        <Button variant="primary" onClick={onClose}>
          {leaving ? "Close anyway" : "I have copied it"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

/** Replace the secret: what stops is said before it happens. */
export function ReplaceSecret({ app, client, onClose, onDone }: { app: string; client: SsoClient; onClose: () => void; onDone: (secret: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    setBusy(true);
    setProblem("");
    const r = await rotateSsoSecret(app, client, "Secret replaced from the app's sign-in screen");
    setBusy(false);
    if (r.state === "ok" && r.data.secret) onDone(r.data.secret);
    else setProblem(r.state === "ok" ? "Saros answered without a new secret. Reload the page before you try again." : sayFailed(r, "Replacing the secret"));
  };
  return (
    <Dialog danger onClose={() => !busy && onClose()} labelledBy="replace-secret" width={460}>
      <DialogHead id="replace-secret" title="Replace the secret?" sub="The old secret stops at once. Nobody new can sign in to the app until its team puts in the new one. People already signed in stay signed in." />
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
          {busy ? "Replacing" : "Replace secret"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

/** An app's sign-in secret on its own, for a screen that lists an app's keys and secrets. */
export function AppSignInSecret({ app, clientId }: { app: string; clientId?: string }) {
  return (
    <WithConnection app={app} clientId={clientId} title="Sign-in secret">
      {(c, again) => <SecretCard app={app} client={c} again={again} />}
    </WithConnection>
  );
}

function SecretCard({ app, client, again }: { app: string; client: SsoClient; again: () => void }) {
  const gate = useGate("iam");
  const [asking, setAsking] = useState(false);
  const [secret, setSecret] = useState("");
  return (
    <Card as="section">
      <CardHead
        title="Sign-in secret"
        right={
          client.secret_set && (
            <Button h={32} disabled={gate.off} title={gate.why || undefined} onClick={() => setAsking(true)}>
              Replace secret
            </Button>
          )
        }
      />
      <div style={PAD}>
        <p style={BODY}>{client.secret_set ? "The app has a secret. Saros cannot show it again: if it is lost or was seen by someone, replace it." : "This app keeps no secret."}</p>
      </div>
      {asking && <ReplaceSecret app={app} client={client} onClose={() => setAsking(false)} onDone={(s) => (setAsking(false), setSecret(s))} />}
      {secret && <SecretOnce clientId={client.client_id} secret={secret} waiting={false} onClose={() => (setSecret(""), again())} />}
    </Card>
  );
}
