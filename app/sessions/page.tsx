import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** Live sessions are a view of Users and access; a person's own sessions are in their modal. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/access/users?view=sessions", await searchParams));
}
