"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Field, Input } from "../../forms";
import { lastReason, rememberReason } from "./logic";

/**
 * The reason or ticket every write of the editor carries (an RITM number, a change ticket). One value for the page,
 * shown in the toolbar and in every write dialog, prefilled with the last one used in this browser session.
 */

interface ReasonState {
  reason: string;
  setReason: (v: string) => void;
  /** Call after a write that carried the reason (or `value`, when a dialog had its own field): it becomes the next write's prefill. */
  used: (value?: string) => void;
}

const ReasonContext = createContext<ReasonState | null>(null);

const session = (): Storage | null => (typeof window === "undefined" ? null : window.sessionStorage);

export function ReasonProvider({ children }: { children: ReactNode }) {
  const [reason, setReason] = useState(() => lastReason(session()));
  const used = useCallback((value?: string) => rememberReason(session(), value ?? reason), [reason]);
  const value = useMemo(() => ({ reason, setReason, used }), [reason, used]);
  return <ReasonContext.Provider value={value}>{children}</ReasonContext.Provider>;
}

export function useReason(): ReasonState {
  const r = useContext(ReasonContext);
  if (!r) throw new Error("useReason outside ReasonProvider");
  return r;
}

/** The reason field as a form field, for a write dialog. */
export function ReasonField() {
  const { reason, setReason } = useReason();
  return (
    <Field label="Reason or ticket" hint="Optional. Written to the audit trail with the change.">
      <Input value={reason} onChange={setReason} placeholder="RITM0012345" mono aria-label="Reason or ticket" />
    </Field>
  );
}

/** The reason field as one compact control, for the grid's toolbar. */
export function ReasonInline() {
  const { reason, setReason } = useReason();
  return (
    <label className="flex items-center gap-2 text-[11.5px] text-faint">
      <span className="whitespace-nowrap">Reason or ticket</span>
      <span className="w-[170px]">
        <Input value={reason} onChange={setReason} placeholder="optional" mono aria-label="Reason or ticket for changes" />
      </span>
    </label>
  );
}
