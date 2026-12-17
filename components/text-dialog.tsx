"use client";

import { useEffect, useRef, useState } from "react";
import { Button, type Tone } from "./ui";
import { Field, Textarea } from "./forms";
import type { Permission } from "@/lib/permissions";

/**
 * A lever a person pulls with a sentence: pause an agent with the reason
 * the fleet door records, steer a run with guidance the run reads at its
 * next model call. The backend proposed the text (the drift item's reason,
 * the guardian's guidance); it is still the person's to change, and nothing
 * is sent until it is there. Escape and the backdrop cancel; Cancel is
 * secondary, as every cancel is. Drawn as the design system's Dialog
 * (components/kit/Dialog.tsx).
 */
export function TextDialog({
  title,
  what,
  label,
  hint,
  missing: missingText,
  initial = "",
  confirm,
  tone = "ink",
  permission,
  busy = false,
  onConfirm,
  onClose,
}: {
  title: string;
  /** What is about to happen, in a line or two. */
  what: string;
  label: string;
  hint: string;
  /** Said when confirm is pressed with nothing typed. */
  missing: string;
  initial?: string;
  confirm: string;
  tone?: Tone;
  permission?: Permission;
  busy?: boolean;
  onConfirm: (text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  const [missing, setMissing] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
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
    const t = text.trim();
    if (!t) {
      setMissing(true);
      return;
    }
    onConfirm(t);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[var(--ar-scrim)] p-4" onClick={busy ? undefined : onClose}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="af-text-dialog-title"
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-[480px] rounded-xl border bg-surface shadow-[var(--ar-shadow-dialog)] af-pop ${tone === "err" ? "border-err-line" : "border-line-strong"}`}
      >
        <div className="flex flex-col gap-3 px-[22px] pt-5">
          <div className="flex flex-col gap-1.5">
            <h3 id="af-text-dialog-title" className="text-[17px] leading-[1.3] font-semibold">
              {title}
            </h3>
            <p className="text-[12.5px] leading-[1.5] text-faint">{what}</p>
          </div>
          <Field label={label} error={missing ? missingText : undefined} hint={missing ? undefined : hint}>
            <Textarea
              rows={3}
              value={text}
              onChange={(v) => {
                setText(v);
                setMissing(false);
              }}
              disabled={busy}
            />
          </Field>
        </div>
        <div className="flex items-center justify-end gap-2 px-[22px] pt-[18px] pb-5">
          <Button variant="solid" tone="neutral" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="solid" tone={tone} permission={permission} onClick={fire} loading={busy}>
            {confirm}
          </Button>
        </div>
      </div>
    </div>
  );
}
