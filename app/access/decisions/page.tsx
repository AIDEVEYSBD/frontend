import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** Access checks (the decision log) are a view of the Audit log. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/audit-log?view=checks", await searchParams));
}
