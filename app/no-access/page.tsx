import { NoAccess } from "@/components/sign-in";
import { nextPage } from "@/lib/sign-in";

export const metadata = { title: "No access — Saros" };
export const dynamic = "force-dynamic";

export default async function NoAccessPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  return <NoAccess reason={typeof q.reason === "string" ? q.reason : ""} next={nextPage(q.next)} />;
}
