import { redirect } from "next/navigation";
import { applicationTarget } from "@/components/apps/rows";

/** An application's dashboard is the Overview of its record on Apps and agents, opened in place. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(applicationTarget(decodeURIComponent(id)));
}
