import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** How people sign in to Saros is a tab of Single sign-on; a sign-in test returns here with its query kept. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/access/sign-in?tab=saros", await searchParams));
}
