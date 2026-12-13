import { BomPageView } from "@/components/bom";

export const metadata = {
  title: "Bill of materials — Saros",
  description: "A registered agent's or application's bill of materials: models, tools, servers with their pinned tool lists, knowledge stores and connected sources, as JSON or CycloneDX.",
};

export default function BomPage() {
  return <BomPageView />;
}
