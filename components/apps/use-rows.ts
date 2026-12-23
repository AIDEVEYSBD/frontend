"use client";

import { useEffect, useState } from "react";
import { getJson, isAbort } from "@/lib/api/http";
import { REGISTER_PATH, registerOf, type RegisterRow } from "@/lib/api/onboarding";
import { readRegister, type Application } from "@/lib/api/l4";
import { listAttached } from "@/lib/api/l2";
import { readApps, type App } from "@/lib/api/access-ui";
import { holds, loadSession } from "@/lib/use-session";
import { getFleet, type PauseInfo } from "@/lib/api/l5";
import type { Acceptance } from "@/lib/api/pending";
import type { AttachedAgent } from "@/lib/attached";
import { readRequests } from "@/lib/api/add-requests";
import { joinEntries, joinRows, type AppRow, type Half } from "./rows";
import type { Unread } from "./list-figures";

export interface AppRows {
  rows: AppRow[] | null;
  /** Why the workload register, the one list that must be read, could not be. */
  error: string;
  /** What else could not be read, one line each. */
  partial: string[];
  /** What the applications register records and nothing carries out (`not_built`); null when it was not read. */
  notBuilt: Record<string, string> | null;
  /** The agents paused or draining (GET /api/fleet), by agent id; null when the fleet could not be read. */
  held: Record<string, PauseInfo> | null;
  /** Why the fleet could not be read; "" when it was. */
  heldError: string;
  /** Which policy registers were not read: their rows may be missing altogether, so a total over them is not known. */
  unread: Unread;
  reload: () => void;
}

const msg = (e: unknown) => (e as Error)?.message || String(e);

/**
 * Every register Apps and agents joins, read together and again on `reload`. The workload register is the one the page
 * needs; any other that fails leaves its half "not read" on each row, and a line says so.
 */
export function useAppRows(): AppRows {
  const [tick, setTick] = useState(0);
  const [got, setGot] = useState<Omit<AppRows, "reload">>({ rows: null, error: "", partial: [], notBuilt: null, held: null, heldError: "", unread: { apps: false, attached: false } });
  useEffect(() => {
    let live = true;
    const settle = <T,>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
    void Promise.all([
      settle(getJson<{ workloads?: unknown; scoped?: boolean }>(REGISTER_PATH)),
      settle(readRegister()),
      settle(listAttached()),
      settle(loadSession().then((s) => (holds(s, "identity") || s?.scopedPermissions?.identity?.length ? readApps() : null))),
      settle(getJson<{ use_cases?: Acceptance[] }>("/api/acceptance")),
      settle(getFleet()),
      settle(readRequests()),
    ]).then(([r, a, t, z, acc, f, q]) => {
      if (!live) return;
      if (!r.ok && isAbort(r.e)) return;
      if ([a, t, f].some((x) => !x.ok && isAbort(x.e))) return;
      const partial: string[] = [];
      const reg: Half<RegisterRow> = r.ok ? { rows: registerOf(r.v), scoped: r.v?.scoped === true } : { rows: null };
      const apps: Half<Application> = a.ok ? { rows: a.v.rows } : { rows: null };
      if (!a.ok) partial.push(`The chatbots' policies could not be read: ${msg(a.e)}`);
      const attached: Half<AttachedAgent> = t.ok ? { rows: (t.v.agents ?? []) as AttachedAgent[] } : { rows: null };
      if (!t.ok) partial.push(`The agents' policies could not be read: ${msg(t.e)}`);
      // The access service's apps need the identity permission. Without it they are not asked for (each refusal goes on the audit trail
      // and raises an alert), and the sign-in apps are not listed; not an error to show.
      const authz: Half<App> = z.ok && z.v?.state === "ok" ? { rows: z.v.data, scoped: true } : { rows: null };
      if (!f.ok) partial.push(`Which agents are paused could not be read: ${msg(f.e)}`);
      const acceptance = acc.ok && Array.isArray(acc.v?.use_cases) ? acc.v.use_cases : null;
      // Requests that could not be read leave a waiting agent beside its use case; the page says so itself.
      const waiting = q.ok ? q.v.filter((x) => x.state === "waiting" && x.listed && x.connect_ref).map((x) => ({ entry: x.listed!.id, agent: x.connect_ref })) : [];
      // Without the register the other parts are still listed: each row then says its registration was not read.
      setGot({ rows: joinEntries(joinRows(reg, apps, attached, authz, acceptance), waiting), error: r.ok ? "" : msg(r.e), partial, notBuilt: a.ok ? a.v.notBuilt : null, held: f.ok ? f.v.paused : null, heldError: f.ok ? "" : msg(f.e), unread: { apps: !a.ok, attached: !t.ok } });
    });
    return () => {
      live = false;
    };
  }, [tick]);
  return { ...got, reload: () => setTick((x) => x + 1) };
}
