"use client";

import { useEffect, useState } from "react";
import { readApps, readGrants } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { approvers, SAROS_APP } from "./people-logic";

/**
 * Who may approve an access change now, read live (Saros's roles that change access, and their holders), the signed-in
 * person left out. Null while it is read, or when it cannot be: the sent line then says "a second admin" without names.
 */
export function useApprovers(): string[] | null {
  const { session } = useSession();
  const [got, setGot] = useState<string[] | null>(null);
  const me = session?.userId ?? null;
  const email = session?.email ?? null;
  useEffect(() => {
    let live = true;
    void Promise.all([readApps(), readGrants({ app: SAROS_APP })]).then(
      ([a, g]) => {
        if (!live) return;
        setGot(a.state === "ok" && g.state === "ok" ? approvers(a.data, g.data, { userId: me, email }) : null);
      },
      () => live && setGot(null),
    );
    return () => {
      live = false;
    };
  }, [me, email]);
  return got;
}
