"use client";

import { useState } from "react";
import type { ConnectPage } from "@/lib/api/connect";
import { useSession } from "@/lib/use-session";
import { Connect } from "./connect";
import { Title } from "./home";
import { TeamEditor } from "./team";

/** `/connect/{ref}` for someone with a role: the app's Connect page inside the console, with its team for those who may read it. */
export function ConnectPageView({ reference }: { reference: string }) {
  const { can } = useSession();
  const [page, setPage] = useState<ConnectPage | null>(null);
  const name = page?.app.name ?? reference.replace(/^app:/, "");
  return (
    <div style={{ maxWidth: 920, margin: "0 auto", padding: "20px clamp(16px, 3vw, 20px) 40px", display: "flex", flexDirection: "column", gap: 16 }}>
      <Title title={`Connect ${name}`} sub="Everything this app's team needs to work with Saros." />
      <Connect key={reference} reference={reference} onRead={setPage} />
      {/* Read again when "Name the app's team" above changed it. */}
      {can("identity") && <TeamEditor key={page?.owed.find((i) => i.id === "team")?.detail} reference={reference} name={name} />}
    </div>
  );
}
