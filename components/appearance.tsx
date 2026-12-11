"use client";

import { request } from "@/lib/api/shell";
import { useEffect, useState } from "react";
import { Button, Status } from "./ui";
import { errorText } from "@/lib/api/client";

/**
 * The console's appearance, chosen once for everyone.
 *
 * Two looks: subject colours on the card headers, or the monochrome base.
 * The choice is a server-side setting, so it holds across browsers and
 * people; each browser also keeps a mirror so the first paint is right.
 */

export const ACCENT_KEY = "af.ui.accent";

export function applyAccent(on: boolean) {
  document.documentElement.dataset.accent = on ? "on" : "off";
  try {
    localStorage.setItem(ACCENT_KEY, on ? "on" : "off");
  } catch {
    /* fine */
  }
}

/**
 * Read the setting: the accent, or an Error whose message is the sentence the panel shows. This panel is where a
 * failed GET /api/ui is said (the frame applies the monochrome base and stays quiet: W-shell-35).
 */
export async function readAccent(get: typeof fetch = fetch): Promise<boolean> {
  try {
    const r = await get("/api/ui", { cache: "no-store" });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d) throw new Error(errorText(d, r, "GET", "/api/ui"));
    return Boolean(d.accent);
  } catch (e) {
    throw new Error(`The appearance setting could not be read: ${(e as Error).message}`);
  }
}

/** The body of Configuration's Appearance panel (components/configuration.tsx). */
export function Appearance() {
  const [accent, setAccent] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    readAccent().then(setAccent, (e: Error) => setError(e.message));
  }, []);

  const choose = async (on: boolean) => {
    setBusy(true);
    setError("");
    try {
      const r = await request("/api/ui", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accent: on }) });
      // A page in place of an answer is no message: the status alone is the reason.
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(errorText(d, r, "POST", "/api/ui"));
      setAccent(Boolean(d.accent));
      applyAccent(Boolean(d.accent));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return <AppearanceBody accent={accent} busy={busy} error={error} choose={choose} />;
}

/** What the panel draws for a state: the look in use, the two choices, and the failure sentence when there is one. */
export function AppearanceBody({ accent, busy, error, choose }: { accent: boolean | null; busy: boolean; error: string; choose: (on: boolean) => void }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
        <span className="text-[11.5px] text-faint">In use</span>
        {accent !== null && <Status tone="neutral" dot={false}>{accent ? "subject colours" : "monochrome"}</Status>}
        <span className="grow" />
        <Button size="sm" variant="solid" tone={accent ? "ink" : "neutral"} permission="configure" loading={busy && accent === false} disabled={accent === null || accent === true} onClick={() => choose(true)}>Subject colours</Button>
        <Button size="sm" variant="solid" tone={accent === false ? "ink" : "neutral"} permission="configure" loading={busy && accent === true} disabled={accent === null || accent === false} onClick={() => choose(false)}>Monochrome</Button>
      </div>
      {error && (<p role="alert" className="border-t border-line px-4 py-2 text-[11.5px] text-err">{error}</p>)}
    </>
  );
}
