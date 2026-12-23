"use client";

import { useState } from "react";
import type { ConnectPage } from "@/lib/api/connect";
import { useSession } from "@/lib/use-session";
import { AppPage } from "./app-page";
import { Title } from "./home";
import { TeamEditor } from "./team";

/** `/connect/{ref}` for someone with a role: the app's own page inside the console, with its team for those who may read it. */
export function ConnectPageView({ reference }: { reference: string }) {
  const { can } = useSession();
  const [page, setPage] = useState<ConnectPage | null>(null);
  const name = page?.app.name ?? reference.replace(/^app:/, "");
  // Read again when "Name the app's team" changed it.
  const team = can("identity") && <TeamEditor key={page?.owed.find((i) => i.id === "team")?.detail} reference={reference} name={name} />;
  return (
    <div style={{ maxWidth: 920, margin: "0 auto", padding: "20px clamp(16px, 3vw, 20px) 40px", display: "flex", flexDirection: "column", gap: 16 }}>
      <Title title={name} sub="Everything this app's team needs to work with Saros." />
      <AppPage key={reference} reference={reference} name={name} onRead={setPage} more={team} />
    </div>
  );
}
