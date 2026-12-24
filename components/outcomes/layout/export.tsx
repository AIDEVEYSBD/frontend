"use client";

import { useState } from "react";
import { asApiError } from "@/lib/api/http";
import { exportResults, type Selection } from "@/lib/api/results-view";
import { useToast } from "../../kit/Toast";
import { Popup } from "./filter-pick";
import { Button } from "../../kit/primitives";

/** The findings that fit the filters, every page of them, as a file. */
export function ExportButton({ selection, sort, disabled }: { selection: Selection; sort: string; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toast = useToast();
  const run = async (format: "csv" | "json") => {
    setBusy(true);
    setError("");
    try {
      const file = await exportResults(selection, { sort: sort || undefined, format });
      const url = URL.createObjectURL(file.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.filename ?? `results.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.show(`${format.toUpperCase()} file saved`);
    } catch (e) {
      setError(asApiError(e).text);
    } finally {
      setBusy(false);
    }
  };
  if (disabled) return null;
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      {error && <span role="alert" style={{ maxWidth: 420, fontSize: 12, color: "var(--ar-err)" }}>{`Not exported. ${error}`}</span>}
      <Popup label={busy ? "Exporting…" : "Export"} on={false} width={160} right>
        {(close) => (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: 6 }}>
            {(["csv", "json"] as const).map((f) => <Button key={f} h={32} variant="ghost" disabled={busy} style={{ justifyContent: "flex-start" }} onClick={() => { close(); void run(f); }}>{f === "csv" ? "CSV, for a sheet" : "JSON"}</Button>)}
          </div>
        )}
      </Popup>
    </span>
  );
}
