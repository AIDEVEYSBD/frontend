import { Drift } from "@/components/drift";

export const metadata = {
  title: "Drift — Saros",
  description: "Per agent, the last day of runs against the thirty days before: refusal rate, how runs ended, cost per run, working time, model mix and finding severities.",
};

export default function DriftPage() {
  return <Drift />;
}
