"use client";

import type { ReactNode } from "react";
import type { Permission } from "@/lib/permissions";
import { holdsSomewhere } from "@/lib/may-stop";
import { useSession } from "@/lib/use-session";

/** An action drawn only for someone who holds its permission. `somewhere`: its address also takes a right held at some scopes only (the service's `permit(…, scoped=True)`). */
export function Allowed({ permission, somewhere = false, children }: { permission: Permission | undefined; somewhere?: boolean; children: ReactNode }) {
  const { session, loaded } = useSession();
  return permission && loaded && session && !(somewhere ? holdsSomewhere(session, permission) : session.permissions.includes(permission)) ? null : <>{children}</>;
}
