import { cookies, headers } from "next/headers";
import { SignInScreen } from "@/components/sign-in";
import { GATE_HEADER } from "@/lib/session-check";
import { nextPage, signInRef, SIGN_IN_REF_COOKIE, signInState, type SignInState } from "@/lib/sign-in";
import { signInCopy } from "@/lib/sign-in-copy";

export const dynamic = "force-dynamic";

type Query = Promise<Record<string, string | string[] | undefined>>;

/**
 * Why this page is shown. When proxy.ts draws it in place of a page (the service could not say who is asking), that is the
 * reason, whatever the address says; otherwise the address's own `state`, one of a fixed list.
 */
async function why(searchParams: Query): Promise<{ state: SignInState | null; next: string }> {
  const q = await searchParams;
  if ((await headers()).get(GATE_HEADER) === "failed") return { state: "check-failed", next: nextPage(q.next) };
  return { state: signInState(q.state), next: nextPage(q.next) };
}

export async function generateMetadata({ searchParams }: { searchParams: Query }) {
  return { title: `${signInCopy((await why(searchParams)).state).title} — Saros` };
}

/**
 * The way in. The page asks the service nothing, so a health probe reads 200 from it whatever the service does; it names no
 * identity provider, because it cannot know which one the deployment uses. Its action is the service's sign-in door
 * (/api/auth/login), which starts the sign-in, or behind Identity-Aware Proxy sends the person on.
 */
export default async function LoginPage({ searchParams }: { searchParams: Query }) {
  const { state, next } = await why(searchParams);
  const reference = state === "failed" ? signInRef((await cookies()).get(SIGN_IN_REF_COOKIE)?.value) : null;
  return <SignInScreen state={state} next={next} reference={reference} />;
}
