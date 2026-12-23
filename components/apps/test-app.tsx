"use client";

import { useEffect, useState } from "react";
import { asApiError, getJson, sendJson } from "@/lib/api/shell";
import { recordPath } from "@/lib/api/onboarding";
import { DrillModal } from "../drill";
import { Button } from "../ui";

/**
 * Whether this is a test app (`PATCH /api/workloads/register/{id}` `{test_app}`), one admin's answer. It only leaves the
 * app out of the totals; screening, limits and access never read it.
 */
export function TestAppLine({ id, name, value, onChanged }: { id: string; name: string; /** What the record says; left out, it is read here (a retired app's record holds no register row). */ value?: boolean | null; onChanged: () => void }) {
  const [read, setRead] = useState<{ on: boolean | null; error: string }>({ on: null, error: "" });
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (value !== undefined) return;
    let live = true;
    getJson<{ test_app?: unknown }>(recordPath(id)).then(
      (w) => live && setRead(typeof w.test_app === "boolean" ? { on: w.test_app, error: "" } : { on: null, error: "the service does not say" }),
      (e: unknown) => live && setRead({ on: null, error: asApiError(e, "GET", recordPath(id)).text }),
    );
    return () => {
      live = false;
    };
  }, [id, value]);
  // What was just saved here holds over the record's row, which is read again only when the record closes.
  const [saved, setSaved] = useState<boolean | null>(null);
  const on = saved ?? (value !== undefined ? value : read.on);
  if (on === null)
    return read.error ? <p className="m-0 text-[12.5px] text-err">Whether this is a test app could not be read: {read.error}</p> : null;

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await sendJson("PATCH", recordPath(id), { test_app: !on });
      setSaved(!on);
      setAsking(false);
      onChanged();
    } catch (e) {
      setError(asApiError(e, "PATCH", recordPath(id)).text);
    } finally {
      setBusy(false);
    }
  };
  const go = on ? "Count it again" : "Mark as a test app";
  return (
    <section data-test-app={String(on)} className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-4 py-3 text-[12.5px]">
      <span className="min-w-0 grow text-dim">
        <b className="text-fg">{on ? "Test app" : "Not a test app"}</b>
        {on ? ": left out of the totals on Results, Overview, Runs and Costs." : ": its runs, findings and costs count in the totals."}
      </span>
      <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => setAsking(true)}>
        {go}
      </Button>
      {asking && (
        <DrillModal title={on ? `Count ${name} in the totals again?` : `Mark ${name} as a test app?`} size="md" onClose={() => !busy && setAsking(false)}>
          <div className="flex flex-col gap-3 px-[22px] py-4 text-[12.5px]">
            <p className="m-0">{on ? "Its runs, findings and costs count in the totals again." : "It is only left out of the totals on Results, Findings, Overview, Dashboards, Runs and Costs. Show test apps brings it back there."}</p>
            <p className="m-0 text-dim">Its screening, limits and access stay as they are, and its records are kept.</p>
            {error && <p role="alert" className="m-0 text-err">{error}</p>}
            <span className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={() => setAsking(false)}>
                Cancel
              </Button>
              <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} onClick={() => void save()}>
                {go}
              </Button>
            </span>
          </div>
        </DrillModal>
      )}
    </section>
  );
}
