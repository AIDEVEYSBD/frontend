"use client";

import { useEffect, useLayoutEffect, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { request } from "@/lib/api/shell";
import { forgetPerson } from "@/lib/tab-memory";
import { tellOtherTabs } from "@/lib/use-session";
import { Eclipse } from "@/components/eclipse";
import { BrandLockup } from "@/components/kit/BrandLockup";
import { KeyValue } from "@/components/kit/meta";
import { Button, ButtonLink, Card, Icon, MONO, StepLine, type IconName } from "@/components/kit/primitives";
import { signInCopy, noAccessCopy, QUOTE_THIS, SAROS_IS, SIGNING_IN, TRYING_AGAIN, type DoorCopy, type DoorTone } from "@/lib/sign-in-copy";
import { nextPage, refTime, signInDoor, whereNow, type SignInRef, type SignInState } from "@/lib/sign-in";

/**
 * The console's front door: the sign-in page in each of its states, the refusal page (/no-access) and what is shown in
 * place of a page when the service cannot say who is asking. Built from the design system alone (components/kit and --ar-*
 * tokens), so it is right in light and dark: the brand, one card saying what happened and what to do, one primary action.
 *
 * The action is a plain link, so it works before (and without) the page's script. Sign-in never starts by itself: a refused
 * or failed sign-in always ends on a page that waits for the person, in either sign-in mode, and cannot go round in a circle.
 */

/**
 * The frame every state shares, so nothing moves between them. From 1024px: the console's dark side on the left with the
 * names, the one line saying what Saros does and a quiet eclipse, and the card in the middle of the right side. What is
 * centred there is a box of one fixed height, with the card at its top: the card is as tall as its words and its top edge is
 * at the same place in every state. Below that width (and when zoomed in): one column, the names above the card and the line under it.
 *
 * The panel is dark in both themes, so what stands on it takes the dark theme's tokens (`data-theme` on the inner box; the
 * side's own colour is read outside it, from the page's theme, as the console's sidebar has it).
 */
export function FrontDoor({ children }: { children: ReactNode }) {
  return (
    <div data-front-door="" className="flex min-h-dvh" style={{ background: "var(--ar-page)", color: "var(--ar-text)" }}>
      <div className="hidden w-2/5 max-w-[720px] shrink-0 lg:flex" style={{ position: "relative", background: "var(--t-side)", borderRight: "1px solid var(--t-side-line)" }}>
        <div data-theme="dark" data-front-panel="" className="flex w-full min-w-0 flex-col justify-between" style={{ gap: 24, padding: 40, color: "var(--ar-text)" }}>
          <Eclipse />
          <div style={{ position: "relative" }}><BrandLockup /></div>
          <p style={{ position: "relative", maxWidth: 420, margin: 0, fontSize: 26, fontWeight: 600, letterSpacing: "-.02em", lineHeight: 1.25, textWrap: "balance", overflowWrap: "anywhere" }}>{SAROS_IS}</p>
        </div>
      </div>
      <main className="flex min-w-0 grow justify-center px-4 pt-[clamp(24px,28vh,280px)] pb-6 lg:items-center lg:p-6">
        <div className="flex w-full max-w-[400px] min-w-0 flex-col [--door-pad:24px_22px] lg:h-[290px] lg:max-w-[480px] lg:[--door-pad:36px]" style={{ gap: 20 }}>
          <div className="lg:hidden"><BrandLockup /></div>
          {children}
          <p className="lg:hidden" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-text3)" }}>{SAROS_IS}</p>
        </div>
      </main>
    </div>
  );
}

const TONE: Record<DoorTone, string> = { neutral: "var(--ar-text2)", ok: "var(--ar-ok)", warn: "var(--ar-warn)", err: "var(--ar-err)" };

