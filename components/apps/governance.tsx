"use client";

import { useState } from "react";
import { Attestations } from "./attestations";
import { LifecycleSpine } from "./lifecycle-spine";
import { VersionDiff } from "./version-diff";

/**
 * A workload's lifecycle ceremonies at the end of its Approvals tab: owner attestations, the lifecycle spine and the diff
 * between two approved versions. One tick: an attestation reads the spine again.
 */
export function Governance({ id, name, retired, attest }: { id: string; name: string; retired: boolean; attest?: boolean }) {
  const [tick, setTick] = useState(0);
  return (
    <>
      <LifecycleSpine id={id} tick={tick} />
      <Attestations id={id} name={name} retired={retired} tick={tick} onAttested={() => setTick((t) => t + 1)} attest={attest} />
      <VersionDiff id={id} name={name} tick={tick} />
    </>
  );
}
