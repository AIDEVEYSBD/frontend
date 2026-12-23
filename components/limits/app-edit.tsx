"use client";

import { useState } from "react";
import { appsOf, policyField, type AppLimit, type AppLimits, type Apps } from "@/lib/limits-page";
import { limitsOf } from "@/lib/api/security-ui";
import { getJson } from "@/lib/api/shell";
import { readSessionLimits, sentenceOf, type SessionLimits } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { LimitsDialog } from "../access/manage/sessions-view";
import { RestartDialog } from "../apps/daily-limit";
import { Button } from "../kit/primitives";
import { useToast } from "../kit/Toast";
import { DepthDialog, depthOf } from "../run-depth";
import { LimitEditModal } from "../security/limits";
import { useResource } from "../shell/resource";
import { spendingOf, spendingPath } from "@/lib/spending";
import { AppPolicyDialog, OpenFirst, type Ended } from "./edit";

/**
 * Changing one app's own limit, from the Limits page and from the app's own page alike: always where it is kept (its
 * policy, its limits row, its sign-in times, its run depth). Nothing is stored here.
 */

export const appsPath = (app: string) => `/api/limits/apps${app ? `?app=${encodeURIComponent(app)}` : ""}`;

/** One app's limits as they stand; null while they are not read or could not be. `version`: another value reads them again. */
export function useAppLimits(id: string): { app: AppLimits | null; reload: () => void } {
  const r = useResource<Apps>(appsPath(id), appsOf);
  return { app: r.data?.unreadable ? null : (r.data?.apps.find((a) => a.id === id) ?? null), reload: r.reload };
}

/** Whether this person may change this limit of this app, where it is kept. A sign-in time asks for access admin rights. */
export function mayChange(a: AppLimits, l: AppLimit, mayIam: boolean): boolean {
  if (l.setIn === "session") return mayIam && Boolean(a.signin);
  if (!a.mayEdit) return false;
  return l.setIn === "run_limits" ? Boolean(l.limitId) : l.setIn === "depth" || Boolean(policyField(a, l));
}

/** What a finished dialog says, the same for every limit. */
export const endedWords = (ended: Ended): string => (ended === "waiting" ? "Sent for approval. Nothing has changed yet." : "Saved.");

/** "Edit" beside one limit on an app's own page, for whoever may change it; nothing for anybody else, or while it is not read. */
export function EditAppLimit({ app, limitKey, onDone }: { app: AppLimits | null; limitKey: string; onDone: () => void }) {
  const { can } = useSession();
  const { show } = useToast();
  const [open, setOpen] = useState(false);
  // A daily limit kept under Run limits is that row, not a second one in the policy.
  const limit = app?.limits.find((l) => l.key === limitKey) ?? (limitKey === "usd_per_day" ? app?.limits.find((l) => l.metric === "cost_usd" && l.setIn === "run_limits") : undefined);
  if (!app || !limit || !mayChange(app, limit, can("iam"))) return null;
  return (
    <>
      <Button variant="secondary" h={26} aria-label={`Edit ${limit.name.split(",")[0]}`} onClick={() => setOpen(true)}>
        Edit
      </Button>
      {open && (
        <AppLimitEdit
          app={app}
          limit={limit}
          onClose={() => setOpen(false)}
          onDone={(ended) => {
            setOpen(false);
            if (ended) show(endedWords(ended));
            onDone();
          }}
        />
      )}
    </>
  );
}

/** "Start counting again": the figures are read first, so the dialog says what is used now. */
export function RestartCount({ app, onClose, onDone }: { app: AppLimits; onClose: () => void; onDone: () => void }) {
  return (
    <OpenFirst
      title={`Start counting again for ${app.name}?`}
      onClose={onClose}
      read={async () => {
        const s = spendingOf(await getJson<unknown>(spendingPath(app.id)));
        if (!s.may_restart) throw new Error("You can't start this app's count again. A platform admin can.");
        return s;
      }}
    >
      {(s) => <RestartDialog id={app.id} name={app.name} s={s} onClose={onClose} onAgain={() => {}} onDone={onDone} />}
    </OpenFirst>
  );
}

/** The dialog that already changes this limit where it is kept, opened on it. `onDone("")`: that dialog said how it ended itself. */
export function AppLimitEdit({ app, limit, onClose, onDone }: { app: AppLimits; limit: AppLimit; onClose: () => void; onDone: (ended: Ended | "") => void }) {
  const { show } = useToast();
  if (limit.setIn === "run_limits")
    return (
      <OpenFirst
        title={limit.name}
        onClose={onClose}
        read={async () => {
          const found = limitsOf(await getJson<unknown>("/api/limits"))?.items.find((l) => l.id === limit.limitId);
          if (!found) throw new Error("This limit is not among the ones you can see.");
          return found;
        }}
      >
        {(row) => <LimitEditModal limit={row} onClose={onClose} onSaved={() => onDone("")} />}
      </OpenFirst>
    );
  if (limit.setIn === "depth")
    return (
      <OpenFirst title={limit.name} onClose={onClose} read={async () => depthOf(await getJson<unknown>(`/api/runs/depth?workload=${encodeURIComponent(app.id)}`))}>
        {(d) => <DepthDialog d={d} onClose={onClose} onDone={() => onDone("saved")} />}
      </OpenFirst>
    );
  if (limit.setIn === "session")
    return (
      <OpenFirst
        title={limit.name}
        onClose={onClose}
        read={async (): Promise<SessionLimits> => {
          const r = await readSessionLimits();
          if (r.state !== "ok") throw new Error(sentenceOf(r));
          return r.data;
        }}
      >
        {(s) => {
          const own = s.apps.find((x) => x.app === app.signin);
          return (
            <LimitsDialog
              edit={{ app: app.signin, label: app.name, now: own ?? s.overall, set: Boolean(own) }}
              s={s}
              apps={null}
              onClose={onClose}
              onDone={(text) => {
                show(text);
                onDone("");
              }}
            />
          );
        }}
      </OpenFirst>
    );
  return <AppPolicyDialog app={app} limit={limit} reload={async () => appsOf(await getJson<unknown>(appsPath(app.id))).apps[0] ?? null} onClose={onClose} onDone={onDone} />;
}
