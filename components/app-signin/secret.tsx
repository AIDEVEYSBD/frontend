"use client";

import { useEffect, useState } from "react";
import type { SsoClient } from "@/lib/api/access-ui";
import { readSetupCheck, replaceSecret, sayFailed, stopOldSecret, type SecretFact } from "@/lib/api/app-signin";
import { isAbort } from "@/lib/api/http";
import { useGate } from "../ui";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { RadioCard } from "../kit/formParts";
import { Bone, Button, Callout, Card, CardHead, Chip, Kicker, onChoiceKeys } from "../kit/primitives";
import { BODY, Failed, NOTE, PAD, Value, WithConnection } from "./parts";
import { whenHere, worksUntil } from "./words";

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
        <Value label="Client secret" value={secret} secret />
        {waiting && <Callout style={{ marginTop: 12 }}>A second Saros administrator must approve this connection. Until then nobody can sign in with this client ID.</Callout>}
        {oldStopsAt !== undefined && <Callout style={{ marginTop: 12 }}>{oldStopsAt ? `${worksUntil(oldStopsAt)} Put this one in the app before then.` : "The old secret has stopped. Nobody can sign in to the app until it has this one."}</Callout>}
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
  { hours: 0, name: "Now", gloss: "For a secret someone else has seen. Every earlier one stops too. Nobody can sign in until the app has the new one." },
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

/** End the overlap early, for an old secret someone else has seen: one of them, or every one (`old` null). */
export function StopOldSecret({ app, client, old, single = !!old, onClose, onDone }: { app: string; client: SsoClient; old: SecretFact | null; /** There is only one old secret, though its id is not at hand. */ single?: boolean; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    setBusy(true);
    const r = await stopOldSecret(app, client, old?.id ?? null, "Old secret stopped from the app's sign-in screen");
    setBusy(false);
    if (r.state === "ok") onDone();
    else setProblem(sayFailed(r, "Stopping the old secret"));
  };
  return (
    <Dialog danger onClose={() => !busy && onClose()} labelledBy="stop-old" width={460}>
      <DialogHead id="stop-old" title={single ? "Stop the old secret now?" : "Stop every old secret now?"} sub={`${old?.created_at ? `The one made ${whenHere(old.created_at)}. ` : ""}If the app still uses it, nobody can sign in until the app has the new one.`} />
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
          {busy ? "Stopping" : single ? "Stop the old secret now" : "Stop them now"}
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
  const [open, setOpen] = useState<"replace" | null>(null);
  const [stopping, setStopping] = useState<Stopping>(null);
  const [made, setMade] = useState<{ secret: string; oldStopsAt: string | null } | null>(null);
  const [secrets, setSecrets] = useState<SecretFact[] | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let live = true;
    readSetupCheck(app, client.client_id).then(
      (r) => live && (r.state === "ok" ? setSecrets(r.data.secrets) : setProblem(sayFailed(r, "Reading the secret's use"))),
      (e: unknown) => live && !isAbort(e) && setProblem("The secret's use could not be read. Reload the page."),
    );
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
        {!client.secret_set ? <p style={BODY}>This app keeps no secret.</p> : problem ? <Failed>{problem}</Failed> : secrets ? <SecretLines secrets={secrets} off={gate.off} onStop={setStopping} /> : <Bone size={12.5} lineHeight={1.5} width="80%" />}
      </div>
      {open === "replace" && <ReplaceSecret app={app} client={client} onClose={() => setOpen(null)} onDone={(m) => (setOpen(null), setMade(m))} />}
      {stopping && <StopOldSecret app={app} client={client} old={stopping === "all" ? null : stopping} onClose={() => setStopping(null)} onDone={() => (setStopping(null), again())} />}
      {made && <SecretOnce clientId={client.client_id} secret={made.secret} oldStopsAt={made.oldStopsAt} waiting={false} onClose={() => (setMade(null), again())} />}
    </Card>
  );
}

/** Which old secret is being stopped. */
export type Stopping = SecretFact | "all" | null;

/** Each secret that works: when it was made, last used and from where, and the way to stop a replaced one now. */
export function SecretLines({ secrets, off, onStop }: { secrets: SecretFact[]; off: boolean; onStop: (which: Stopping) => void }) {
  const old = secrets.filter((s) => s.which === "old");
  return (
    <>
    <ul aria-label="Secrets that work now" style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {secrets.map((s) => (
        <li key={s.id ?? s.which} data-secret-fact={s.which} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 14px", padding: "10px 0", borderTop: "1px solid var(--ar-raised)" }}>
          <span style={{ flex: "0 1 170px", minWidth: 130, fontSize: 12.5, fontWeight: 500 }}>{s.which === "old" ? "Old client secret" : "Client secret"}</span>
          <span style={{ flex: "1 1 200px", minWidth: 0 }}>
            <span style={{ ...BODY, display: "block" }}>
              {s.created_at ? `Made ${whenHere(s.created_at)}. ` : ""}
              {s.last_used_at ? `Last used ${whenHere(s.last_used_at)}${s.last_used_from ? ` from ${s.last_used_from}` : ""}.` : "No use seen yet."}
            </span>
            <span style={{ ...NOTE, display: "block" }}>{s.stops_at ? worksUntil(s.stops_at) : "Saros cannot show it again. It works until you replace it."}</span>
          </span>
          {s.unused && <Chip tone="warn">unused for 90 days</Chip>}
          {s.which === "old" && (
            <Button h={30} variant="danger-outline" disabled={off} onClick={() => onStop(s)}>
              Stop the old secret now
            </Button>
          )}
        </li>
      ))}
    </ul>
    {old.length > 1 && (
      <div style={{ display: "flex", justifyContent: "flex-end", padding: "0 0 10px" }}>
        <Button h={30} variant="danger-outline" disabled={off} onClick={() => onStop("all")}>
          Stop all old secrets now
        </Button>
      </div>
    )}
    </>
  );
}
