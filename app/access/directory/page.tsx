import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** The directory is a tab of Single sign-on. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/access/sign-in?tab=directory", await searchParams));
}
