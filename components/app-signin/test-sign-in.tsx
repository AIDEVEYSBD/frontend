"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SsoClient } from "@/lib/api/access-ui";
import { isAbort } from "@/lib/api/http";
import { readSetupCheck, sayFailed, type SetupReport } from "@/lib/api/app-signin";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { Bone, Button, ButtonLink, Callout, Chip, Dot } from "../kit/primitives";
import { BODY, Failed, NOTE, WithConnection } from "./parts";
import { SENTENCE_CASE, TEST_STEPS, deploymentFaults, fixedBy, quietText, stepOf, verdict } from "./words";

/** How long a test waits for the person to sign in to the app, and how often it looks. */
export const TEST_FOR_MS = 5 * 60_000;
export const LOOK_EVERY_MS = 2_000;
/** An app that cannot reach Saros fails before it sends anyone here, so Saros sees nothing: say so after this long. */
export const QUIET_MS = 30_000;

/**
 * "Test sign-in": the person signs in to the real app in another tab, and each step appears here as Saros sees it happen. Nothing is
 * simulated: a step is done only when the app did it, in a sign-in begun after this opened, by this person.
 */
export function TestSignInDialog({ app, client, onClose }: { app: string; client: SsoClient; onClose: () => void }) {
  const [round, setRound] = useState(0);
  return <Round key={round} app={app} client={client} onClose={onClose} onAgain={() => setRound((n) => n + 1)} />;
}

function Round({ app, client, onClose, onAgain }: { app: string; client: SsoClient; onClose: () => void; onAgain: () => void }) {
  const [first, setFirst] = useState<SetupReport | null>(null);
  const [now, setNow] = useState<SetupReport | null>(null);
  const [problem, setProblem] = useState("");
  const [late, setLate] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const since = useRef("");

  const look = useCallback(async () => {
    try {
      const from = since.current;
      const r = await readSetupCheck(app, client.client_id, from ? { since: from } : {});
      if (r.state !== "ok") return setProblem(sayFailed(r, "The test"));
      setProblem("");
      if (!from) {
        if (since.current) return; // two first reads at once: this one carries an attempt from before the test
        // An attempt from before this moment is not this test's.
        since.current = r.data.checked_at;
        setFirst(r.data);
        // Whether the address answers can take seconds to find out, so it is asked apart and never holds up the test.
        void readSetupCheck(app, client.client_id, { probe: true }).then((p) => p.state === "ok" && setFirst(p.data), () => undefined);
      } else setNow(r.data);
    } catch (e) {
      if (!isAbort(e)) throw e;
    }
  }, [app, client.client_id]);

  const result = verdict(now);
  const blocked = first ? deploymentFaults(first.items) : [];
  const pending = client.state === "pending";
  // Silence from the app's server may still end in a call: keep looking.
  const silent = stepOf(now, "token")?.fault === "app_silent";
  const over = late || (result === "failed" && !silent) || (result === "passed" && !!stepOf(now, "userinfo")) || blocked.length > 0 || pending;
  useEffect(() => {
    if (over) return;
    let live = true;
    let timer = 0;
    const turn = async () => {
      await look();
      if (live) timer = window.setTimeout(() => void turn(), LOOK_EVERY_MS);
    };
    void turn();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [look, over]);
  useEffect(() => {
    const t = window.setTimeout(() => setLate(true), TEST_FOR_MS);
    const q = window.setTimeout(() => setQuiet(true), QUIET_MS);
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(q);
    };
  }, []);

  const stop = blocked[0];
  return (
    <Dialog onClose={onClose} labelledBy="test-sign-in" width={560} scroll>
      <DialogHead id="test-sign-in" title="Test sign-in" sub="Sign in to the app in a new tab. Each step shows here when the app really does it." />
      <div style={{ padding: "14px 22px 0", display: "grid", gap: 14 }}>
        {problem && <Failed>{problem}</Failed>}
        {pending && <Callout>This connection waits for a second Saros administrator. Test it after the approval.</Callout>}
        {stop && (
          <Callout>
            {stop.sentence} {fixedBy(stop.who_fixes)}
          </Callout>
        )}
        {!pending && !stop && !first && !problem && (
          <div role="status" aria-label="Getting the test ready" style={{ display: "grid", gap: 14 }}>
            {[0, 1, 2, 3].map((i) => (
              <Bone key={i} size={13} lineHeight={1.5} width={`${70 - i * 8}%`} delay={i} />
            ))}
          </div>
        )}
        {!pending && !stop && first && (
          <>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
              {client.home_url ? <OpenApp href={client.home_url} /> : <p style={BODY}>Open the app in a new tab and sign in there. If you are already signed in to it, sign out of it first.</p>}
            </div>
            <ol aria-label="Steps of the sign-in" aria-live="polite" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {TEST_STEPS.map((t) => {
                const s = stepOf(now, t.step);
                const missed = !s && result !== "waiting";
                return (
                  <li key={t.step} data-step={t.step} data-state={s ? (s.ok ? "ok" : "fault") : "waiting"} style={{ display: "grid", gridTemplateColumns: "auto minmax(0,1fr)", gap: 12, padding: "11px 0", borderTop: "1px solid var(--ar-raised)" }}>
                    <Dot tone={s ? (s.ok ? "ok" : "err") : "idle"} size={7} hollow={!s} style={{ marginTop: 6 }} />
                    <div style={{ minWidth: 0 }}>
                      <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 500 }}>
                        {t.name}
                        {s && <Chip tone={s.ok ? "ok" : "err"}>{s.ok ? "done" : "failed"}</Chip>}
                      </span>
                      <p style={{ ...NOTE, marginTop: 3 }}>{s ? (s.ok ? t.done : `${SENTENCE_CASE(s.sentence)} ${fixedBy(s.who_fixes)}`) : missed && !t.optional ? "Not reached." : t.waiting}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
            {quiet && first && !now?.attempt && <Callout>{quietText(first.items)}</Callout>}
            <p role="status" style={{ ...BODY, fontWeight: 500, color: result === "failed" ? "var(--ar-err)" : result === "passed" ? "var(--ar-ok)" : "var(--ar-text2)" }}>
              {result === "passed" ? "The sign-in works." : result === "failed" ? "The sign-in failed at the step marked above." : late ? "No finished sign-in was seen in 5 minutes. Start the test again when you are ready." : "Waiting for your sign-in."}
            </p>
          </>
        )}
      </div>
      <DialogFoot>
        {(late || result !== "waiting") && !stop && !pending && <Button onClick={onAgain}>Test again</Button>}
        <Button onClick={onClose}>Close</Button>
      </DialogFoot>
    </Dialog>
  );
}

function OpenApp({ href }: { href: string }) {
  return (
    <>
      <ButtonLink href={href} h={34} onClick={(e) => (e.preventDefault(), window.open(href, "_blank", "noopener"))}>
        Open the app
      </ButtonLink>
      <p style={{ ...NOTE, flex: "1 1 200px" }}>It opens in a new tab. If you are already signed in to it, sign out of it first.</p>
    </>
  );
}

/** The test on its own, as a button for any screen that knows the app. */
export function TestSignIn({ app, clientId }: { app: string; clientId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <WithConnection app={app} clientId={clientId} title="Test sign-in">
      {(c) => (
        <>
          <Button h={32} onClick={() => setOpen(true)}>
            Test sign-in
          </Button>
          {open && <TestSignInDialog app={app} client={c} onClose={() => setOpen(false)} />}
        </>
      )}
    </WithConnection>
  );
}
