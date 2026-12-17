import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** Onboarding is a wizard on Apps and agents; kind and edit are kept, so an edit after Request changes opens it there. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/workloads?onboard=1", await searchParams));
}
