"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Layer } from "./Layer";

export type ToastTone = "ok" | "err";
type ToastCtx = { show: (message: string, tone?: ToastTone) => void };
const Ctx = createContext<ToastCtx>({ show: () => {} });

export const TOAST_MS = 4200;
export const TOAST_ERR_MS = 5200;
const TOAST_Z = 70;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<{ message: string; n: number; tone: ToastTone } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((message: string, tone: ToastTone = "ok") => {
    if (timer.current) clearTimeout(timer.current);
    setToast((t) => ({ message, n: (t?.n ?? 0) + 1, tone }));
    timer.current = setTimeout(() => setToast(null), tone === "err" ? TOAST_ERR_MS : TOAST_MS);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <Ctx.Provider value={{ show }}>
      {children}
      <Layer>
        <div role="status" aria-live="polite" style={{ position: "fixed", left: 0, bottom: 0, width: 0, height: 0, zIndex: TOAST_Z }}>
          {toast && (
            <div key={toast.n} className="ar-toast" data-tone={toast.tone} style={{
              position: "fixed", left: "50%", bottom: 22, transform: "translateX(-50%)",
              display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", background: "var(--ar-raised)",
              border: "1px solid var(--ar-line-strong)", borderRadius: 8, boxShadow: "var(--ar-shadow-menu)",
              fontSize: 12.5, color: "var(--ar-text)", whiteSpace: "nowrap",
              animation: "ar-fade 180ms cubic-bezier(.4,0,.2,1) both",
            }}>
              <span aria-hidden="true" style={{ display: "block", width: 7, height: 7, borderRadius: 4, background: toast.tone === "err" ? "var(--ar-err)" : "var(--ar-ok)", flexShrink: 0 }} />
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{toast.message}</span>
            </div>
          )}
        </div>
      </Layer>
    </Ctx.Provider>
  );
}

export function useToast(): ToastCtx {
  return useContext(Ctx);
}
