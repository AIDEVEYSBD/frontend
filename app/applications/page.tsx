import { redirect } from "next/navigation";
import { keptQuery } from "@/components/shell/nav";

/** The applications register is part of Apps and agents: every chatbot and agent is listed there once, with its record. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect(keptQuery("/workloads", await searchParams));
}
