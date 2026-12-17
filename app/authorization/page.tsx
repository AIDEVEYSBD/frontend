import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** Trusted issuers (authorization servers) are a tab of Agents and API keys: they vouch for workloads. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/access/machines?tab=issuers", await searchParams));
}
