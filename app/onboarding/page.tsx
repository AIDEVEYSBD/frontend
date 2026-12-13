import { OnboardingWizard } from "@/components/onboarding/wizard";
import { wizardKey } from "@/components/onboarding/wizard-key";

export const metadata = {
  title: "Onboard — Saros",
  description: "The guided onboarding of an agent or an application: identity, use case, models, tools or prompt, screening, limits, and every approval it needs.",
};

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ kind?: string; edit?: string }> }) {
  const { kind, edit } = await searchParams;
  const editing = edit || undefined;
  // Keyed by the edit, so leaving an edit (or moving to another record's) mounts a fresh wizard (W3-onboarding-V3-01).
  return <OnboardingWizard key={wizardKey(editing)} start={kind === "application" || kind === "agent" ? kind : undefined} edit={editing} />;
}
