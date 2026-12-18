import { UseCaseWorkloadsPage } from "@/components/use-case-workloads";

export const metadata = {
  title: "Workloads — Saros",
  description: "The use cases on the workload register: how far each has got, and where its own console is.",
};

export default function UseCasesPage() {
  return <UseCaseWorkloadsPage />;
}
