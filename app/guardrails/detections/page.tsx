import { Detections } from "@/components/security/detections";

export const metadata = { title: "Detections — Saros", description: "Every screening verdict and tool refusal on record, filtered by family, place, control, action, workload and mode." };

export default function DetectionsPage() {
  return <Detections />;
}
