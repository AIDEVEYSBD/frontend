import { redirect } from "next/navigation";

/** `/connect` on its own: a person with a role picks an app under Apps and agents; one who is only on a team is shown theirs by the shell. */
export default function ConnectIndex() {
  redirect("/workloads");
}
