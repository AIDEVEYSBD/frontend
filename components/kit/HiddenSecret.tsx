"use client";

import { useState } from "react";
import { Button, MONO } from "./primitives";

/**
 * A new key or secret, hidden until somebody presses Show. While it is hidden the value is not in the page at all, only dots. The
 * caller holds the value in memory, draws its own Copy beside this (Copy works while it is hidden), and drops it on closing.
 */
export function HiddenSecret({ value, label }: { value: string; /** What it is, for a screen reader: "the key". */ label: string }) {
  const [shown, setShown] = useState(false);
  return (
    <span data-hidden-secret={shown ? "shown" : "hidden"} style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 10, flex: "1 1 200px", minWidth: 0 }}>
      <span data-secret="" style={{ fontFamily: MONO, fontSize: 12, lineHeight: 1.5, color: "var(--ar-text)", overflowWrap: "anywhere", flex: "1 1 120px", minWidth: 0 }}>
        {shown ? value : <span role="img" aria-label={`${label}, hidden`}>{"•".repeat(24)}</span>}
      </span>
      <Button h={28} variant="ghost" aria-label={`${shown ? "Hide" : "Show"} ${label}`} onClick={() => setShown((s) => !s)}>
        {shown ? "Hide" : "Show"}
      </Button>
    </span>
  );
}
