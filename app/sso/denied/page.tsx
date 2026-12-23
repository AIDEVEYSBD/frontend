import { DeniedPage } from "@/components/app-signin/denied-page";
import { deniedAppOf } from "@/components/access/sso/denied-app";

export const metadata = { title: "No access to this app — Saros" };
export const dynamic = "force-dynamic";

/** Where Saros sends a person who has no role in the app they tried to open (backend sso/authorize.py, sso/saml/flow.py). */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <DeniedPage app={deniedAppOf(await searchParams)} />;
}
