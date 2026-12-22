/**
 * Which record has a bill of materials and a node on the dependency map. The bill is the register's, for an agent or an application
 * (agentfactory/quality/bom.py `workload_bom`); the map draws attached agents still attached and registered applications
 * (quality/dependencies.py `_registered`). A declared workload and a sign-in app have neither, so none is offered. Pure.
 */
import type { AppRow } from "./rows";

type Row = Pick<AppRow, "id" | "register" | "application" | "attached">;

export const hasBill = (r: Row): boolean => r.register?.kind === "agent" || r.register?.kind === "application";

/** Why the bill cannot be opened yet, or "": it is read from an approved version. */
export const billOff = (r: Row): string => (r.register?.version == null ? "No version of it is approved yet." : "");

export function nodeOf(r: Row): string | null {
  if (r.application?.source === "application") return r.application.removed_at ? null : `application:${r.id}`;
  return r.attached ? `agent:${r.id}` : null;
}
