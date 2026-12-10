import { Watch } from "@/components/security/watch";

export const metadata = { title: "Guardrail watch — Saros", description: "The screener's health, detections by family over the last day, and the injection and exfiltration watch." };

export default function WatchPage() {
  return <Watch />;
}
