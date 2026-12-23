import { Suspense } from "react";
import { LimitsView } from "@/components/limits/view";

export const metadata = {
  title: "Limits — Saros",
  description: "Every limit of Saros with the number in force, and each app's own limits.",
};

export default function LimitsPage() {
  return (
    <Suspense>
      <LimitsView />
    </Suspense>
  );
}
