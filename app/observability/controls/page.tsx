import { redirect } from "next/navigation";
import { ControlsInForceView } from "@/components/observability-controls";
import { inForceDestination } from "@/components/security/pages";

export const metadata = {
  title: "Controls in force — Saros",
  description: "What governs one agent: gates, granted tools, limits, estate rules, autonomy tier and the controls they map to.",
};

/** One agent's controls (`?agent=`); without an agent, the estate-wide page at /guardrails/in-force (inForceDestination). */
export default async function ControlsInForcePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const asked = (await searchParams).agent;
  const to = inForceDestination(typeof asked === "string" ? asked : null);
  if (to) redirect(to);
  return <ControlsInForceView />;
}
