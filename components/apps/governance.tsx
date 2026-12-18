"use client";

import { useState } from "react";
import { Attestations } from "./attestations";

/**
 * A workload's lifecycle ceremonies at the end of its Approvals tab: owner attestations, the lifecycle spine and the diff
 * between two approved versions. One tick: an attestation reads the spine again.
 */
export function Governance({ id, name, retired }: { id: string; name: string; retired: boolean }) {
  const [tick, setTick] = useState(0);
  return (
    <>
      <Attestations id={id} name={name} retired={retired} tick={tick} onAttested={() => setTick((t) => t + 1)} />
    </>
  );
}
