"use client";

import { useState } from "react";
import type { App } from "@/lib/api/access-ui";
import { Button } from "../kit/primitives";
import { mayText, words } from "./people-logic";

/** What each role of the app may do, in full, behind one button: the list itself keeps one short line per role. */
export function RoleDetails({ app }: { app: App }) {
  const [open, setOpen] = useState(false);
  const roles = (app.roles ?? []).filter((r) => !r.retired);
  if (!roles.length) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 8 }}>
      <Button variant="ghost" h={28} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide details" : "Details"}
      </Button>
      {open && (
        <dl style={{ margin: 0, display: "grid", gap: 8, fontSize: 12.5, lineHeight: 1.5 }}>
          {roles.map((r) => (
            <div key={r.name}>
              <dt style={{ fontWeight: 600, color: "var(--ar-text)" }}>{r.label || words(r.name)}</dt>
              <dd style={{ margin: 0, color: "var(--ar-text2)" }}>{mayText(app, r)}.</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
