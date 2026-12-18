import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";
import { recordHref } from "@/lib/agent-link";

/**
 * A retired address: one native agent's configuration left the console in Wave 3 (CONTRACTS §8, §9.6). An agent is opened
 * as the workload it is registered as, so `/agent?id=X` (old bookmarks, and the links the service's answers make) lands on
 * X's record on Apps and agents, which shows the record, says nothing onboarded has the id, or shows why the register could
 * not be read. Without an id it lands on Apps and agents with whatever query it carried.
 */
export default async function RetiredPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const id = typeof query.id === "string" ? query.id.trim() : "";
  redirect(id ? recordHref(id) : keptQuery("/workloads", query));
}
