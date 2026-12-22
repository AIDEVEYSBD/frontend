"use client";

import { labelIn, useNames } from "@/lib/names";

/** An agent's or workload's id where a person reads it: the name it holds, or held with the day it was retired (lib/names.ts). */
export function Named({ id }: { id: string | null | undefined }) {
  const names = useNames();
  return <>{id ? labelIn(names, id) : (id ?? null)}</>;
}
