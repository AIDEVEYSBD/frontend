"use client";

import type { ReactNode } from "react";
import type { Permission } from "@/lib/permissions";
import { useSession } from "@/lib/use-session";

/** An action drawn only for someone who holds its permission. Until the session is read it is drawn, and the button inside keeps itself off. */
export function Allowed({ permission, children }: { permission: Permission | undefined; children: ReactNode }) {
  const { session, loaded } = useSession();
  return permission && loaded && session && !session.permissions.includes(permission) ? null : <>{children}</>;
}
