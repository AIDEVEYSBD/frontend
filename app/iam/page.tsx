import { redirect } from "next/navigation";
import { iamTarget } from "@/components/shell/nav";

/** People and agents is two pages now (components/shell/nav.ts `iamTarget` says which an address lands on). */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(iamTarget(await searchParams));
}
