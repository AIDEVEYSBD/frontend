"use client";

import { labelIn, useNames } from "@/lib/names";
import { useOwnApp } from "@/lib/own-app";

/** An agent's or workload's id where a person reads it: the name it holds, or held with the day it was retired (lib/names.ts). */
export function Named({ id }: { id: string | null | undefined }) {
  const own = useOwnApp();
  if (own) return <>{id === own.id ? own.name : (id ?? null)}</>;
  return <FromNames id={id} />;
}

function FromNames({ id }: { id: string | null | undefined }) {
  const names = useNames();
  return <>{id ? labelIn(names, id) : (id ?? null)}</>;
}
