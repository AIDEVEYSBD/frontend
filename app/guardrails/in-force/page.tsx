import { InForce } from "@/components/security/in-force";

export const metadata = { title: "Controls in force — Saros", description: "Which controls this deployment enforces now, as the service judges them from its own state." };

export default function InForcePage() {
  return <InForce />;
}
