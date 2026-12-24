import { OutcomesView } from "@/components/outcomes/page-view";

export const metadata = {
  title: "Results — Saros",
  description: "What each tool sent: one run at a time, all runs, or its history.",
};

export default function OutcomesPage() {
  return <OutcomesView />;
}
