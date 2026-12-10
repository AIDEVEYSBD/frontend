import { Alerts } from "@/components/security/alerts";

export const metadata = { title: "Alerts — Saros", description: "Alerts raised by the detection rules, and the rules themselves." };

export default function AlertsPage() {
  return <Alerts />;
}
