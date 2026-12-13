"use client";

import { useEffect, useState } from "react";
import { BrandLockup } from "../../brand";
import { readDeniedInfo, type DeniedInfo, type Read } from "@/lib/api/access-ui";

/**
 * `/sso/denied?app=<name>`: where Saros sends a person it refused entry to an app (addenda/sso-broker.md §3; api/sso-oidc.md
 * authorize, api/sso-saml.md SSO). Frameless, like /no-access. It takes only `app` from the address and shows it as text; the
 * one link back is the app's `home_url` as the service answers it (`GET /api/sso/denied-info`, any signed-in person, no
 * permission, so no 403), never an address from the query: that would be an open redirect.
 */
export function DeniedView({ app }: { app: string }) {
  const [read, setRead] = useState<Read<DeniedInfo> | null>(null);
  useEffect(() => {
    let live = true;
    if (app)
      readDeniedInfo(app).then(
        (r) => live && setRead(r),
        (e: unknown) => live && setRead({ state: "error", message: e instanceof Error ? e.message : String(e), status: null }),
      );
    return () => {
      live = false;
    };
  }, [app]);
  return <DeniedCard app={app} info={read?.state === "ok" ? read.data : null} failure={deniedFailure(read)} />;
}

/** Answers that are this page's expected outcome and add nothing: a refusal (401, 403) or an app Saros does not know (404). */
const EXPECTED_REFUSALS = new Set([401, 403, 404]);

/** What the page says when a read failed: a fixed sentence, since the person reading it holds no access (W3-access-ui-V3-04). */
export const DENIED_FAILURE_LINE = "Saros could not give this app's details just now. Try again later.";

/**
 * The one line said when the app's details could not be read (W3-access-ui-V2-06): any failed read (no answer, a 4xx other than
 * the expected refusals, a 5xx, a shape the console cannot read) or a door this service does not serve. The heading already says
 * the expected refusals. The line names no status, door or service sentence (W3-access-ui-V3-04): the person reading it holds no
 * access, and the detail stays in the service's answer and its own log. This page keeps no log and no storage (W3-access-ui-32).
 */
export function deniedFailure(read: Read<DeniedInfo> | null): string | null {
  if (!read || read.state === "ok") return null;
  if (read.state === "unavailable") return "This service does not give the app's details yet.";
  return read.status !== null && EXPECTED_REFUSALS.has(read.status) ? null : DENIED_FAILURE_LINE;
}

/** The card itself: the heading, one line on how to ask, and the app's own address when the service gave one. */
export function DeniedCard({ app, info, failure = null }: { app: string; info: DeniedInfo | null; failure?: string | null }) {
  const name = info?.display_name || info?.app || app || "this app";
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4 sm:px-6">
      <div className="flex w-[min(480px,100%)] flex-col gap-4 rounded-lg border border-line bg-surface p-5 sm:p-7 elev-2" data-sso-denied>
        <BrandLockup />
        <h1 className="text-[18px] leading-tight font-semibold tracking-[-0.01em]">You don&apos;t have access to {name}</h1>
        <p className="text-[12.5px] leading-[1.6] text-faint">
          {info?.request_access || "Ask the app's owner or your Saros administrator for a role in this app."}
        </p>
        {failure && (
          <p className="text-[11.5px] text-err" data-denied-failure>
            {failure}
          </p>
        )}
        {info?.home_url && (
          <a href={info.home_url} rel="noopener noreferrer" className="focusable inline-flex w-fit items-center rounded-md bg-ink px-3 py-1.5 text-[12.5px] font-medium text-on-ink">
            Back to {name}
          </a>
        )}
      </div>
    </div>
  );
}
