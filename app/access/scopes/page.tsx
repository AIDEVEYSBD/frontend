import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** The scope tree is a tab of Roles and permissions. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/access/roles?tab=scopes", await searchParams));
}
