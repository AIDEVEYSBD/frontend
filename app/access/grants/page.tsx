import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** Grants are part of Users and access: each person's access, and what waits for approval. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/access/users", await searchParams));
}
