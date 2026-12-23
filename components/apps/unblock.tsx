"use client";

import { useWaits } from "@/lib/use-waits";
import { ConfirmModal } from "../drill";

/** Asked before a block is lifted: its key works again. */
export function UnblockAsk({ name, busy, onGo, onClose }: { name: string; busy: boolean; onGo: () => void; onClose: () => void }) {
  const waits = useWaits();
  return (
    <ConfirmModal title={`Unblock ${name}?`} go={waits ? "Ask to unblock" : "Unblock now"} loading={busy} permission="configure" onGo={onGo} onClose={onClose}>
      <p className="m-0 text-[12.5px] text-dim">{waits === false ? "Its key works again at once." : waits ? "It stays blocked until a second person approves." : "Its key works again; a second person may have to approve it first."}</p>
    </ConfirmModal>
  );
}
