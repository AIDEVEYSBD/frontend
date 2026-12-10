import { AccessDataEditor } from "@/components/access/editor/data-editor";

export const metadata = {
  title: "Access data — Saros",
  description: "Users, apps, actions, roles, scopes, grants and custom fields of the access model.",
};

export default function AccessDataPage() {
  return <AccessDataEditor />;
}
