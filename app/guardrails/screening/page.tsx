import { ScreeningModes } from "@/components/security/screening-modes";

export const metadata = { title: "Screening — Saros", description: "The screening mode of every workload: enforce or monitor." };

export default function ScreeningPage() {
  return <ScreeningModes />;
}
