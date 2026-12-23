"use client";

import { HiddenSecret } from "../kit/HiddenSecret";
import { useId, useState } from "react";
import { makeKey, makeSecret, revokeKey, said, showFirstSecret, stopOldSecret, type ConnectClient, type ConnectKey, type ConnectPage } from "@/lib/api/connect";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { RelTime } from "../kit/meta";
import { Button, Card, CardHead, Kicker, TextField, Well } from "../kit/primitives";
import { useToast } from "../kit/Toast";
import { SecretLines, type Stopping } from "../app-signin/secret";
import { worksUntil } from "../app-signin/words";
import { RadioCards } from "../pick/wizard";
import { Code, Copy, Failed, HINT, Line, Lines, SMALL, exact } from "./parts";

/**
 * The app's key and its sign-in secrets: make, copy once, replace, revoke. A new one lives in this component's memory until its
 * dialog closes, and nowhere else: not in storage, the address, or the page's data.
 */
export function KeyCard({ page, onChanged }: { page: ConnectPage; onChanged: () => void }) {
  const [open, setOpen] = useState<"make" | ConnectKey | null>(null);
  const [once, setOnce] = useState<Once | null>(null);
  const keys = page.keys ?? [];
  const working = keys.filter((k) => k.state === "live" || k.state === "overlap");
  return (
    <Card as="section">
      <CardHead
        title="Key"
        sub="The app proves who it is with this."
        right={
          page.may.key && (
            <Button h={32} onClick={() => setOpen("make")}>
              {working.length ? "Replace the key" : "Make a key"}
            </Button>
          )
        }
      />
      {working.length ? (
        <Lines label="Keys that work now">
          {working.map((k, i) => (
            <Line
              key={k.id}
              first={i === 0}
              title={<Code>{k.prefix}…</Code>}
              right={
                page.may.key &&
                working.length > 1 && (
                  <Button variant="danger-outline" h={28} aria-label={`Revoke the key ${k.prefix}`} onClick={() => setOpen(k)}>
                    Revoke
                  </Button>
                )
              }
            >
              <p style={HINT}>
                Made <RelTime iso={k.created_at} />
                {k.created_by ? ` by ${k.created_by}` : ""}. {k.last_used_at ? <>Last used <RelTime iso={k.last_used_at} />.</> : "Never used."}
                {k.expires_at ? ` Replaced: it works until ${exact(k.expires_at)}.` : ""}
              </p>
            </Line>
          ))}
        </Lines>
      ) : (
        <p style={{ ...SMALL, padding: "16px 18px" }}>No key works now. Make one, then put it in the app&apos;s secret store.</p>
      )}
      {open === "make" && <MakeKey page={page} replaces={working.length > 0} onClose={() => setOpen(null)} onMade={(o) => (setOpen(null), setOnce(o), onChanged())} />}
      {open && open !== "make" && <Revoke page={page} k={open} onClose={() => setOpen(null)} onDone={() => (setOpen(null), onChanged())} />}
      {once && <ShownOnce {...once} gone={stopped(keys, once.keyId)} onCopied={onChanged} onClose={() => setOnce(null)} />}
    </Card>
  );
}

/** Whether a key just made is on record and no longer works: somebody made another since, with no overlap. */
export const stopped = (keys: readonly ConnectKey[], id: string | undefined): boolean => keys.some((k) => k.id === id && k.state !== "live" && k.state !== "overlap");

