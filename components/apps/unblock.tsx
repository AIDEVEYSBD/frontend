"use client";

import { useState } from "react";
import { useWaits } from "@/lib/use-waits";
import { ConfirmModal } from "../drill";
import { Field, Textarea } from "../forms";

/** Asked before a block is put on (with a reason, if they give one) or lifted (its key works again). */
export function BlockAsk({ name, blocked, busy, onGo, onClose }: { name: string; /** As it stands: blocked, so this lifts it. */ blocked: boolean; busy: boolean; onGo: (reason: string) => void; onClose: () => void }) {
  const waits = useWaits("loosen");
  const [reason, setReason] = useState("");
  if (!blocked)
    return (
      <ConfirmModal title={`Block ${name}?`} go="Block now" loading={busy} permission="configure" onGo={() => onGo(reason.trim())} onClose={onClose}>
        <p className="m-0 text-[12.5px] text-dim">Its key is refused everywhere until it is unblocked.</p>
        <Field label="Reason (optional)" hint="Its team and the other admins read this.">
          <Textarea rows={2} value={reason} onChange={(v) => setReason(v.slice(0, 500))} disabled={busy} />
        </Field>
      </ConfirmModal>
    );
  return (
    <ConfirmModal title={`Unblock ${name}?`} go={waits ? "Ask to unblock" : "Unblock now"} loading={busy} permission="configure" onGo={() => onGo("")} onClose={onClose}>
      <p className="m-0 text-[12.5px] text-dim">{waits === false ? "Its key works again at once." : waits ? "It stays blocked until a second person approves." : "Its key works again; a second person may have to approve it first."}</p>
    </ConfirmModal>
  );
}
