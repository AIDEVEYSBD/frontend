"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "./ui";
import { Field, Textarea } from "./forms";

/**
 * The kill switch asks why.
 *
 * A kill is an operator decision the runtime journals with its reason and
 * who threw it (`data.control = "kill"`), and the backend refuses one with
 * no reason. So the switch is a small dialog, not a bare button: it names
 * what it is about to stop, takes the reason, and fires on confirm. Escape
 * and the backdrop cancel; nothing is sent until the reason is typed.
 */
export function KillDialog({
  title,
  what,
  confirm = "Kill run",
  busy = false,
  initialReason = "",
  onConfirm,
  onClose,
}: {
  title: string;
  /** What is about to stop, in one line. */
  what: string;
  confirm?: string;
  busy?: boolean;
  /** A reason to start from (the guardian's, when a person takes up a kill it could not make); still the person's to change. */
  initialReason?: string;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState(initialReason);
  const [missing, setMissing] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  // The parent re-renders on its own clock (the Control page every 4 s); the
  // close handler is read through a ref so focus is taken once, on open,
  // and given back once, on close — not on every tick.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("textarea")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close.current();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);

  const fire = () => {
    const text = reason.trim();
    if (!text) {
      setMissing(true);
      return;
    }
    onConfirm(text);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-canvas/70 p-2 sm:p-4" onClick={busy ? undefined : onClose}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="af-kill-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[calc(100dvh-1rem)] w-full max-w-[440px] flex-col rounded-xl border border-line bg-surface elev-3 af-pop sm:max-h-[calc(100dvh-2rem)]"
      >
        {/* The text scrolls on a short screen; the buttons stay in view. */}
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4 pb-4 sm:p-5">
          <div className="flex flex-col gap-1.5">
            <h3 id="af-kill-title" className="text-[16px] font-semibold tracking-tight">
              {title}
            </h3>
            <p className="text-[13px] leading-[1.55] [overflow-wrap:anywhere] text-dim">{what}</p>
            {/* A kill climbs: the runs waiting on this one (a caller and, from the top of that chain, everything below it) are stopped too. */}
            <p className="text-[12px] leading-[1.5] text-dim">This also stops the runs waiting on it.</p>
          </div>
          <Field
            label="Reason"
            error={missing ? "A kill needs a reason." : undefined}
            hint={missing ? undefined : "Recorded in the run's journal with your name."}
          >
            <Textarea
              rows={2}
              value={reason}
              onChange={(v) => {
                setReason(v);
                setMissing(false);
              }}
              placeholder="Why this run is being stopped."
              disabled={busy}
            />
          </Field>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3 sm:px-5">
          <Button variant="solid" tone="neutral" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="solid" tone="err" size="sm" permission="run" onClick={fire} loading={busy}>
            {confirm}
          </Button>
        </div>
      </div>
    </div>
  );
}
