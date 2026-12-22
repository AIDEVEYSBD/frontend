"use client";

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { BrandLockup } from "./brand";
import { request } from "@/lib/api/shell";
import { signInCopy, noAccessReason, SAROS_IS, SIGNING_IN } from "@/lib/sign-in-copy";
import { nextPage, signInDoor, whereNow, type SignInState } from "@/lib/sign-in";

/**
 * The console's front door: the sign-in page in each of its states, the refusal page (/no-access) and what is shown in
 * place of a page when the service cannot say who is asking. One frame: the console's dark side with the brand, and one
 * thing to do on the light side.
 *
 * The action is a plain link, so it works before (and without) the page's script. Sign-in never starts by itself: a refused
 * or failed sign-in always ends on a page that waits for the person, in either sign-in mode, and cannot go round in a circle.
 */

function Door({ children }: { children: ReactNode }) {
  return (
    <div data-front-door="" className="flex min-h-dvh flex-col bg-surface lg:flex-row">
      <div className="flex shrink-0 flex-col justify-between gap-10 bg-[var(--t-side)] px-6 py-7 text-white sm:px-10 lg:w-[42%] lg:max-w-[620px] lg:px-14 lg:py-12">
        <BrandLockup onDark height={24} />
        <div className="flex flex-col gap-5 lg:gap-7 lg:pb-2">
          <span aria-hidden className="block h-[3px] w-10 bg-brand" />
          <p className="m-0 text-[26px] leading-[1.14] font-semibold tracking-[-0.025em] lg:text-[44px] lg:leading-[1.08] lg:tracking-[-0.035em]">
            {SAROS_IS.map((piece) => <span key={piece} className="block">{piece} </span>)}
          </p>
        </div>
      </div>
      <main className="flex grow flex-col px-6 pt-12 pb-10 sm:px-10 lg:items-center lg:justify-center lg:py-12">
        <div className="flex w-full max-w-[380px] flex-col">{children}</div>
      </main>
    </div>
  );
}

function Words({ title, line, code }: { title: string; line: string; code?: string | null }) {
  return (
    <>
      <h1 className="m-0 text-[28px] leading-[1.15] font-semibold tracking-[-0.025em] text-fg lg:text-[32px]">{title}</h1>
      <p className="mt-3 mb-0 text-[15px] leading-[1.55] text-dim">{line}</p>
      {code && (
        <p className="mt-4 mb-0 text-[13px] text-dim">
          Code <code className="ml-1 rounded-sm bg-raise px-1.5 py-0.5 text-[12.5px] text-fg">{code}</code>
        </p>
      )}
    </>
  );
}

const ACTION = { height: 44, width: "100%", fontSize: 15, textDecoration: "none" } as const;

/** After this long the link takes a click again: the browser may have been stopped on its way to the identity provider. */
const PENDING_MS = 12_000;

/**
 * The page's one action. `go(hash)` is where it leads; the hash is read at the click, since only the browser has it (a
 * redirect keeps it on the address, and no server sees it). While the browser is on its way the button says so.
 */
function Action({ label, go, retry = false, quiet = false }: { label: string; go: (hash: string) => string; retry?: boolean; /** Another button follows: the status is for screen readers only. */ quiet?: boolean }) {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const again = () => setPending(false);
    const t = window.setTimeout(again, PENDING_MS);
    // Back from the identity provider: the page may return as it was left.
    window.addEventListener("pageshow", again);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pageshow", again);
    };
  }, [pending]);
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (pending) return e.preventDefault();
    const to = go(window.location.hash);
    setPending(true);
    // The page asked for is this very address: a link to it would only move to its hash, so it is loaded again.
    if (retry && to === whereNow(window.location)) {
      e.preventDefault();
      window.location.reload();
    } else e.currentTarget.href = to;
  };
  return (
    <div className="mt-8">
      <a href={go("")} onClick={onClick} aria-disabled={pending || undefined} data-sign-in-action="" className="ar-btn" data-v="primary" style={ACTION}>
        {pending && <Spinner />}
        {pending ? (retry ? "Trying again" : SIGNING_IN.button) : label}
      </a>
      <p role="status" className={quiet ? "sr-only" : "mt-3 mb-0 min-h-[20px] text-[13px] leading-[20px] text-dim"}>
        {pending ? (retry ? "Trying again." : SIGNING_IN.line) : ""}
      </p>
    </div>
  );
}

function Spinner() {
  return (
    <svg className="ar-spin" viewBox="0 0 16 16" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      <path d="M8 2a6 6 0 1 1-6 6" />
    </svg>
  );
}

const withHash = (next: string, hash: string) => (hash && !next.includes("#") ? `${next}${hash}` : next);

/** The sign-in page. `next` is the page to go on to; `state` why the person is here, when not simply to come in. */
export function SignInScreen({ state = null, next, code = null }: { state?: SignInState | null; next: string; code?: string | null }) {
  const c = signInCopy(state);
  const to = nextPage(next);
  const retry = state === "check-failed";
  return (
    <Door>
      <div data-sign-in-state={state ?? "sign-in"}>
        <Words title={c.title} line={c.line} code={code} />
        <Action label={c.action} retry={retry} go={(hash) => (retry ? withHash(to, hash) : signInDoor(withHash(to, hash), state === "denied"))} />
      </div>
    </Door>
  );
}

/** Signed in, but not let in: the reasons the service's sign-in door sends to /no-access. */
export function NoAccess({ reason, next }: { reason: string; next?: string }) {
  const c = noAccessReason(reason);
  return (
    <Door>
      <div data-no-access-reason={reason}>
        <Words title={c.title} line={c.line} />
        <Action label="Sign in again" quiet={reason === "disabled"} go={(hash) => signInDoor(withHash(nextPage(next), hash))} />
        {reason === "disabled" && <SignOut />}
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
    <div className="mt-3">
      <button type="button" className="ar-btn" data-v="secondary" style={ACTION} disabled={busy} onClick={() => void out()}>
        {busy ? "Signing out" : "Sign out"}
      </button>
      <p role="alert" className="mt-3 mb-0 min-h-[20px] text-[13px] text-err">{failed ? "You are still signed in: the service did not answer. Try again." : ""}</p>
    </div>
  );
}
