"use client";

import { useEffect, useState } from "react";
import { TextField } from "../kit/primitives";
import { PickOne } from "../pick/pick";
import type { PickOption } from "../pick/logic";
import { Part, Summary } from "../pick/wizard";
import { readUsers } from "@/lib/api/access-ui";
import type { Draft } from "../onboarding/logic";

/**
 * The AI paths' first step in the modal: the name, and the owner picked from the people Saros knows (typed only where the
 * list cannot be read). Team, placement, scopes and workers keep their defaults, shown as one line with Change.
 */
export function QuickIdentity({ draft, set, onMore, readOnly }: { draft: Draft; set: (p: Partial<Draft>) => void; onMore: () => void; readOnly: boolean }) {
  const [people, setPeople] = useState<PickOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void readUsers().then((r) => {
      if (!live) return;
      if (r.state === "ok") setPeople(r.data.filter((u) => u.email).map((u) => ({ key: u.email as string, title: u.name || (u.email as string), sub: u.email ?? undefined, also: u.email ?? undefined })));
      else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, []);
  const rest = [draft.team ? `Team ${draft.team}` : "No team", draft.scopes.trim() ? `scopes ${draft.scopes.trim()}` : "seen by access that applies everywhere", draft.riskTier === "unset" ? "risk tier not set" : `${draft.riskTier} risk`].join(" · ");
  return (
    <>
      <Part label="Name">
        <TextField value={draft.name} onChange={(e) => set({ name: e.target.value })} h={34} aria-label="Name" disabled={readOnly} autoFocus />
      </Part>
      <Part label="Owner" hint="The person who answers for it.">
        {failed || readOnly ? (
          <TextField value={draft.owner} onChange={(e) => set({ owner: e.target.value })} h={34} aria-label="Owner" disabled={readOnly} />
        ) : (
          <PickOne label="Owner" options={people} value={draft.owner} onChange={(k) => set({ owner: k })} moreTitle="Choose the owner" />
        )}
      </Part>
      <Summary label="Team, placement and scopes" value={rest} onChange={onMore} />
    </>
  );
}
