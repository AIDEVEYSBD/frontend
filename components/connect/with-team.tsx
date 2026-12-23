"use client";

import { useState } from "react";
import type { ConnectPage } from "@/lib/api/connect";
import { useSession } from "@/lib/use-session";
import { Connect } from "./connect";
import { TeamEditor } from "./team";

/** An app's Connect tab where it is opened from a list: how it connects, then its team for those who may read it. */
export function ConnectWithTeam({ reference, name }: { reference: string; name: string }) {
  const { can } = useSession();
  const [page, setPage] = useState<ConnectPage | null>(null);
  return (
    <>
      <Connect reference={reference} onRead={setPage} />
      {/* Read again when "Name the app's team" above changed it. */}
      {can("identity") && <TeamEditor key={page?.owed.find((i) => i.id === "team")?.detail} reference={reference} name={name} />}
    </>
  );
}
