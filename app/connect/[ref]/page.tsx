import { ConnectPageView } from "@/components/connect/page";
import { refOf } from "@/components/connect/words";

export const metadata = { title: "Connect — Saros", description: "Everything one app's team needs to connect it to Saros." };

/** `/connect/{ref}`: a workload's id, or `app:<name>` for a sign-in app. The service decides who may read it. */
export default async function ConnectRoute({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  return <ConnectPageView reference={refOf(ref)} />;
}
