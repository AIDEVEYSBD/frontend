import { notFound } from "next/navigation";
import { OnboardingStatus } from "@/components/onboarding/status";

export const metadata = {
  title: "Onboarding status — Saros",
  description: "The approval progress of an onboarded agent or application, and the approver's actions.",
};

export default async function OnboardingStatusPage({ params, searchParams }: { params: Promise<{ kind: string; id: string }>; searchParams: Promise<{ bundle?: string }> }) {
  const [{ kind, id }, { bundle }] = await Promise.all([params, searchParams]);
  if (kind !== "agent" && kind !== "application") notFound();
  return <OnboardingStatus kind={kind} id={decodeURIComponent(id)} bundle={bundle || null} />;
}
