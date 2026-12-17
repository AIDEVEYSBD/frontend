import { Suspense } from "react";
import { WorkloadsView } from "@/components/workloads";
import { AppsPage } from "@/components/apps/page";

export const metadata = {
  title: "Apps and agents — Saros",
  description: "Everything onboarded to Saros, once each, and the way into onboarding a new one.",
};

/** `/workloads` is Apps and agents; `/workloads?id=<workload>` is a workload's own set-up page (its runs, findings and report). */
export default async function WorkloadsPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  if (id) return <WorkloadsView />;
  return (
    <Suspense>
      <AppsPage />
    </Suspense>
  );
}
