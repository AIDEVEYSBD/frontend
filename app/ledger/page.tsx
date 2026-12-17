import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** The ledger is the Check the record tab of Evidence. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/evidence?tab=record", await searchParams));
}
