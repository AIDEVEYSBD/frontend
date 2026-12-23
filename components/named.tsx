"use client";

import { displayIn, useNames } from "@/lib/names";
import { useOwnApp } from "@/lib/own-app";

/** An agent's or workload's id where a person reads it: its display name, with the day it was retired once it is (lib/names.ts). */
export function Named({ id }: { id: string | null | undefined }) {
  const own = useOwnApp();
  if (own) return <>{id === own.id ? own.name : (id ?? null)}</>;
  return <FromNames id={id} />;
}

function FromNames({ id }: { id: string | null | undefined }) {
  const names = useNames();
  return <>{id ? displayIn(names, id) : (id ?? null)}</>;
}
