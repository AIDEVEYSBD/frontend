"use client";

import { useState } from "react";
import { ApiError, getBlob } from "@/lib/api/client";
import { Button, Mono } from "../ui";

/**
 * The registers export (tools, `GET /api/registers/export`, view): tools, interfaces and knowledge sources with owner,
 * version and approval state, as JSON or CSV. Nothing is asked until a person presses a button, so the page's first
 * load asks no more than before. Each press asks its own format once and saves the answer as a file; a failure stays on
 * this page as one line (the browser is never sent to the address). An address the service does not serve shows one
 * "not available" line and both buttons stop.
 */

export type ExportFormat = "json" | "csv";
export const exportUrl = (format: ExportFormat) => `/api/registers/export?format=${format}`;

export type ExportOutcome = { state: "saved" } | { state: "unavailable"; door: string } | { state: "error"; message: string };

/** What a download needs from the page: saving a body as a file. */
export interface Downloader {
  save: (name: string, body: Blob, type: string) => void;
}

export const browserDownloader: Downloader = {
  save: (name, body) => {
    const url = URL.createObjectURL(body);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  },
};

const DEFAULT_TYPE: Record<ExportFormat, string> = { json: "application/json", csv: "text/csv" };

/**
 * One press: one GET through shell's layer (`getBlob`), saved under the name the service gives (Content-Disposition), else
 * `registers.<format>`. A refusal is the shell's ApiError with the service's sentence; an address not served is "not available".
 */
export async function downloadExport(format: ExportFormat, d: Downloader = browserDownloader): Promise<ExportOutcome> {
  try {
    const got = await getBlob(exportUrl(format));
    const type = (got.type || DEFAULT_TYPE[format]).split(";")[0].trim();
    d.save(got.filename || `registers.${format}`, got.blob, type);
    return { state: "saved" };
  } catch (e) {
    if (e instanceof ApiError && e.unavailable) return { state: "unavailable", door: `GET /api/registers/export answers ${e.status}` };
    return { state: "error", message: e instanceof ApiError ? `${e.text} (${e.status || "no answer"} from GET /api/registers/export)` : (e as Error).message };
  }
}

export function RegistersExport() {
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [out, setOut] = useState<ExportOutcome | null>(null);
  const go = async (format: ExportFormat) => {
    setBusy(format);
    setOut(await downloadExport(format));
    setBusy(null);
  };
  return <RegistersExportView busy={busy} outcome={out} onDownload={go} />;
}

export function RegistersExportView({ busy, outcome, onDownload }: { busy: ExportFormat | null; outcome: ExportOutcome | null; onDownload: (f: ExportFormat) => void }) {
  const unavailable = outcome?.state === "unavailable";
  return (
    <span className="flex flex-wrap items-center gap-2" data-registers-export="">
      <span className="text-[11.5px] text-dim">Registers export</span>
      <Button size="sm" variant="solid" tone="neutral" loading={busy === "json"} disabled={unavailable || busy !== null} onClick={() => onDownload("json")}>
        JSON
      </Button>
      <Button size="sm" variant="solid" tone="neutral" loading={busy === "csv"} disabled={unavailable || busy !== null} onClick={() => onDownload("csv")}>
        CSV
      </Button>
      {outcome?.state === "unavailable" && (
        <span className="text-[11px] text-faint">
          Not available on this service yet <Mono className="text-[10.5px]">{outcome.door}</Mono>
        </span>
      )}
      {outcome?.state === "error" && <span className="text-[11px] text-err">{outcome.message}</span>}
    </span>
  );
}
