import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/**
 * A retired address: a native agent's versions, deployments and canary left the console in Wave 3 (CONTRACTS §8, §9.6; the backend no longer serves native agent
 * development). Agents are registered and run as workloads now, so the address lands on the Workloads register with
 * whatever query it carried, and an old link or bookmark still arrives somewhere real.
 */
export default async function RetiredPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/workloads", await searchParams));
}
