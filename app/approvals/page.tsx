import { InboxView } from "@/components/inbox/inbox-page";

export const metadata = {
  title: "Approvals — Saros",
  description: "Everything waiting for a person in one inbox: run gates, budget holds, attachments, policy changes, use cases, tool servers, peers and model connections.",
};

export default function ApprovalsPage() {
  return <InboxView />;
}
