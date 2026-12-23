"use client";

import { useEffect, useMemo, useState } from "react";
import { readApps, readGrants, type App, type Grant } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { useTwoPeople } from "@/lib/use-two-people";
import { approvers, SAROS_APP, type Approvers } from "./people-logic";

/**
 * Who may approve an access change now, read live (Saros's roles that change access, and their holders), the signed-in
 * person left out and so is `forUser`, the person the access is for. Null while it is read, or when it cannot be: the sent line then says "a second admin" without names.
 * `self` where one person decides (second-person approval is off) and the signed-in person is a platform admin asking for somebody else, as
 * the service rules it (controls.py `one_person`; nobody approves their own access either way).
 */
export function useApprovers(forUser: string | null = null, takes: "platform_admin" | "any" = "platform_admin"): Approvers {
  const { session } = useSession();
  const [got, setGot] = useState<{ apps: App[]; grants: Grant[] } | null>(null);
  const me = session?.userId ?? null;
  const alone = useTwoPeople(takes === "any" ? "loosen" : "platform_admin") === false && Boolean(session?.roles.includes("platform_admin")) && !(forUser && forUser === me);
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
  return useMemo(() => (alone ? "self" : got ? approvers(got.apps, got.grants, { userId: me, email }, forUser, takes) : null), [alone, got, me, email, forUser, takes]);
}