export function SecretCard({ page, onChanged }: { page: ConnectPage; onChanged: () => void }) {
  const [open, setOpen] = useState<ConnectClient | null>(null);
  const [stop, setStop] = useState<{ client: ConnectClient; which: Exclude<Stopping, null> } | null>(null);
  const [once, setOnce] = useState<Once | null>(null);
  const act = useAct();
  const show = (c: ConnectClient) =>
    act.run(async () => {
      const made = await showFirstSecret(page.app.ref, c.client_id);
      setOnce({ title: "Copy the secret now", label: "The secret", value: made.secret, line: "", name: "SAROS_CLIENT_SECRET" });
      onChanged();
    });
  const clients = (page.signin?.clients ?? []).filter((c) => c.secret);
  if (!clients.length) return null;
  return (
    <Card as="section">
      <CardHead title="Sign-in secret" sub="Your app's server sends it when somebody signs in." />
      <Lines label="Sign-in clients">
        {clients.map((c, i) => (
          <Line
            key={c.client_id}
            first={i === 0}
            title={c.name}
            right={
              c.secret_shown === "nobody" ? (
                page.may.first_secret && (
                  <Button h={32} disabled={act.busy} onClick={() => show(c)} aria-label={`Show the secret of ${c.name} once`}>
                    {act.busy ? "Showing it…" : "Show it once"}
                  </Button>
                )
              ) : page.may.secret && (
                <Button h={32} onClick={() => setOpen(c)} aria-label={`Replace the secret of ${c.name}`}>
                  Replace the secret
                </Button>
              )
            }
          >
            <Code>{c.client_id}</Code>
            {c.secret_shown === "nobody" ? (
              <p style={SMALL}>{page.may.first_secret ? "Your secret is ready." : "Its secret is ready. Only the app's team or its owner can show it, once."}</p>
            ) : (
              <>
                <p style={HINT}>{c.last_sign_in_at ? <>Last sign-in <RelTime iso={c.last_sign_in_at} />.</> : `Nobody has signed in with it yet. ${c.secret_shown === "made" ? "Its secret was shown once, to whoever made it." : "The admin who set it up was shown the first secret."} If you do not have it, replace it.`}</p>
                <SecretLines secrets={c.secrets} off={!page.may.secret} onStop={(which) => which && setStop({ client: c, which })} />
              </>
            )}
          </Line>
        ))}
      </Lines>
      {act.error && (
        <div style={{ padding: "0 18px 14px" }}>
          <Failed>The secret was not shown. {act.error}</Failed>
        </div>
      )}
      {open && <ReplaceSecret page={page} client={open} onClose={() => setOpen(null)} onMade={(o) => (setOpen(null), setOnce(o), onChanged())} />}
      {stop && <StopSecret page={page} {...stop} onClose={() => setStop(null)} onDone={() => (setStop(null), onChanged())} />}
      {once && <ShownOnce {...once} onClose={() => setOnce(null)} />}
    </Card>
  );
}

/* ═══════════════════ the dialogs ═══════════════════ */

const OVERLAPS = [
  { id: "24", name: "In 24 hours", gloss: "The running app keeps working while you change the key. Choose this for a lost key too." },
  { id: "168", name: "In 7 days", gloss: "For an app that takes days to change." },
  { id: "0", name: "Now", gloss: "Only for a key somebody else has seen. The app and the work it is doing stop at once, until it has the new key." },
];

const SECRET_OVERLAPS = [
  { id: "24", name: "In 24 hours", gloss: "People keep signing in while you change the secret. Choose this for a lost secret too." },
  { id: "168", name: "In 7 days", gloss: "For an app that takes days to change." },
  { id: "0", name: "Now", gloss: "Only for a secret somebody else has seen. Every earlier one stops too. Nobody can sign in until the app has the new one." },
];

