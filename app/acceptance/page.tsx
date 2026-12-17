import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** Acceptance is a status and a filter on Apps and agents (Waiting for acceptance); each record's Approvals and acceptance tab holds it. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/workloads?tab=acceptance", await searchParams));
}
