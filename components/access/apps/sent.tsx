"use client";

import { Button, Callout } from "../../kit/primitives";

/** What became of a change that was sent: it stays until it is closed, because somebody has to act on it. */
export function Sent({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <div role="status" data-sent="">
      <Callout style={{ justifyContent: "space-between" }}>
        <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px", overflowWrap: "anywhere" }}>
          <span style={{ minWidth: 0 }}>{text}</span>
          <Button variant="ghost" h={26} onClick={onClose}>
            Close
          </Button>
        </span>
      </Callout>
    </div>
  );
}