function MakeKey({ page, replaces, onClose, onMade }: { page: ConnectPage; replaces: boolean; onClose: () => void; onMade: (o: Once) => void }) {
  const id = useId();
  const [hours, setHours] = useState<number>(24);
  const act = useAct();
  return (
    <Dialog onClose={() => !act.busy && onClose()} labelledBy={id} width={480} danger={replaces} scroll>
      <DialogHead
        id={id}
        title={replaces ? `Replace the key of ${page.app.name}?` : `Make a key for ${page.app.name}`}
        sub={replaces ? "You get a new key, shown once. The old one stops when you say." : "It is shown once. Have your secret store open."}
      />
      <div style={{ padding: "14px 22px 0", display: "flex", flexDirection: "column", gap: 8 }}>
        {replaces && (
          <>
            <Kicker>The old key stops</Kicker>
            <div onKeyDown={arrows}>
              <RadioCards label="The old key stops" options={OVERLAPS} value={String(hours)} onPick={(v) => setHours(Number(v))} />
            </div>
          </>
        )}
        {act.error && <Failed>No key was made. {act.error}</Failed>}
      </div>
      <DialogFoot>
        <Button h={32} disabled={act.busy} onClick={onClose}>
          Cancel
        </Button>
        <Button
          h={32}
          variant={replaces ? "danger" : "primary"}
          disabled={act.busy}
          onClick={() =>
            act.run(async () => {
              const made = await makeKey(page.app.ref, replaces ? hours : 24);
              onMade({
                title: "Copy the new key now",
                label: "The key",
                value: made.key,
                keyId: made.minted.id,
                line: !made.replaced ? "" : !made.old_stops_at || hours === 0 ? "The old key has stopped." : `The old key works until ${exact(made.old_stops_at)}.`,
                name: page.block?.lines.find((l) => l.from === "key")?.name ?? (page.app.sort === "agent" ? "AGENTFACTORY_KEY" : "SAROS_WORKLOAD_KEY"),
              });
            })
          }
        >
          {act.busy ? "Making it…" : replaces ? "Replace the key" : "Make the key"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

function Revoke({ page, k, onClose, onDone }: { page: ConnectPage; k: ConnectKey; onClose: () => void; onDone: () => void }) {
  const id = useId();
  const [reason, setReason] = useState("");
  const act = useAct();
  const toast = useToast();
  return (
    <Dialog onClose={() => !act.busy && onClose()} labelledBy={id} width={440} danger>
      <DialogHead id={id} title="Revoke this key?" sub="Anything still using it stops at once. It cannot be brought back." />
      <div style={{ padding: "14px 22px 0", display: "flex", flexDirection: "column", gap: 10 }}>
        <Well>
          <Code>{k.prefix}…</Code>
        </Well>
        <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <Kicker as="span">Why</Kicker>
          <TextField h={34} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          <span style={HINT}>One line, for the record.</span>
        </label>
        {act.error && <Failed>The key still works. {act.error}</Failed>}
      </div>
      <DialogFoot>
        <Button h={32} disabled={act.busy} onClick={onClose}>
          Cancel
        </Button>
        <Button
          h={32}
          variant="danger"
          disabled={act.busy || !reason.trim()}
          title={reason.trim() ? undefined : "Say why first."}
          onClick={() =>
            act.run(async () => {
              await revokeKey(page.app.ref, k.id, reason.trim());
              toast.show("Key revoked");
              onDone();
            })
          }
        >
          {act.busy ? "Revoking…" : "Revoke the key"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

function ReplaceSecret({ page, client, onClose, onMade }: { page: ConnectPage; client: ConnectClient; onClose: () => void; onMade: (o: Once) => void }) {
  const id = useId();
  const [hours, setHours] = useState(24);
  const act = useAct();
  return (
    <Dialog onClose={() => !act.busy && onClose()} labelledBy={id} width={480} danger scroll>
      <DialogHead id={id} title={`Replace the secret of ${client.name}?`} sub="You get a new secret, shown once. The old one stops when you say." />
      <div style={{ padding: "14px 22px 0", display: "flex", flexDirection: "column", gap: 8 }}>
        <Kicker>The old secret stops</Kicker>
        <div onKeyDown={arrows}>
          <RadioCards label="The old secret stops" options={SECRET_OVERLAPS} value={String(hours)} onPick={(v) => setHours(Number(v))} />
        </div>
        {act.error && <Failed>No secret was made. {act.error}</Failed>}
      </div>
      <DialogFoot>
        <Button h={32} disabled={act.busy} onClick={onClose}>
          Cancel
        </Button>
        <Button
          h={32}
          variant="danger"
          disabled={act.busy}
          onClick={() =>
            act.run(async () => {
              const made = await makeSecret(page.app.ref, client.client_id, hours);
              onMade({ title: "Copy the new secret now", label: "The secret", value: made.secret, line: hours === 0 || !made.old_stops_at ? "Every earlier secret has stopped." : worksUntil(made.old_stops_at), name: "SAROS_CLIENT_SECRET" });
            })
          }
        >
          {act.busy ? "Making it…" : "Replace the secret"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

/** End an old secret's time early: one, or every one. The current one goes on. */
function StopSecret({ page, client, which, onClose, onDone }: { page: ConnectPage; client: ConnectClient; which: Exclude<Stopping, null>; onClose: () => void; onDone: () => void }) {
  const id = useId();
  const act = useAct();
  const toast = useToast();
  const all = which === "all";
  return (
    <Dialog onClose={() => !act.busy && onClose()} labelledBy={id} width={460} danger>
      <DialogHead
        id={id}
        title={all ? `Stop every old secret of ${client.name}?` : `Stop this old secret of ${client.name}?`}
        sub={`${!all && which.created_at ? `The one made ${exact(which.created_at)}. ` : ""}If the app still uses it, nobody can sign in until it has the new one.`}
      />
      {act.error && (
        <div style={{ padding: "12px 22px 0" }}>
          <Failed>Nothing was stopped. {act.error}</Failed>
        </div>
      )}
      <DialogFoot>
        <Button h={32} disabled={act.busy} onClick={onClose}>
          Cancel
        </Button>
        <Button
          h={32}
          variant="danger"
          disabled={act.busy}
          onClick={() =>
            act.run(async () => {
              await stopOldSecret(page.app.ref, client.client_id, all ? null : which.id);
              toast.show(all ? "Old secrets stopped" : "Old secret stopped");
              onDone();
            })
          }
        >
          {act.busy ? "Stopping…" : all ? "Stop all old secrets now" : "Stop the old secret now"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

interface Once {
  title: string;
  label: string;
  value: string;
  line: string;
  name: string;
  /** The id of a new key, to see whether it still works. */
  keyId?: string;
}

/** The new key or secret, once. Closing before it was copied asks first, since it cannot be shown again. */
export function ShownOnce({ title, label, value, line, name, gone = false, onCopied, onClose }: Once & { /** Somebody made another key since, and this one has stopped. */ gone?: boolean; onCopied?: () => void; onClose: () => void }) {
  const id = useId();
  const [copied, setCopied] = useState(false);
  const [asked, setAsked] = useState(false);
  const close = () => (copied || asked ? onClose() : setAsked(true));
  return (
    <Dialog onClose={close} labelledBy={id} width={520}>
      <DialogHead id={id} title={title} sub="Saros does not keep it, so it is never shown again." />
      <div style={{ padding: "14px 22px 0", display: "flex", flexDirection: "column", gap: 10 }}>
        <Well>
          <span data-secret-once="">
            <HiddenSecret value={value} label={label.toLowerCase()} />
          </span>
        </Well>
        <p style={SMALL}>
          Put it in the app&apos;s secret store as <Code>{name}</Code>. {line}
        </p>
        {gone && <Failed>This key does not work any more: somebody made another one just after you. Agree who holds it, or make a new one.</Failed>}
        {asked && !copied && <Failed>You have not copied it. Close again to lose it, and make another later.</Failed>}
      </div>
      <DialogFoot>
        <Button h={32} onClick={close}>
          Close
        </Button>
        <Copy text={value} label={label} variant="primary" onCopied={() => (setCopied(true), onCopied?.())} />
      </DialogFoot>
    </Dialog>
  );
}

/** Up and down move between radio cards, as in any radio list. */
export function arrows(e: React.KeyboardEvent<HTMLElement>) {
  const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
  if (!step) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const next = all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length];
  if (!next) return;
  e.preventDefault();
  next.focus();
  next.click();
}

/** One action at a time: busy while it runs, its failure in plain words. */
export function useAct() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = (job: () => Promise<void>) => {
    setBusy(true);
    setError("");
    job()
      .catch((e: unknown) => setError(said(e)))
      .finally(() => setBusy(false));
  };
  return { busy, error, run };
}
