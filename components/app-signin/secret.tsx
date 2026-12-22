"use client";

import { useEffect, useState } from "react";
import type { SsoClient } from "@/lib/api/access-ui";
import { readSetupCheck, replaceSecret, sayFailed, stopOldSecret } from "@/lib/api/app-signin";
import { useGate } from "../ui";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { RadioCard } from "../kit/formParts";
import { absoluteTime } from "../kit/metaText";
import { Button, Callout, Card, CardHead, Kicker, onChoiceKeys } from "../kit/primitives";
import { BODY, Failed, PAD, Value, WithConnection } from "./parts";

/**
 * The client ID and the secret, the one time the secret can be seen. It lives in the state of whoever opened this and goes when it
 * closes. Escape and the scrim ask first: closing loses the secret for good.
 */
export function SecretOnce({ clientId, secret, waiting, oldStopsAt, onClose }: { clientId: string; secret: string; waiting: boolean; oldStopsAt?: string | null; onClose: () => void }) {
  const [leaving, setLeaving] = useState(false);
  return (
    <Dialog onClose={() => setLeaving(true)} labelledBy="secret-once" width={560}>
      <DialogHead id="secret-once" title="Copy the secret now" sub="Saros shows it once and keeps no copy. Give it to the app's team through your password manager or secret store, never by mail or chat." />
      <div style={{ padding: "12px 22px 0" }} data-secret-once>
        <Value label="Client ID" value={clientId} />
        <Value label="Client secret" value={secret} />
        {waiting && <Callout style={{ marginTop: 12 }}>A second Saros administrator must approve this connection. Until then the app cannot sign anyone in.</Callout>}
        {oldStopsAt !== undefined && <Callout style={{ marginTop: 12 }}>{oldStopsAt ? `The old secret stops on ${absoluteTime(oldStopsAt)}. Put this one in the app before then.` : "The old secret has stopped. Nobody can sign in to the app until it has this one."}</Callout>}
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

export const OVERLAPS = [
  { hours: 24, name: "In 24 hours", gloss: "Sign-in keeps working while the app's team puts the new one in." },
  { hours: 168, name: "In 7 days", gloss: "For an app that takes days to change." },
  { hours: 0, name: "Now", gloss: "For a secret someone else has seen. Nobody can sign in until the app has the new one." },
];

/** Replace the secret: when the old one stops is chosen here and said again with the new one. */
export function ReplaceSecret({ app, client, onClose, onDone }: { app: string; client: SsoClient; onClose: () => void; onDone: (made: { secret: string; oldStopsAt: string | null }) => void }) {
  const [hours, setHours] = useState(24);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    setBusy(true);
    setProblem("");
    const r = await replaceSecret(app, client, hours, "Secret replaced from the app's sign-in screen");
    setBusy(false);
    if (r.state === "ok") onDone(r.data);
    else setProblem(sayFailed(r, "Replacing the secret"));
  };
  const pick = (k: string) => setHours(Number(k));
  return (
    <Dialog danger onClose={() => !busy && onClose()} labelledBy="replace-secret" width={480} scroll>
      <DialogHead id="replace-secret" title="Replace the secret?" sub="You get a new one, shown once. People already signed in stay signed in." />
      <div style={{ padding: "14px 22px 0", display: "grid", gap: 10 }}>
        <Kicker id="old-stops">The old secret stops</Kicker>
        <div role="radiogroup" aria-labelledby="old-stops" onKeyDown={(e) => onChoiceKeys(e, OVERLAPS.map((o) => ({ key: String(o.hours), available: true })), String(hours), pick)} style={{ display: "grid", gap: 8 }}>
          {OVERLAPS.map((o) => (
            <RadioCard key={o.hours} on={hours === o.hours} label={o.name} gloss={o.gloss} onPick={() => setHours(o.hours)} />
          ))}
        </div>
        {problem && <Failed>{problem}</Failed>}
      </div>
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

/** End the overlap early, for an old secret someone else has seen. */
export function StopOldSecret({ app, client, onClose, onDone }: { app: string; client: SsoClient; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    setBusy(true);
    const r = await stopOldSecret(app, client, "Old secret stopped from the app's sign-in screen");
    setBusy(false);
    if (r.state === "ok") onDone();
    else setProblem(sayFailed(r, "Stopping the old secret"));
  };
  return (
    <Dialog danger onClose={() => !busy && onClose()} labelledBy="stop-old" width={460}>
      <DialogHead id="stop-old" title="Stop the old secret now?" sub="If the app does not have the new one yet, nobody can sign in to it until it does." />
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
          {busy ? "Stopping" : "Stop it now"}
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
  const [open, setOpen] = useState<"replace" | "stop" | null>(null);
  const [made, setMade] = useState<{ secret: string; oldStopsAt: string | null } | null>(null);
  const [stops, setStops] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    readSetupCheck(app, client.client_id).then((r) => live && r.state === "ok" && setStops(r.data.old_secret_stops_at), () => undefined);
    return () => {
      live = false;
    };
  }, [app, client.client_id, client.version]);
  return (
    <Card as="section">
      <CardHead
        title="Sign-in secret"
        right={
          client.secret_set && (
            <Button h={32} disabled={gate.off} title={gate.why || undefined} onClick={() => setOpen("replace")}>
              Replace secret
            </Button>
          )
        }
      />
      <div style={{ ...PAD, display: "grid", gap: 10 }}>
        <p style={BODY}>{client.secret_set ? "The app has a secret. Saros cannot show it again: if it is lost or was seen by someone, replace it." : "This app keeps no secret."}</p>
        {stops && <OldSecret stops={stops} off={gate.off} onStop={() => setOpen("stop")} />}
      </div>
      {open === "replace" && <ReplaceSecret app={app} client={client} onClose={() => setOpen(null)} onDone={(m) => (setOpen(null), setMade(m))} />}
      {open === "stop" && <StopOldSecret app={app} client={client} onClose={() => setOpen(null)} onDone={() => (setOpen(null), setStops(null), again())} />}
      {made && <SecretOnce clientId={client.client_id} secret={made.secret} oldStopsAt={made.oldStopsAt} waiting={false} onClose={() => (setMade(null), again())} />}
    </Card>
  );
}

/** The old secret still works: until when, and the way to stop it now. */
export function OldSecret({ stops, off, onStop }: { stops: string; off: boolean; onStop: () => void }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }} data-old-secret>
      <p style={{ ...BODY, flex: "1 1 220px" }}>The secret before this one still works. It stops on {absoluteTime(stops)}.</p>
      <Button h={30} variant="danger-outline" disabled={off} onClick={onStop}>
        Stop it now
      </Button>
    </div>
  );
}
