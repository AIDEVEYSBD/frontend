"use client";

import { useEffect, useState } from "react";
import { readDeniedInfo, type DeniedInfo, type Read } from "@/lib/api/access-ui";
import { deniedFailure } from "../access/sso/denied";
import { BrandLockup } from "../kit/BrandLockup";
import { Bone, ButtonLink } from "../kit/primitives";
import { BODY } from "./parts";

/**
 * The page a person sees when Saros refuses them an app: which app, how to ask for access, and the way back to the app. The app's name,
 * page and sentence come from the service, never from the address, so nothing in a link can put words or an address here.
 */
export function DeniedPage({ app }: { app: string }) {
  const [read, setRead] = useState<Read<DeniedInfo> | null>(null);
  useEffect(() => {
    let live = true;
    if (app)
      readDeniedInfo(app).then(
        (r) => live && setRead(r),
        () => live && setRead({ state: "error", message: "", status: null }),
      );
    return () => {
      live = false;
    };
  }, [app]);
  return <DeniedNotice info={read?.state === "ok" ? read.data : null} loading={!!app && !read} failure={deniedFailure(read)} />;
}

export function DeniedNotice({ info, loading = false, failure = null }: { info: DeniedInfo | null; loading?: boolean; failure?: string | null }) {
  const name = info?.display_name || "this app";
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "24px 16px", background: "var(--ar-page)", color: "var(--ar-text)" }}>
      <div style={{ width: "min(430px,100%)", display: "flex", flexDirection: "column", gap: 18 }} data-sso-denied>
        <BrandLockup />
        <div style={{ background: "var(--ar-surface)", border: "1px solid var(--ar-line)", borderRadius: 8, padding: 22, display: "grid", gridTemplateColumns: "minmax(0,1fr)", gap: 14 }}>
          {loading ? (
            <div role="status" aria-label="Reading the app's details" style={{ display: "grid", gap: 10 }}>
              <Bone size={20} lineHeight={1.25} width="70%" />
              <Bone size={12.5} lineHeight={1.5} width="90%" delay={1} />
            </div>
          ) : (
            <div>
              <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600, letterSpacing: "-.02em", lineHeight: 1.25, overflowWrap: "anywhere" }}>You don&apos;t have access to {name}</h1>
              <p style={{ ...BODY, marginTop: 8 }}>You are signed in, but your access does not let you into {name}. {info?.request_access ? "To get access:" : "Ask the app's owner or a Saros administrator."}</p>
              {info?.request_access && <p style={{ ...BODY, marginTop: 6, fontWeight: 500, color: "var(--ar-text)" }}>{info.request_access}</p>}
              {failure && <p style={{ ...BODY, marginTop: 8 }}>Saros could not read the app&apos;s details just now.</p>}
            </div>
          )}
          {info?.home_url && (
            <span>
              <ButtonLink href={info.home_url} h={36}>
                Back to {name}
              </ButtonLink>
            </span>
          )}
        </div>
      </div>
    </main>
  );
}
