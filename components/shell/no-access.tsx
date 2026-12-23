"use client";

import { useState } from "react";
import { BrandLockup } from "../kit/BrandLockup";
import { Button } from "../kit/primitives";
import { SWITCH_LINE, noAccessCopy, type AccessHelp } from "./no-access-copy";

/**
 * The screen a signed-in person with no role sees: who they are signed in as, how to sign out or switch account, what to
 * send an admin and who can give access (read live), the roles that exist, and that a second admin approves.
 */
export function NoAccessScreen({ name, email, help, canSignOut, signOut }: { name: string; email: string; help: AccessHelp | null | undefined; canSignOut: boolean; signOut: () => void }) {
  const c = noAccessCopy({ name, email }, help);
  const [copied, setCopied] = useState(false);
  return (
    <div className="mx-auto flex max-w-[640px] flex-col gap-5 px-6 py-14" data-no-access="">
      <BrandLockup />
      <h1 className="m-0 text-[22px] leading-tight font-semibold tracking-[-0.01em] text-fg">{c.title}</h1>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3">
        <span className="min-w-0 grow text-[13px] text-fg">
          Signed in as <strong className="font-semibold">{c.signedInAs}</strong>
        </span>
        {canSignOut && (
          <Button variant="secondary" h={32} onClick={signOut}>
            Sign out or switch account
          </Button>
        )}
        {!canSignOut && <span className="basis-full text-[12px] text-faint">{SWITCH_LINE}</span>}
      </div>
      <section className="flex flex-col gap-2">
        <h2 className="m-0 text-[15px] font-semibold">What to do</h2>
        <p className="m-0 text-[13px] leading-[1.6] text-dim">{c.ask}</p>
        <span className="flex flex-wrap items-center gap-2">
          <code className="rounded-md border border-line bg-raise px-2 py-1 text-[12.5px]">{c.send}</code>
          <Button
            variant="secondary"
            h={28}
            onClick={() => {
              void navigator.clipboard?.writeText(c.send).then(() => setCopied(true));
            }}
          >
            {copied ? "Copied" : "Copy your address"}
          </Button>
        </span>
        {c.second && <p className="m-0 text-[12.5px] leading-[1.6] text-faint">{c.second}</p>}
      </section>
      {c.roles && (
        <section className="flex flex-col gap-2">
          <h2 className="m-0 text-[15px] font-semibold">The roles you can ask for</h2>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {c.roles.map((r) => (
              <li key={r.name} className="rounded-lg border border-line bg-surface px-4 py-2.5">
                <span className="block text-[13px] font-medium text-fg">{r.name}</span>
                {r.may && <span className="block text-[12.5px] text-dim">May: {r.may}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