/** The card itself: what happened, what to do, anything to quote, and the action (`children`). It knows nothing of the frame. */
export function DoorCard({ copy, reference, children }: { copy: DoorCopy; reference?: SignInRef | null; children: ReactNode }) {
  return (
    <Card as="section" style={{ padding: "var(--door-pad)", display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
        {copy.icon && <span className={copy.wide ? "hidden lg:block" : "block"} style={{ marginBottom: 6, lineHeight: 0 }}><Icon name={copy.icon as IconName} size={22} color={TONE[copy.tone]} style={{ verticalAlign: "top" }} /></span>}
        <h1 style={{ margin: 0, fontSize: 26, fontWeight: 600, letterSpacing: "-.02em", lineHeight: 1.2, textWrap: "balance", overflowWrap: "anywhere" }}>{copy.title}</h1>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--ar-text2)", textWrap: "pretty" }}>{reference ? QUOTE_THIS : copy.line}</p>
      </div>
      {reference && <KeyValue layout="rows" items={[{ label: "Reference", value: <span style={{ fontFamily: MONO, color: "var(--ar-text)" }}>{reference.reference}</span> }, { label: "Time", value: <LocalTime at={reference.at} /> }]} />}
      {children}
    </Card>
  );
}

const never = () => () => {};

/** When it happened, in the reader's own time zone, named. The server does not know that zone: until the page's script runs, UTC. */
function LocalTime({ at }: { at: number }) {
  const zone = useSyncExternalStore(never, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => "UTC");
  return <time dateTime={new Date(at * 1000).toISOString()}>{refTime(at, zone)}</time>;
}

const WIDE = { width: "100%" } as const;

/** After this long the link takes a click again: the browser may have been stopped on its way to the sign-in. */
const PENDING_MS = 12_000;

/**
 * The page's one primary action. `go(hash)` is where it leads; the hash is read at the click, since only the browser has it
 * (a redirect keeps it on the address, and no server sees it). While the browser is on its way the button says so.
 */
function Action({ label, go, retry = false, quiet = false }: { label: string; go: (hash: string) => string; retry?: boolean; quiet?: boolean }) {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const again = () => setPending(false);
    const t = window.setTimeout(again, PENDING_MS);
    // Back from the sign-in: the page may return as it was left.
    window.addEventListener("pageshow", again);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pageshow", again);
    };
  }, [pending]);
  const onClick = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (pending) return e.preventDefault();
    const to = go(window.location.hash);
    setPending(true);
    // The page asked for is this very address: a link to it would only move to its hash, so it is loaded again.
    if (retry && to === whereNow(window.location)) {
      e.preventDefault();
      window.location.reload();
    } else (e.currentTarget as HTMLAnchorElement).href = to;
  };
  const said = retry ? TRYING_AGAIN : SIGNING_IN;
  return (
    <div data-sign-in-action={pending ? "pending" : "ready"}>
      <ButtonLink href={go("")} variant={quiet ? "secondary" : "primary"} h={36} style={WIDE} onClick={onClick}>
        {pending && <Icon name="spinner" size={14} spin />}
        {pending ? said.button : label}
      </ButtonLink>
      <span role="status" className="ar-sr">{pending ? said.line : ""}</span>
    </div>
  );
}

const withHash = (next: string, hash: string) => (hash && !next.includes("#") ? `${next}${hash}` : next);

/** The sign-in page. `next` is the page to go on to; `state` why the person is here, when not simply to come in. */
export function SignInScreen({ state = null, next, reference = null }: { state?: SignInState | null; next: string; reference?: SignInRef | null }) {
  const c = signInCopy(state);
  const to = nextPage(next);
  const retry = state === "check-failed";
  // Somebody has to sign in here: what this tab kept for whoever used it before is dropped. Not when only the check failed.
  useLayoutEffect(() => {
    if (!retry) forgetPerson();
  }, [retry]);
  return (
    <FrontDoor>
      <div data-sign-in-state={state ?? "sign-in"}>
        <DoorCard copy={c} reference={reference}>
          <Action label={c.action} retry={retry} go={(hash) => (retry ? withHash(to, hash) : signInDoor(withHash(to, hash), state === "denied"))} />
        </DoorCard>
      </div>
    </FrontDoor>
  );
}

/** Signed in, but not let in: the reasons the service's sign-in door sends to /no-access. */
export function NoAccess({ reason, next }: { reason: string; next?: string }) {
  const c = noAccessCopy(reason);
  useLayoutEffect(forgetPerson, []);
  return (
    <FrontDoor>
      <div data-no-access-reason={reason}>
        <DoorCard copy={c}>
          {/* Access ended: signing in again as the same person changes nothing, so the way on is out. */}
          {reason === "disabled" ? <SignOut /> : <Action label={c.action} quiet={c.quiet} go={(hash) => signInDoor(withHash(nextPage(next), hash))} />}
        </DoorCard>
      </div>
    </FrontDoor>
  );
}

function SignOut() {
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const out = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const r = await request("/api/auth/logout", { method: "POST" });
      if (!r.ok) throw new Error(String(r.status));
      tellOtherTabs("signed-out");
      forgetPerson();
      window.location.assign(((await r.json()) as { redirect?: string }).redirect || "/");
    } catch {
      setBusy(false);
      setFailed(true);
    }
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <Button variant="primary" style={WIDE} disabled={busy} onClick={() => void out()}>{busy ? "Signing out" : "Sign out"}</Button>
      {failed && <span role="alert" style={{ fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-err)" }}>You are still signed in: Saros did not answer. Try again.</span>}
    </div>
  );
}

/** While the browser reads who is there and nobody is confirmed yet: the brand and what is happening, nothing of the console. */
export function Opening() {
  return (
    <main role="status" data-opening="" style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: "24px 16px", background: "var(--ar-page)" }}>
      <div className="af-fade-late" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <BrandLockup />
        <StepLine state="next">Opening Saros</StepLine>
      </div>
    </main>
  );
}
