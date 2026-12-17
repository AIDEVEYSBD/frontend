import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** Access reviews are a filter of Users and access (Review due). */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/access/users?filter=review", await searchParams));
}
