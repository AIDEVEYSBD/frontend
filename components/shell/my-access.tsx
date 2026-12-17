"use client";

import { useEffect, useState } from "react";
import { DrillModal } from "../drill";
import { Chip } from "../kit/primitives";
import { readMyAccess, sentenceOf, type MyAccess } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { day } from "../access/logic";
import { appliesTo } from "../access/people-logic";
import { roleWords } from "./no-access-copy";

/** My access, from the user menu: who you are signed in as and the access you hold, where, until when. */
export function MyAccessModal({ onClose }: { onClose: () => void }) {
  const { session } = useSession();
  const [read, setRead] = useState<{ me: MyAccess | null; error: string }>({ me: null, error: "" });
  useEffect(() => {
    let live = true;
    void readMyAccess().then((r) => live && setRead(r.state === "ok" ? { me: r.data, error: "" } : { me: null, error: sentenceOf(r) }));
    return () => {
      live = false;
    };
  }, []);
  const grants = read.me?.grants ?? [];
  return (
    <DrillModal title="My access" subtitle={session ? `${session.name}${session.email && session.email !== session.name ? ` (${session.email})` : ""}` : undefined} size="md" onClose={onClose}>
      <div className="flex flex-col gap-3 px-[22px] py-4">
        {session?.accessExpiresAt && <p className="m-0 text-[12.5px] text-warn">Your access ends {day(session.accessExpiresAt)}.</p>}
        {read.error && <p className="m-0 text-[12.5px] text-err">Your access could not be read: {read.error}</p>}
        {!read.me && !read.error && <p className="m-0 text-[12.5px] text-faint">Reading your access…</p>}
        {read.me && !grants.length && <p className="m-0 text-[12.5px] text-dim">You hold no access yet. Ask an administrator for a role.</p>}
        {grants.map((g) => (
          <div key={g.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-line px-3 py-2">
            <span className="flex min-w-0 grow flex-col">
              <span className="text-[13px] font-medium">
                {g.app === "saros" ? "Saros" : roleWords(g.app)}: {roleWords(g.role)}
              </span>
              <span className="text-[12px] text-dim">
                Applies to {appliesTo(g)} · {g.expiresAt ? `ends ${day(g.expiresAt)}` : "no end date"}
              </span>
            </span>
            {g.state === "pending" && <Chip tone="warn">Waiting for approval</Chip>}
          </div>
        ))}
      </div>
    </DrillModal>
  );
}
