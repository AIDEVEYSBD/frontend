import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** My access is a modal of the user menu; the shell opens it on any page given ?me=access. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/overview?me=access", await searchParams));
}
