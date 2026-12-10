import { Suspense } from "react";
import { WorkloadsView } from "@/components/workloads";
import { WorkloadRegister } from "@/components/onboarding/register";

export const metadata = {
  title: "Workloads — Saros",
  description: "Every agent and application Saros governs, in one list, and the way into onboarding a new one.",
};

/** `/workloads` is the register; `/workloads?id=<workload>` is one declared workload's own page (its set-up, findings and report). */
export default async function WorkloadsPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  if (id) return <WorkloadsView />;
  return (
    <Suspense>
      <WorkloadRegister fallback={<WorkloadsView />} />
    </Suspense>
  );
}
