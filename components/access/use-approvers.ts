"use client";

import { useEffect, useMemo, useState } from "react";
import { readApps, readGrants, type App, type Grant } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { approvers, SAROS_APP } from "./people-logic";

/**
 * Who may approve an access change now, read live (Saros's roles that change access, and their holders), the signed-in
 * person left out and so is `forUser`, the person the access is for. Null while it is read, or when it cannot be: the sent line then says "a second admin" without names.
 */
export function useApprovers(forUser: string | null = null): string[] | null {
  const { session } = useSession();
  const [got, setGot] = useState<{ apps: App[]; grants: Grant[] } | null>(null);
  const me = session?.userId ?? null;
  const email = session?.email ?? null;
  useEffect(() => {
    let live = true;
    void Promise.all([readApps(), readGrants({ app: SAROS_APP })]).then(
      ([a, g]) => {
        if (!live) return;
        setGot(a.state === "ok" && g.state === "ok" ? { apps: a.data, grants: g.data } : null);
      },
      () => live && setGot(null),
    );
    return () => {
      live = false;
    };
  }, []);
  return useMemo(() => (got ? approvers(got.apps, got.grants, { userId: me, email }, forUser) : null), [got, me, email, forUser]);
}
