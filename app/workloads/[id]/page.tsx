import { AppRecordPage } from "@/components/apps/record-page";

export const metadata = {
  title: "Apps and agents — Saros",
  description: "One onboarded app's or agent's record: its activity, policy and prompts, sign-in and access, keys, approvals and acceptance.",
};

/** `/workloads/{id}`: one onboarded thing's record as a page (the Go to page of its modal on Apps and agents). */
export default async function WorkloadPageRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AppRecordPage id={decodeURIComponent(id)} />;
}
