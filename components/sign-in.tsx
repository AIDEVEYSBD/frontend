"use client";

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { request } from "@/lib/api/shell";
import { BrandLockup } from "@/components/kit/BrandLockup";
import { Button, ButtonLink, Card, Icon, StepLine, type IconName } from "@/components/kit/primitives";
import { signInCopy, noAccessCopy, SAROS_IS, SIGNING_IN, TRYING_AGAIN, type DoorCopy, type DoorTone } from "@/lib/sign-in-copy";
import { nextPage, signInDoor, whereNow, type SignInState } from "@/lib/sign-in";

/**
 * The console's front door: the sign-in page in each of its states, the refusal page (/no-access) and what is shown in
 * place of a page when the service cannot say who is asking. Built from the design system alone (components/kit and --ar-*
 * tokens), so it is right in light and dark: the brand, one card saying what happened and what to do, one primary action.
 *
 * The action is a plain link, so it works before (and without) the page's script. Sign-in never starts by itself: a refused
 * or failed sign-in always ends on a page that waits for the person, in either sign-in mode, and cannot go round in a circle.
 */

/** The page around the card: the kit's page ground, a 16px gutter on phones, and the brand above. */
function Door({ children }: { children: ReactNode }) {
  return (
    <main data-front-door="" style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: "24px 16px", background: "var(--ar-page)", color: "var(--ar-text)" }}>
      <div style={{ width: "min(400px,100%)", minWidth: 0, display: "flex", flexDirection: "column", gap: 20 }}>
        <BrandLockup />
        {children}
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-text3)" }}>{SAROS_IS}</p>
      </div>
    </main>
  );
}

const TONE: Record<DoorTone, string> = { neutral: "var(--ar-text2)", ok: "var(--ar-ok)", warn: "var(--ar-warn)", err: "var(--ar-err)" };

function Words({ copy, children }: { copy: DoorCopy; children: ReactNode }) {
  return (
    <Card as="section" style={{ padding: "24px 22px", display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
        {copy.icon && <Icon name={copy.icon as IconName} size={22} color={TONE[copy.tone]} style={{ marginBottom: 6 }} />}
        <h1 style={{ margin: 0, fontSize: 26, fontWeight: 600, letterSpacing: "-.02em", lineHeight: 1.2, textWrap: "balance", overflowWrap: "anywhere" }}>{copy.title}</h1>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--ar-text2)", textWrap: "pretty" }}>{copy.line}</p>
      </div>
      {children}
    </Card>
  );
}

const WIDE = { width: "100%" } as const;

/** After this long the link takes a click again: the browser may have been stopped on its way to the sign-in. */
const PENDING_MS = 12_000;

/**
 * The page's one primary action. `go(hash)` is where it leads; the hash is read at the click, since only the browser has it
 * (a redirect keeps it on the address, and no server sees it). While the browser is on its way the button says so.
 */
function Action({ label, go, retry = false }: { label: string; go: (hash: string) => string; retry?: boolean }) {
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
      <ButtonLink href={go("")} h={36} style={WIDE} onClick={onClick}>
        {pending && <Icon name="spinner" size={14} spin />}
        {pending ? said.button : label}
      </ButtonLink>
      <span role="status" className="ar-sr">{pending ? said.line : ""}</span>
    </div>
  );
}

const withHash = (next: string, hash: string) => (hash && !next.includes("#") ? `${next}${hash}` : next);

/** The sign-in page. `next` is the page to go on to; `state` why the person is here, when not simply to come in. */
export function SignInScreen({ state = null, next }: { state?: SignInState | null; next: string }) {
  const c = signInCopy(state);
  const to = nextPage(next);
  const retry = state === "check-failed";
  return (
    <Door>
      <div data-sign-in-state={state ?? "sign-in"}>
        <Words copy={c}>
          <Action label={c.action} retry={retry} go={(hash) => (retry ? withHash(to, hash) : signInDoor(withHash(to, hash), state === "denied"))} />
        </Words>
      </div>
    </Door>
  );
}

/** Signed in, but not let in: the reasons the service's sign-in door sends to /no-access. */
export function NoAccess({ reason, next }: { reason: string; next?: string }) {
  const c = noAccessCopy(reason);
  return (
    <Door>
      <div data-no-access-reason={reason}>
        <Words copy={c}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <Action label={c.action} go={(hash) => signInDoor(withHash(nextPage(next), hash))} />
            {reason === "disabled" && <SignOut />}
          </div>
        </Words>
      </div>
    </Door>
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
      window.location.assign(((await r.json()) as { redirect?: string }).redirect || "/");
    } catch {
      setBusy(false);
      setFailed(true);
    }
  };
  return (
    <>
      <Button variant="secondary" style={WIDE} disabled={busy} onClick={() => void out()}>{busy ? "Signing out" : "Sign out"}</Button>
      {failed && <span role="alert" style={{ fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-err)" }}>You are still signed in: Saros did not answer. Try again.</span>}
    </>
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
