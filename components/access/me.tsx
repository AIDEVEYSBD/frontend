"use client";

import { useState } from "react";
import { Mono, Tag } from "../ui";
import { readMyAccess } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { roleLabel } from "@/lib/permissions";
import { AccessPage, Answered, GrantTable, useRead } from "./parts";

/**
 * My access: what the signed-in person may do. First what the service decided on this sign-in (the session's roles
 * and permissions), then, from the authorization service, the grants behind it and each app's actions with where
 * they are held. Needs only a sign-in.
 */
export function MyAccessView() {
  const [now] = useState(() => Date.now());
  const { session, loaded, failure } = useSession();
  const { read } = useRead(() => readMyAccess());
  return (
    <AccessPage title="My access" line="What you may do here, and the grants that give it.">
      <section className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-4 elev-1">
        <span className="text-[11px] font-medium text-faint">This sign-in</span>
        {!loaded ? (
          <span className="text-[12px] text-faint">Reading…</span>
        ) : failure ? (
          <span className="text-[12px] text-err">
            The session could not be read: {failure.status ? `${failure.status} ` : ""}
            {failure.reason}
          </span>
        ) : session ? (
          <div className="flex flex-col gap-2">
            <span className="text-[13px] text-fg">
              {session.name} <span className="text-dim">{session.email}</span>
            </span>
            <span className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-dim">
              Roles:
              {session.appRoles.length ? session.appRoles.map((r) => <Tag key={r}>{roleLabel(r)}</Tag>) : <span className="text-faint">none</span>}
            </span>
            <span className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-dim">
              Permissions:
              {session.permissions.length ? (
                session.permissions.map((p) => (
                  <Mono key={p} className="rounded-sm border border-line bg-raise px-1.5 py-0.5 text-[11px]">
                    {p}
                  </Mono>
                ))
              ) : (
                <span className="text-faint">none</span>
              )}
            </span>
            {session.accessExpiresAt && <span className="text-[11.5px] text-warn">Your access ends {new Date(session.accessExpiresAt).toLocaleDateString("en-GB")}.</span>}
          </div>
        ) : (
          <span className="text-[12px] text-faint">Not signed in.</span>
        )}
      </section>
      <Answered read={read} what="Your grants could not be read">
        {(me) => (
          <div className="flex flex-col gap-4">
            <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
              <span className="border-b border-line bg-raise/40 px-4 py-1.5 text-[11px] font-medium text-faint">Your grants</span>
              {me.grants === null ? <p className="px-4 py-3 text-[12px] text-faint">The answer does not list your grants.</p> : <GrantTable grants={me.grants} now={now} showPrincipal={false} empty="You hold no grant." />}
            </section>
            <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
              <span className="border-b border-line bg-raise/40 px-4 py-1.5 text-[11px] font-medium text-faint">What you may do, per app</span>
              {me.apps === null ? (
                <p className="px-4 py-3 text-[12px] text-faint">The answer does not list your actions.</p>
              ) : !me.apps.length ? (
                <p className="px-4 py-3 text-[12px] text-dim">No action in any app.</p>
              ) : (
                me.apps.map((a) => (
                  <div key={a.app} className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-line px-4 py-2 last:border-0">
                    <span className="w-[140px] shrink-0 pt-0.5 text-[12.5px] text-fg">{a.app}</span>
                    <span className="flex min-w-0 grow flex-wrap gap-1.5">
                      {a.actions.map((x) => (
                        <span key={x.action} className="inline-flex items-center gap-1 rounded-sm border border-line bg-raise px-1.5 py-0.5 text-[11px]">
                          <Mono className="text-fg">{x.action}</Mono>
                          <span className="text-faint">{x.where.includes("global") ? "global" : x.where.join(", ")}</span>
                        </span>
                      ))}
                    </span>
                  </div>
                ))
              )}
            </section>
            {me.groups && me.groups.length > 0 && (
              <section className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface px-4 py-2 text-[11.5px] text-dim elev-1">
                Entra groups on this sign-in:
                {me.groups.map((g) => (
                  <Mono key={g} className="text-[11px]">
                    {g}
                  </Mono>
                ))}
              </section>
            )}
          </div>
        )}
      </Answered>
    </AccessPage>
  );
}
