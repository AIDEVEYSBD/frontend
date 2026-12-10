import { OnboardingWizard } from "@/components/onboarding/wizard";

export const metadata = {
  title: "Onboard — Saros",
  description: "The guided onboarding of an agent or an application: identity, use case, models, tools or prompt, screening, limits, and every approval it needs.",
};

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { kind } = await searchParams;
  return <OnboardingWizard start={kind === "application" || kind === "agent" ? kind : undefined} />;
}
