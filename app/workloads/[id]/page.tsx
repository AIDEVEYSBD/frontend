import { WorkloadRecordPage } from "@/components/onboarding/record";

export const metadata = {
  title: "Workload — Saros",
  description: "One workload's record: its approval, owner, use case, keys and approved versions.",
};

/** `/workloads/{id}`: one workload's own page, from the register. */
export default async function WorkloadPageRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <WorkloadRecordPage id={decodeURIComponent(id)} />;
}
