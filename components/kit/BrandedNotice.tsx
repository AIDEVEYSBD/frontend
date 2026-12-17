"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { BrandLockup } from "./BrandLockup";

/** Where the brand and the way back lead: the console's first page. */
const HOME_HREF = "/overview";

/** A page outside the app frame (not found, an error): the brand lockup, a line and a way back. */
export function BrandedNotice({ label, title, body, action }: { label: string; title: string; body: string; action?: ReactNode }) {
  return (
    <div className="ar" style={{ minHeight: "100vh", background: "var(--ar-page)", color: "var(--ar-text)" }}>
      <main data-screen-label={label} style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "24px 16px" }}>
        <div style={{ width: "min(430px,100%)", display: "flex", flexDirection: "column", gap: 18 }}>
          <Link href={HOME_HREF} className="ar-topbar-brand" style={{ display: "flex", alignSelf: "flex-start", maxWidth: "100%", textDecoration: "none", color: "var(--ar-text)", borderRadius: 2 }}>
            <BrandLockup />
          </Link>
          <div style={{ background: "var(--ar-surface)", border: "1px solid var(--ar-line)", borderRadius: 8, padding: 22, display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600, letterSpacing: "-.02em", lineHeight: 1.25, textWrap: "pretty" }}>{title}</h1>
              <p style={{ margin: "8px 0 0", fontSize: 12.5, lineHeight: 1.55, color: "var(--ar-text2)", textWrap: "pretty" }}>{body}</p>
            </div>
            {action ?? (
              <Link href={HOME_HREF} className="ar-btn" data-v="primary" style={{ height: 36, padding: "0 14px", alignSelf: "flex-start", textDecoration: "none", color: "var(--ar-accent-ink)" }}>Go to Overview</Link>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
