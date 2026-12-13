"use client";
import { useCallback, useEffect, useState } from "react";
import { activityOf, readRegister, type Activity, type Application } from "@/lib/api/l4";

/** Read these applications' activity, a few addresses at a time. */
async function activities(ids: string[], onOne: (id: string, a: Activity) => void): Promise<void> {
  const queue = [...ids];
  const worker = async () => {
    while (queue.length) {
      const id = queue.shift()!;
      onOne(id, await activityOf(id));
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
}

export interface ApplicationsRegister {
  apps: Application[] | null;
  notBuilt: Record<string, string>;
  error: string;
  setError: (e: string) => void;
  /** Each application's 30-day activity, once read. */
  activity: Record<string, Activity>;
  /** The applications whose activity was asked for. */
  asking: Record<string, true>;
  load: () => void;
  readActivity: (ids: string[]) => void;
}

/**
 * The applications register (W3-onboarding-17). Loading reads the register alone: an application's activity costs two
 * reads (its metrics and newest conversation), so it is read only on `readActivity` (a row opened, or the page's
 * "Read 30-day activity"), and the first load does not grow with the number of applications.
 */
export function useApplicationsRegister(): ApplicationsRegister {
  const [apps, setApps] = useState<Application[] | null>(null);
  const [notBuilt, setNotBuilt] = useState<Record<string, string>>({});
  const [activity, setActivity] = useState<Record<string, Activity>>({});
  const [asking, setAsking] = useState<Record<string, true>>({});
  const [error, setError] = useState("");
  const load = useCallback(() => {
    readRegister()
      .then(({ rows, notBuilt: nb }) => {
        setApps(rows);
        setNotBuilt(nb);
        setError("");
      })
      .catch((e: Error) => {
        setApps([]);
        setError(e.message);
      });
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  const readActivity = useCallback((ids: string[]) => {
    if (!ids.length) return;
    setAsking((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, true as const])) }));
    void activities(ids, (id, a) => setActivity((prev) => ({ ...prev, [id]: a })));
  }, []);
  return { apps, notBuilt, error, setError, activity, asking, load, readActivity };
}
