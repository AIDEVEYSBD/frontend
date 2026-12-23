"use client";

import { HiddenSecret } from "../kit/HiddenSecret";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { Read, SsoClient } from "@/lib/api/access-ui";
import { isAbort } from "@/lib/api/http";
import { readConnections, sayFailed } from "@/lib/api/app-signin";
import { Bone, Button, Card, CardHead, MONO } from "../kit/primitives";
import { useToast } from "../kit/Toast";

export const BODY = { margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-text2)", overflowWrap: "anywhere" } as const;
export const NOTE = { margin: 0, fontSize: 11.5, lineHeight: 1.5, color: "var(--ar-text3)", overflowWrap: "anywhere" } as const;
export const PAD = { padding: "14px 18px" } as const;

export function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  const toast = useToast();
  return (
    <Button
      h={28}
      variant="ghost"
      aria-label={`Copy ${label}`}
      onClick={() =>
        void navigator.clipboard.writeText(text).then(
          () => {
            setDone(true);
            toast.show(`${label} copied`);
            window.setTimeout(() => setDone(false), 1600);
          },
          () => toast.show("The browser did not allow the copy. Select the text instead.", "err"),
        )
      }
    >
      {done ? "Copied" : "Copy"}
    </Button>
  );
}

/** A labelled value in code type with Copy. It wraps anywhere, so the longest address never widens the page. */
export function Value({ label, value, hint, secret = false }: { label: string; value: string; hint?: string; /** Hidden until Show is pressed. */ secret?: boolean }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 14px", padding: "10px 0", borderTop: "1px solid var(--ar-raised)" }}>
      <div style={{ flex: "0 1 170px", minWidth: 130 }}>
        <div style={{ fontSize: 12.5, fontWeight: 500 }}>{label}</div>
        {hint && <p style={NOTE}>{hint}</p>}
      </div>
      <span style={{ flex: "1 1 200px", minWidth: 0, fontFamily: MONO, fontSize: 12, lineHeight: 1.5, overflowWrap: "anywhere" }}>{secret ? <HiddenSecret value={value} label={`the ${label.toLowerCase()}`} /> : value}</span>
      <Copy text={value} label={label} />
    </div>
  );
}

export function Failed({ children, again }: { children: ReactNode; again?: () => void }) {
  return (
    <div role="alert" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
      <p style={{ ...BODY, color: "var(--ar-err)", flex: "1 1 220px" }}>{children}</p>
      {again && (
        <Button h={30} onClick={again}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** The app's connections, read once and again after a change. */
export function useConnections(app: string): { read: Read<SsoClient[]> | null; again: () => void } {
  const [n, setN] = useState(0);
  const [got, setGot] = useState<{ app: string; read: Read<SsoClient[]> } | null>(null);
  useEffect(() => {
    let live = true;
    readConnections(app).then(
      (read) => live && setGot({ app, read }),
      (e: unknown) => live && !isAbort(e) && setGot({ app, read: { state: "error", status: null, message: "" } }),
    );
    return () => {
      live = false;
    };
  }, [app, n]);
  return { read: got?.app === app ? got.read : null, again: useCallback(() => setN((x) => x + 1), []) };
}

export function Loading({ title }: { title: string }) {
  return (
    <Card as="section">
      <CardHead title={title} />
      <div style={{ ...PAD, display: "grid", gap: 14 }} role="status" aria-label={`Reading ${title.toLowerCase()}`}>
        {[0, 1, 2].map((i) => (
          <div key={i} style={{ display: "grid", gridTemplateColumns: "minmax(0,150px) minmax(0,1fr)", gap: 14 }}>
            <Bone size={12.5} lineHeight={1.5} width="80%" delay={i} />
            <Bone size={12} lineHeight={1.5} width="90%" delay={i} />
          </div>
        ))}
      </div>
    </Card>
  );
}

/**
 * One connection of an app for a component that is given only the app: reads them, shows loading, failure and "none yet", and hands on
 * the chosen one (`clientId`, else the newest).
 */
export function WithConnection({ app, clientId, title, children }: { app: string; clientId?: string; title: string; children: (c: SsoClient, again: () => void) => ReactNode }) {
  const { read, again } = useConnections(app);
  if (!read) return <Loading title={title} />;
  const c = read.state === "ok" ? (clientId ? read.data.find((x) => x.client_id === clientId) : read.data[0]) : undefined;
  if (c) return <>{children(c, again)}</>;
  return (
    <Card as="section">
      <CardHead title={title} />
      <div style={PAD}>{read.state === "ok" ? <p style={BODY}>This app does not sign people in through Saros yet. Set up its sign-in first.</p> : <Failed again={again}>{sayFailed(read, "Reading the sign-in")}</Failed>}</div>
    </Card>
  );
}
