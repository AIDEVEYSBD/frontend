"use client";

import { useState } from "react";
import { Button } from "../../ui";
import { CopyButton } from "../../code";
import { downloadIntegrationSheet, unavailableText } from "@/lib/api/access-ui";
import type { Download } from "@/lib/api/client";
import { Problem } from "../parts";

/** Save a file the console fetched through its own client (so a refusal is shown in words, never saved as the file). */
export function saveDownload(d: Download, fallback: string): void {
  const url = URL.createObjectURL(d.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = d.filename || fallback;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The app's one-page integration sheet, as the service wrote it with the app's own values (api/sso-oidc.md
 * `GET .../integration-sheet`, api/sso-saml.md `GET .../saml-sp/sheet`). The console shows it, copies it and downloads it; it
 * never writes a sheet of its own, so the text an app team reads is the service's.
 */
export function SheetSection({ app, oidc, saml }: { app: string; oidc: boolean; saml: boolean }) {
  const [shown, setShown] = useState<{ which: "oidc" | "saml"; text: string } | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const fetchSheet = async (which: "oidc" | "saml", format: "markdown" | "html", save: boolean) => {
    setBusy(`${which}-${format}-${save}`);
    setProblem("");
    const r = await downloadIntegrationSheet(app, which, format);
    setBusy("");
    if (r.state !== "ok") return setProblem(r.state === "unavailable" ? unavailableText(r) : r.message);
    if (save) saveDownload(r.data, `${app}-${which}-integration.${format === "html" ? "html" : "md"}`);
    else setShown({ which, text: await r.data.blob.text() });
  };
  if (!oidc && !saml) return <p className="text-[12.5px] text-dim">Register a client or a SAML service provider first; the sheet then fills in its values.</p>;
  return (
    <div className="flex flex-col gap-2" data-sheet-section>
      <span className="flex flex-wrap gap-2">
        {oidc && (
          <>
            <Button size="sm" variant="solid" tone="neutral" loading={busy === "oidc-markdown-false"} onClick={() => fetchSheet("oidc", "markdown", false)}>
              Show the sheet
            </Button>
            <Button size="sm" variant="solid" tone="neutral" loading={busy === "oidc-html-true"} onClick={() => fetchSheet("oidc", "html", true)}>
              Download (printable)
            </Button>
          </>
        )}
        {saml && (
          <Button size="sm" variant="solid" tone="neutral" loading={busy === "saml-markdown-false"} onClick={() => fetchSheet("saml", "markdown", false)}>
            Show the SAML sheet
          </Button>
        )}
      </span>
      {problem && <Problem message={problem} />}
      {shown && <SheetText text={shown.text} />}
    </div>
  );
}

export function SheetText({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-2" data-sheet-text>
      <span className="flex justify-end">
        <CopyButton text={text} label="Copy the sheet" />
      </span>
      <pre className="max-h-[360px] overflow-auto rounded-md border border-line bg-raise px-3 py-2 font-mono text-[11.5px] whitespace-pre-wrap">{text}</pre>
    </div>
  );
}
