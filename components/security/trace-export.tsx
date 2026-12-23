"use client";

import { useState } from "react";
import { ApiError, getBlob } from "@/lib/api/shell";
import { Button } from "../ui";
import { browserDownloader } from "./registers-export";

/** The service answers the same for a trace that is not there and one the person may not have, so this claims neither. */
export const NO_TRACE = "There is no trace of this run you can open. A trace can hold other apps' runs, so some open only for people who see every run.";

/** Why a run's trace is not drawn, from the failure's own text. */
export const traceUnread = (failure: string): string => (/\((403|404) from GET /.test(failure) ? NO_TRACE : `the trace could not be read${failure ? `: ${failure}` : ""}`);

/** Why the service did not give the trace, for a run the person can see. */
export const traceRefusal = (e: unknown): string =>
  e instanceof ApiError && (e.status === 403 || e.status === 404)
    ? NO_TRACE
    : `The trace could not be downloaded: ${(e as Error).message}`;

/** One run's trace as an OpenTelemetry file. A refusal is said here, never a broken download. */
export function TraceExport({ run }: { run: string }) {
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");
  const go = async () => {
    setBusy(true);
    setWhy("");
    try {
      const got = await getBlob(`/api/observability/export?run=${encodeURIComponent(run)}`);
      browserDownloader.save(got.filename || `trace-${run}.json`, got.blob, got.type || "application/json");
    } catch (e) {
      setWhy(traceRefusal(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="solid" tone="neutral" loading={busy} onClick={() => void go()}>
        OpenTelemetry payload
      </Button>
      {why && (
        <span role="alert" className="text-[11.5px] text-dim">
          {why}
        </span>
      )}
    </>
  );
}
